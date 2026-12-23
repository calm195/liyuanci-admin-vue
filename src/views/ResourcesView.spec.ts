vi.mock('@/components/confirmDiscardChanges', () => ({
  confirmDiscardChanges: vi.fn(() => Promise.resolve(true)),
}))
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ResourcesView from './ResourcesView.vue'
import ResourceCategoriesView from './ResourceCategoriesView.vue'
import { useAdminStore } from '@/stores/admin'
import { ResourceApiError } from '@/services/resources'
import type * as ResourceModule from '@/services/resources'
import type {
  AdminResourceCategory,
  ResourceDetail,
  ResourcesClient,
  ResourceSummary,
} from '@/types/resources'
const mocks = vi.hoisted(() => ({
  upload: vi.fn<ResourcesClient['upload']>(),
  list: vi.fn<ResourcesClient['list']>(),
  detail: vi.fn<ResourcesClient['detail']>(),
  create: vi.fn<ResourcesClient['create']>(),
  update: vi.fn<ResourcesClient['update']>(),
  publish: vi.fn<ResourcesClient['publish']>(),
  offline: vi.fn<ResourcesClient['offline']>(),
  categories: vi.fn<ResourcesClient['categories']>(),
  category: vi.fn<ResourcesClient['category']>(),
  createCategory: vi.fn<ResourcesClient['createCategory']>(),
  updateCategory: vi.fn<ResourcesClient['updateCategory']>(),
}))
vi.mock('@/services/resources', async (original) => ({
  ...(await original<typeof ResourceModule>()),
  createResourcesClient: () => mocks,
}))
const id = 'ac230000-0000-4000-8000-000000000001',
  categoryId = 'ac230000-0000-4000-8000-000000000002'
const category: AdminResourceCategory = {
  id: categoryId,
  name: '学习资料',
  sort_order: 0,
  enabled: true,
  version: 1,
  created_at: '2026-10-29T00:00:00Z',
  updated_at: '2026-10-29T00:00:00Z',
}
const detail: ResourceDetail = {
  id,
  title: '合成资料',
  category: { id: categoryId, name: category.name },
  version: 2,
  content_version: 1,
  status: 'published',
  created_at: category.created_at,
  updated_at: category.updated_at,
  published_at: category.created_at,
  visibility_blocked: false,
  description: '简介',
  download_url: 'https://example.test/file',
  extraction_code: 'aB12',
  allowed_actions: ['offline'],
  feedback_summary: {
    content_version: 1,
    valid: 2,
    link_invalid: 1,
    outdated: 0,
    incomplete: 0,
    total: 3,
  },
}
const summary: ResourceSummary = {
  id,
  title: detail.title,
  category: detail.category,
  version: 2,
  content_version: 1,
  status: 'published',
  created_at: category.created_at,
  updated_at: category.updated_at,
  published_at: category.created_at,
  visibility_blocked: false,
  description_excerpt: '简介',
  allowed_actions: ['offline'],
  feedback_summary: detail.feedback_summary,
}
const offline: ResourceDetail = {
  ...detail,
  status: 'offline',
  version: 3,
  allowed_actions: ['update', 'publish'],
}
let wrapper: VueWrapper
function button(label: string) {
  const found = wrapper.findAll('button').find((item) => item.text() === label)
  if (!found) throw new Error(`缺少按钮 ${label}`)
  return found
}
function deferred<T>() {
  let finish: (value: T) => void = () => {
    throw new Error('未初始化')
  }
  const promise = new Promise<T>((resolve) => {
    finish = resolve
  })
  return { promise, finish }
}
async function start(
  kind = 'resource',
  roles: ('review_operator' | 'crisis_operator' | 'super_admin')[] = ['review_operator'],
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'synthetic',
    account: { id: 'operator', login_name: '操作员', version: 1, active: true, roles },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: kind === 'resource' ? ResourcesView : ResourceCategoriesView },
    ],
  })
  await router.push('/')
  wrapper = mount(kind === 'resource' ? ResourcesView : ResourceCategoriesView, {
    global: {
      plugins: [pinia, router],
      stubs: {
        ElDialog: {
          props: ['modelValue'],
          template: '<section v-if="modelValue"><slot /><slot name="footer" /></section>',
        },
      },
    },
  })
  await flushPromises()
}
async function open() {
  await button('查看详情').trigger('click')
  await flushPromises()
}
async function down() {
  await button('下架后编辑').trigger('click')
  await wrapper.get('textarea').setValue('更新链接')
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  mocks.list.mockResolvedValue({ items: [summary], next_cursor: null })
  mocks.detail.mockResolvedValue(detail)
  mocks.categories.mockResolvedValue({ items: [category], next_cursor: null })
  mocks.category.mockResolvedValue(category)
  mocks.offline.mockResolvedValue(offline)
  mocks.create.mockResolvedValue(offline)
  mocks.update.mockResolvedValue({ ...offline, version: 4, content_version: 2 })
  mocks.publish.mockResolvedValue({ ...detail, version: 4 })
  mocks.createCategory.mockResolvedValue(category)
  mocks.updateCategory.mockResolvedValue(category)
})
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
it.each(['原会话', '图片拒绝', '换号', '撤权', '退出'])(
  '投稿二维码两次确认断线并离开路由，返回时校验%s',
  async (change) => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const admin = useAdminStore()
    admin.session = {
      token: 'synthetic',
      account: {
        id: 'operator',
        login_name: '合成操作员',
        version: 1,
        active: true,
        roles: ['review_operator'],
      },
    }
    const owner = admin.session
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: ResourcesView },
        { path: '/away', component: { template: '<div/>' } },
      ],
    })
    const endpoint = 'https://synthetic-1234567890.cos.ap-shanghai.myqcloud.com'
    const path = '/api/v1/admin/resource-submission-qr'
    const api = (data: object) =>
      Promise.resolve(Response.json({ code: 0, message: '成功', request_id: 'test', data }))
    let confirmations = 0
    const fetch = vi.fn<typeof globalThis.fetch>((url, init) => {
      if (url === '/api/v1/admin/media-upload-intents')
        return api({ url: endpoint, ticket: 'qr-ticket', fields: { key: 'staging' } })
      if (url === endpoint) return Promise.resolve(new Response(null, { status: 204 }))
      if (url === path && !init?.method) return api({ version: 0, image_url: null })
      if (url !== path + '?expected_version=0' || init?.method !== 'PUT')
        throw new Error('未预期的请求')
      if (++confirmations < 3) throw new TypeError('连接中断')
      if (change === '图片拒绝')
        return Promise.resolve(
          Response.json(
            {
              code: 422,
              message: '图片校验失败',
              error_code: 'CONTENT_VIOLATION',
              request_id: 'test',
            },
            { status: 422 },
          ),
        )
      return api({ version: 1, image_url: '/api/v1/resource-submission-qr/images/1' })
    })
    vi.stubGlobal('fetch', fetch)
    await router.push('/')
    wrapper = mount(
      { template: '<router-view/>' },
      {
        global: {
          plugins: [pinia, router],
          stubs: {
            ElDialog: {
              props: ['modelValue'],
              template: '<section v-if="modelValue"><slot /><slot name="footer" /></section>',
            },
          },
        },
      },
    )
    await flushPromises()
    await button('投稿二维码').trigger('click')
    await flushPromises()
    const input = wrapper.get('input[name=resource-qr-file]')
    const file = new File([new Uint8Array(2049)], 'test.png', { type: 'image/png' })
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await button('上传二维码').trigger('click')
    await flushPromises()
    expect(confirmations).toBe(2)
    expect(button('用原图片重试').exists()).toBe(true)
    await router.push('/away')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/away')
    if (change === '撤权') {
      owner.account.roles = ['crisis_operator']
      owner.account.roles = ['review_operator']
    } else if (change === '换号')
      admin.session = { ...owner, token: 'other', account: { ...owner.account, id: 'other' } }
    else if (change === '退出') {
      admin.clear()
      admin.session = { ...owner, token: 'another-session' }
    } else owner.account = { ...owner.account }
    await router.push('/')
    await flushPromises()
    await button('投稿二维码').trigger('click')
    await flushPromises()
    if (change !== '原会话' && change !== '图片拒绝') {
      expect(wrapper.text()).not.toContain(file.name)
      expect(wrapper.text()).not.toContain('用原图片重试')
      expect(confirmations).toBe(2)
      return
    }
    expect(wrapper.text()).toContain(file.name)
    await button('用原图片重试').trigger('click')
    await flushPromises()
    if (change === '图片拒绝') {
      expect(wrapper.text()).toContain('图片未通过校验')
      expect(wrapper.text()).not.toContain('用原图片重试')
      globalThis.dispatchEvent(new Event('online'))
      await flushPromises()
      await flushPromises()
      expect(button('选择二维码图片').attributes('disabled')).toBeUndefined()
    } else
      expect(wrapper.get('img[alt="当前资料投稿二维码"]').attributes('src')).toBe(
        '/api/v1/resource-submission-qr/images/1',
      )
    expect(wrapper.text()).not.toContain(file.name)
    const puts = fetch.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(puts).toHaveLength(3)
    const key = new Headers(puts[0]?.[1]?.headers).get('Idempotency-Key')
    expect(key).toBeTruthy()
    for (const [, init] of puts) {
      expect(new Headers(init?.headers).get('Idempotency-Key')).toBe(key)
      expect(new Headers(init?.headers).get('X-Media-Upload-Ticket')).toBe('qr-ticket')
      expect(init?.body).toBeUndefined()
    }
    expect(fetch.mock.calls.filter(([url]) => url === endpoint)).toHaveLength(1)
    expect(
      fetch.mock.calls.filter(([url]) => url === '/api/v1/admin/media-upload-intents'),
    ).toHaveLength(1)
  },
)
describe('资料管理页面行为', () => {
  it('创建结果未知后同键重放遇privacy404清除表单，不恢复旧链接', async () => {
    await start()
    await button('新建资料').trigger('click')
    const source = wrapper
      .findAll('select')
      .find((select) => select.find('option[value="file"]').exists())
    await source?.setValue('link')
    const inputs = wrapper.findAll('.resource-form input')
    await inputs[0]?.setValue('待确认资料')
    await wrapper.get('.resource-form select').setValue(categoryId)
    await inputs[1]?.setValue('https://example.test/hidden')
    mocks.create
      .mockRejectedValueOnce(new TypeError('network'))
      .mockRejectedValueOnce(new ResourceApiError(404, 'NOT_FOUND'))
    await wrapper.get('.resource-form').trigger('submit')
    await flushPromises()
    const first = mocks.create.mock.calls[0]
    await button('核实本次操作').trigger('click')
    await flushPromises()
    expect(mocks.create.mock.calls[1]?.slice(0, 2)).toEqual(first?.slice(0, 2))
    expect(wrapper.find('.resource-form').exists()).toBe(false)
    expect(wrapper.text()).toContain('已不可访问')
    expect(wrapper.text()).not.toContain('https://example.test/hidden')
  })

  it('仅crisis角色不发送请求，明确无权状态', async () => {
    await start('resource', ['crisis_operator'])
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.categories).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('无权管理资料')
  })
  it('已上架资料必须确认下架后才进入编辑，取消不恢复上架', async () => {
    await start()
    await open()
    expect(wrapper.text()).not.toContain('确认保存')
    mocks.detail.mockResolvedValue(offline)
    await down()
    expect(mocks.offline).toHaveBeenCalledWith(
      id,
      2,
      '更新链接',
      expect.any(String),
      expect.any(AbortSignal),
    )
    expect(wrapper.text()).toContain('确认保存')
    await button(wrapper.find('#resource-content-edit').exists() ? '取消' : '关闭').trigger('click')
    expect(mocks.publish).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it('结果未知锁定表单且核实本次操作使用同输入和同幂等键', async () => {
    await start()
    await open()
    mocks.offline.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(offline)
    mocks.detail.mockResolvedValue(offline)
    await down()
    expect(wrapper.text()).toContain('核实本次操作')
    const first = mocks.offline.mock.calls[0]
    await button('核实本次操作').trigger('click')
    await flushPromises()
    expect(mocks.offline.mock.calls[1]?.slice(0, 4)).toEqual(first?.slice(0, 4))
    expect(wrapper.text()).toContain('确认保存')
  })
  it('下架成功但重读很慢时禁止关闭或切换详情，旧回调不能编辑新目标', async () => {
    await start()
    await open()
    const wait = deferred<ResourceDetail>()
    mocks.detail.mockReturnValueOnce(wait.promise)
    await down()
    expect(button('关闭').attributes('disabled')).toBeDefined()
    expect(button('查看详情').attributes('disabled')).toBeDefined()
    await button(wrapper.find('#resource-content-edit').exists() ? '取消' : '关闭').trigger('click')
    expect(wrapper.text()).toContain('正在读取详情')
    wait.finish(offline)
    await flushPromises()
    expect(wrapper.text()).toContain('确认保存')
    expect(mocks.detail).toHaveBeenCalledTimes(2)
  })
  it('版本冲突保留输入但阻止自动覆盖，重新读取已上架状态仍不能保存', async () => {
    mocks.detail.mockResolvedValue(offline)
    await start()
    await open()
    await button('编辑').trigger('click')
    await wrapper.get('.resource-form input').setValue('保留本地标题')
    mocks.update.mockRejectedValueOnce(new ResourceApiError(409, 'VERSION_CONFLICT'))
    await wrapper.get('.resource-form').trigger('submit')
    await flushPromises()
    expect(button('确认保存').attributes('disabled')).toBeDefined()
    expect(wrapper.get<HTMLInputElement>('.resource-form input').element.value).toBe('保留本地标题')
    mocks.detail.mockResolvedValue(detail)
    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    await flushPromises()
    expect(button('确认保存').attributes('disabled')).toBeDefined()
    expect(mocks.update).toHaveBeenCalledTimes(1)
  })
  it('privacy404清除正文与表单，不把失败伪装成空列表', async () => {
    mocks.detail.mockResolvedValue(offline)
    await start()
    await open()
    await button('编辑').trigger('click')
    mocks.detail.mockRejectedValueOnce(new ResourceApiError(404, 'NOT_FOUND'))
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('https://example.test')
    expect(wrapper.find('.resource-form').exists()).toBe(false)
    expect(wrapper.text()).toContain('已不可访问')
  })
  it('会话切换清空资料、表单和晚到响应', async () => {
    await start()
    const wait = deferred<ResourceDetail>()
    mocks.detail.mockReturnValueOnce(wait.promise)
    await open()
    useAdminStore().clear()
    wait.finish(detail)
    await flushPromises()
    expect(wrapper.text()).not.toContain(detail.title)
    expect(wrapper.text()).not.toContain(detail.download_url)
    expect(wrapper.text()).toContain('无权管理资料')
  })
  it('创建回执返回当前已发布对象时不强制标记为草稿，刷新失败不再重复创建', async () => {
    await start()
    await button('新建资料').trigger('click')
    const source = wrapper
      .findAll('select')
      .find((select) => select.find('option[value="file"]').exists())
    await source?.setValue('link')
    const inputs = wrapper.findAll('.resource-form input')
    await inputs[0]?.setValue('新资料')
    await wrapper.get('.resource-form select').setValue(categoryId)
    await inputs[1]?.setValue('https://example.test/file')
    mocks.create.mockResolvedValue(detail)
    mocks.detail.mockRejectedValueOnce(new ResourceApiError(503, 'DEPENDENCY_UNAVAILABLE'))
    await wrapper.get('.resource-form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('操作已成功，刷新失败')
    expect(wrapper.text()).not.toContain('保存草稿')
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })
  it('完整读取分类目录，筛选修改后禁止沿用旧游标', async () => {
    mocks.categories
      .mockResolvedValueOnce({ items: [category], next_cursor: 'next-categories' })
      .mockResolvedValueOnce({
        items: [{ ...category, id: 'ac230000-0000-4000-8000-000000000003', name: '更多分类' }],
        next_cursor: null,
      })
    mocks.list.mockResolvedValue({ items: [summary], next_cursor: 'next-resources' })
    await start()
    expect(mocks.categories).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('更多分类')
    await wrapper.get('input').setValue('新词')
    expect(button('下一页').attributes('disabled')).toBeDefined()
  })
  it('分类占用保留表单，重名与占用不自动重发', async () => {
    await start('category')
    await button('编辑分类').trigger('click')
    await flushPromises()
    await wrapper.get('input[type=checkbox]').setValue(false)
    mocks.updateCategory.mockRejectedValueOnce(new ResourceApiError(409, 'CATEGORY_IN_USE'))
    await wrapper.findAll('form')[1]?.trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('分类仍被资料引用')
    expect(wrapper.get<HTMLInputElement>('input[type=checkbox]').element.checked).toBe(false)
    expect(mocks.updateCategory).toHaveBeenCalledTimes(1)
  })
})

it('上传文件后保存只绑定文件标识，上传重试复用原幂等键', async () => {
  await start()
  await button('新建资料').trigger('click')
  const file = new File(['资料内容'], '学习资料.txt', { type: 'text/plain' })
  const input = wrapper.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
  await input.trigger('change')
  expect(wrapper.get('.file-selector-name').text()).toBe(file.name)
  mocks.upload.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce({
    id,
    name: file.name,
    size: file.size,
    content_type: file.type,
  })
  await button('上传所选文件 / 重试').trigger('click')
  await flushPromises()
  const first = mocks.upload.mock.calls[0]
  await button('上传所选文件 / 重试').trigger('click')
  await flushPromises()
  expect(mocks.upload.mock.calls[1]?.slice(0, 2)).toEqual(first?.slice(0, 2))
  expect(wrapper.get('.file-selector-name').text()).toBe('')
  expect(wrapper.text()).toContain(`当前文件：${file.name}`)
  await wrapper.get('.resource-form input').setValue('上传资料')
  await wrapper.get('.resource-form select').setValue(categoryId)
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(mocks.create.mock.calls[0]?.[0]).toEqual({
    title: '上传资料',
    category_id: categoryId,
    description: '',
    file_id: id,
  })
})

it('资料分页默认10，修改大小重置游标并发送新限制', async () => {
  await start()
  expect(mocks.list.mock.calls[0]?.[0].limit).toBe(10)
  await wrapper.get('.page-size-select select').setValue(50)
  await flushPromises()
  expect(mocks.list.mock.lastCall?.[0].limit).toBe(50)
  expect(mocks.list.mock.lastCall?.[1]).toBeNull()
})

it.each([408, 429, 503])('分类未知 %s 不因关闭丢失原请求，原键核实后可关闭', async (status) => {
  await start('category')
  await button('编辑分类').trigger('click')
  await flushPromises()
  mocks.updateCategory.mockRejectedValueOnce(new ResourceApiError(status, 'INTERNAL_ERROR'))
  await wrapper.get('#category-editor').trigger('submit')
  await flushPromises()
  const original = mocks.updateCategory.mock.calls[0]?.slice(0, 3)
  expect(button('取消').attributes('disabled')).toBeDefined()
  await button('取消').trigger('click')
  expect(wrapper.find('#category-editor').exists()).toBe(true)
  await button('核实本次操作').trigger('click')
  await flushPromises()
  expect(mocks.updateCategory.mock.calls[1]?.slice(0, 3)).toEqual(original)
})

it.each(['上架', '下架'])('行内%s遇到他人改版，展示新稿并等待重新确认', async (action) => {
  const publishing = action === '上架'
  const current = publishing ? offline : detail
  const row: ResourceSummary = {
    ...summary,
    status: current.status,
    allowed_actions: current.allowed_actions,
    version: 3,
  }
  const latest = {
    ...current,
    version: 4,
    content_version: 2,
    title: '运营修改后的标题',
    download_url: 'https://example.test/changed',
  }
  mocks.list.mockResolvedValue({ items: [row], next_cursor: null })
  mocks.detail.mockResolvedValueOnce(latest)
  const confirm = vi.spyOn(window, 'confirm')
  await start()
  await button(action).trigger('click')
  await flushPromises()
  expect(mocks.publish).not.toHaveBeenCalled()
  expect(mocks.offline).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(wrapper.find('#inline-offline').exists()).toBe(false)
  expect(wrapper.text()).toContain('版本已变化')
  expect(wrapper.text()).toContain(latest.title)
  expect(wrapper.text()).toContain(latest.download_url)
  const confirmAction = wrapper
    .get('.workflow-actions')
    .findAll('button')
    .find((item) => item.text() === action)
  if (!confirmAction) throw new Error('缺少最新详情的操作')
  await confirmAction.trigger('click')
  if (!publishing) {
    await wrapper.get('#resource-edit-offline textarea').setValue('修订后再上架')
    await wrapper.get('#resource-edit-offline').trigger('submit')
  }
  await flushPromises()
  const write = publishing ? mocks.publish : mocks.offline
  expect(write).toHaveBeenCalledTimes(1)
  expect(write.mock.calls[0]?.slice(0, 2)).toEqual([id, latest.version])
})

it('行内上架核对后再发生冲突时提示重新核对，不自动换版本上架', async () => {
  mocks.list.mockResolvedValue({
    items: [
      {
        ...summary,
        version: offline.version,
        status: offline.status,
        allowed_actions: offline.allowed_actions,
      },
    ],
    next_cursor: null,
  })
  mocks.detail.mockResolvedValueOnce(offline)
  mocks.publish.mockRejectedValueOnce(new ResourceApiError(409, 'VERSION_CONFLICT'))
  await start()
  await button('上架').trigger('click')
  await flushPromises()
  expect(mocks.publish).toHaveBeenCalledTimes(1)
  expect(mocks.publish.mock.calls[0]?.[1]).toBe(offline.version)
  expect(wrapper.text()).toContain('版本已变化')
})

it('列表下架直接打开理由弹窗，未知结果核实本次操作且不经过详情抽屉', async () => {
  await start()
  await button('下架').trigger('click')
  await flushPromises()
  expect(wrapper.find('.el-drawer').exists()).toBe(false)
  expect(wrapper.find('#inline-offline').exists()).toBe(true)
  await wrapper.get('#inline-offline textarea').setValue('链接失效，请暂时下架')
  mocks.offline.mockRejectedValueOnce(new ResourceApiError(503, 'INTERNAL_ERROR'))
  await wrapper.get('#inline-offline').trigger('submit')
  await flushPromises()
  const first = mocks.offline.mock.calls[0]?.slice(0, 4)
  expect(button('取消').attributes('disabled')).toBeDefined()
  await button('核实本次操作').trigger('click')
  await flushPromises()
  expect(mocks.offline.mock.calls[1]?.slice(0, 4)).toEqual(first)
  expect(wrapper.find('#inline-offline').exists()).toBe(false)
})
it.each(['行内下架', '下架后编辑'])('%s 填写理由后，获焦刷新不关闭表单', async (entry) => {
  await start()
  if (entry === '下架后编辑') await open()
  await button(entry === '行内下架' ? '下架' : '下架后编辑').trigger('click')
  await flushPromises()
  const textarea = wrapper.get('textarea')
  await textarea.setValue('切换窗口后仍要提交的下架理由')
  const reads = mocks.detail.mock.calls.length
  globalThis.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(wrapper.get('textarea').element).toHaveProperty('value', '切换窗口后仍要提交的下架理由')
  expect(mocks.detail).toHaveBeenCalledTimes(reads)
  expect(mocks.offline).not.toHaveBeenCalled()
})
it('分类行内启停使用当前资源版本，不伪造成功且保留未知命令', async () => {
  await start('category')
  mocks.updateCategory.mockRejectedValueOnce(new ResourceApiError(503, 'INTERNAL_ERROR'))
  await wrapper.get('[role="switch"]').trigger('click')
  await flushPromises()
  expect(wrapper.find('#category-editor').exists()).toBe(false)
  expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  const first = mocks.updateCategory.mock.calls[0]?.slice(0, 3)
  expect(first?.[1]).toMatchObject({ expected_version: 1, enabled: false })
  await button('核实本次操作').trigger('click')
  await flushPromises()
  expect(mocks.updateCategory.mock.calls[1]?.slice(0, 3)).toEqual(first)
})

it('重读后保留本地标题与他人已保存的简介，重试使用新版本', async () => {
  mocks.detail.mockResolvedValue(offline)
  await start()
  await open()
  await button('编辑').trigger('click')
  await wrapper.get('.resource-form input').setValue('本地标题')
  mocks.update.mockRejectedValueOnce(new ResourceApiError(409, 'VERSION_CONFLICT'))
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  mocks.detail.mockResolvedValue({ ...offline, version: 4, description: '另一位运营的简介' })
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  expect(wrapper.get<HTMLTextAreaElement>('.resource-form textarea').element.value).toBe(
    '另一位运营的简介',
  )
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(mocks.update.mock.calls[1]?.[1]).toMatchObject({
    expected_version: 4,
    title: '本地标题',
    description: '另一位运营的简介',
  })
})

it.each(['local', 'remote'] as const)(
  '并发修改下载来源时，显式选择 %s 后按组保存文件或链接',
  async (choice) => {
    const file = { id, name: '最新讲义.pdf', size: 100, content_type: 'application/pdf' }
    mocks.detail.mockResolvedValue(offline)
    await start()
    await open()
    await button('编辑').trigger('click')
    const inputs = wrapper.findAll('.resource-form input')
    await inputs[1]?.setValue('https://example.test/local')
    await inputs[2]?.setValue('local')
    mocks.detail.mockResolvedValue({
      ...offline,
      version: 4,
      file,
      download_url: '',
      extraction_code: null,
    })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain(file.name)
    expect(button('确认保存').attributes('disabled')).toBeDefined()
    expect(button('应用合并结果').attributes('disabled')).toBeDefined()
    await wrapper.get('input[name="source"][value="' + choice + '"]').setValue(true)
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.get('input[name="source"][value="' + choice + '"]').element).toHaveProperty(
      'checked',
      true,
    )
    await button('应用合并结果').trigger('click')
    await wrapper.get('.resource-form').trigger('submit')
    await flushPromises()
    const input = mocks.update.mock.calls[0]?.[1]
    expect(input?.expected_version).toBe(4)
    if (choice === 'local') {
      expect(input).toMatchObject({
        download_url: 'https://example.test/local',
        extraction_code: 'local',
      })
      expect(input).not.toHaveProperty('file_id')
    } else {
      expect(input).toMatchObject({ file_id: file.id })
      expect(input).not.toHaveProperty('download_url')
    }
  },
)

it('分类重读后合并启用状态与本地排序，同名字段冲突须逐项选择', async () => {
  await start('category')
  await button('编辑分类').trigger('click')
  await flushPromises()
  await wrapper.get('#category-editor input').setValue('本地名称')
  await wrapper.get('#category-editor input[type=number]').setValue(5)
  mocks.updateCategory.mockRejectedValueOnce(new ResourceApiError(409, 'VERSION_CONFLICT'))
  await wrapper.get('#category-editor').trigger('submit')
  await flushPromises()
  mocks.category.mockResolvedValue({ ...category, version: 2, enabled: false, name: '服务器名称' })
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  expect(button('确认保存').attributes('disabled')).toBeDefined()
  await wrapper.get('input[name="name"][value="local"]').setValue(true)
  await button('应用合并结果').trigger('click')
  expect(
    wrapper.get<HTMLInputElement>('#category-editor input[type=checkbox]').element.checked,
  ).toBe(false)
  await wrapper.get('#category-editor').trigger('submit')
  await flushPromises()
  expect(mocks.updateCategory.mock.calls[1]?.[1]).toEqual({
    expected_version: 2,
    name: '本地名称',
    enabled: false,
    sort_order: 5,
  })
})

it('新建草稿的分类被停用后刷新选项，保留原输入并可改选提交', async () => {
  await start()
  await button('新建资料').trigger('click')
  await wrapper.findAll('.resource-form select')[1]?.setValue('link')
  const inputs = wrapper.findAll('.resource-form input')
  await inputs[0]?.setValue('应保留的标题')
  await wrapper.get('.resource-form select').setValue(categoryId)
  await inputs[1]?.setValue('https://example.test/keep')
  const other = { ...category, id: 'ac230000-0000-4000-8000-000000000003', name: '可用分类' }
  mocks.categories.mockResolvedValue({ items: [other], next_cursor: null })
  mocks.create.mockRejectedValueOnce(new ResourceApiError(409, 'STATE_CONFLICT'))
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('请核对可用分类')
  expect(
    wrapper
      .get('.resource-form select')
      .find('option[value="' + categoryId + '"]')
      .exists(),
  ).toBe(false)
  await wrapper.get('.resource-form select').setValue(other.id)
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(mocks.create.mock.calls[1]?.[0]).toMatchObject({
    title: '应保留的标题',
    download_url: 'https://example.test/keep',
    category_id: other.id,
  })
  expect(mocks.create.mock.calls[1]?.[1]).not.toBe(mocks.create.mock.calls[0]?.[1])
})

it.each(['网络失败', '动作失效'])('行内下架详情%s在列表反馈并恢复新建', async (failure) => {
  if (failure === '网络失败')
    mocks.detail.mockRejectedValueOnce(new ResourceApiError(503, 'DEPENDENCY_UNAVAILABLE'))
  else mocks.detail.mockResolvedValueOnce(offline)
  await start()
  await button('下架').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain(failure === '网络失败' ? '服务暂不可用' : '可用操作')
  expect(wrapper.find('#inline-offline').exists()).toBe(false)
  expect(button('新建资料').attributes('disabled')).toBeUndefined()
  await button('新建资料').trigger('click')
  expect(wrapper.find('#resource-content-edit').exists()).toBe(true)
  expect(mocks.offline).not.toHaveBeenCalled()
})

it('停用已选课程后重读目录，换课能在原草稿上完成提交', async () => {
  const course = {
    id,
    name: '原课程',
    type: 'professional_required',
    version: 1,
    credits: 2,
    credit_category: null,
  }
  const nextCourse = 'ac230000-0000-4000-8000-000000000004'
  let enabled = true
  vi.spyOn(globalThis, 'fetch').mockImplementation((path) => {
    const rows =
      typeof path === 'string' && path.includes('/courses?')
        ? [
            { ...course, enabled },
            { ...course, id: nextCourse, name: '新课程', enabled: true },
          ]
        : []
    return Promise.resolve(
      new Response(
        JSON.stringify({
          code: 0,
          data: { page: 1, page_size: 50, total: rows.length, items: rows },
        }),
        { headers: { 'X-Learning-Version': '2.2' } },
      ),
    )
  })
  mocks.categories.mockResolvedValue({
    items: [{ ...category, is_course: true }],
    next_cursor: null,
  })
  await start()
  await button('新建资料').trigger('click')
  await wrapper.findAll('.resource-form select')[1]?.setValue('link')
  await wrapper.get('.resource-form input').setValue('课程讲义')
  await wrapper.get('.resource-form select').setValue(categoryId)
  await flushPromises()
  const courseSelect = () => wrapper.get('.resource-binding select')
  await courseSelect().setValue(id)
  await wrapper.findAll('.resource-binding select').at(-1)?.setValue('notes')
  await wrapper.findAll('.resource-form input')[1]?.setValue('https://example.test/notes')
  enabled = false
  mocks.create.mockRejectedValueOnce(new ResourceApiError(409, 'STATE_CONFLICT'))
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(
    courseSelect()
      .find('option[value="' + id + '"]')
      .exists(),
  ).toBe(false)
  await courseSelect().setValue(nextCourse)
  await wrapper.get('.resource-form').trigger('submit')
  await flushPromises()
  expect(mocks.create.mock.calls[1]?.[0]).toMatchObject({
    title: '课程讲义',
    course_id: nextCourse,
    kind: 'notes',
    category_id: categoryId,
  })
})
