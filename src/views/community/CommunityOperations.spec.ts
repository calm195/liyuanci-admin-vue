import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { router, canAccessMenu, menu } from '@/router'
import { useAdminStore } from '@/stores/admin'
import { useBannerUploads } from '@/stores/bannerUploads'
import { createGuideOperationsClient } from '@/services/guide-operations'
import type { CommunityPermission, Role } from '@/types/admin'

const transport = vi.fn<typeof fetch>()
let pinia: ReturnType<typeof createPinia>
let wrapper: VueWrapper | undefined
const id = '00000000-0000-4000-8000-000000000001'
const at = '2026-12-12T08:00:00+08:00'
const item = {
  id,
  title: '旧分享中的心愿',
  state: 'published',
  created_at: at,
  published_at: at,
  requester: '',
  helper: '',
  matched_at: null,
  hidden: true,
  visibility_revision: 7,
}
function response(data: unknown, status = 200) {
  return Response.json({ code: 0, message: '成功', request_id: 'request', data }, { status })
}
function respondWith(handler: (...args: Parameters<typeof fetch>) => Response) {
  transport.mockImplementation((...args) => Promise.resolve(handler(...args)))
}
function login(roles: Role[], permissions: CommunityPermission[] = []) {
  useAdminStore().session = {
    token: 'synthetic',
    account: {
      id: 'fixture-operator',
      login_name: '测试运营',
      version: 3,
      active: true,
      roles,
      community_permissions: permissions,
    },
  }
}
async function open(path: string) {
  await router.push(path)
  const view = mount(RouterView, {
    global: {
      plugins: [pinia, router],
      stubs: { NoticePortal: { template: '<div><slot /></div>' } },
    },
  })
  wrapper = view
  await flushPromises()
  return view
}
function button(view: Pick<VueWrapper, 'findAll'>, label: string) {
  const found = view.findAll('button').find((element) => element.text() === label)
  if (!found) throw new Error(`找不到按钮 ${label}`)
  return found
}

function readBody(init?: RequestInit): unknown {
  if (typeof init?.body !== 'string') throw new Error('未收到 JSON 请求')
  return JSON.parse(init.body)
}
function fieldValue(element: Element) {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement))
    throw new Error('缺少可编辑的测试字段')
  return element.value
}

async function chooseUploadFile(view: VueWrapper, file: File) {
  const input = view.get('input[type=file]')
  Object.defineProperty(input.element, 'files', { configurable: true, value: [file] })
  await input.trigger('change')
}

const libraryURL = '/api/v1/admin/home/banner-assets'
const assetA = {
  asset_id: id,
  image_asset_id: 'pavilion',
  preview_url: '/api/v1/admin/home/banner-asset-images/pavilion',
  title: '素材 A',
  version: 1,
  reference_count: 0,
}
const assetB = {
  ...assetA,
  asset_id: '00000000-0000-4000-8000-000000000002',
  image_asset_id: 'koi',
  preview_url: '/api/v1/admin/home/banner-asset-images/koi',
  title: '素材 B',
}
function assetDetail(asset: typeof assetA) {
  return { ...asset, versions: [], references: [] }
}
function newUploadFile(name: string) {
  return new File([new Uint8Array(4096)], name, { type: 'image/jpeg' })
}

beforeEach(async () => {
  pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().initialized = true
  await router.replace('/login')
  transport.mockReset()
  vi.stubGlobal('fetch', transport)
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

it('运营权限各自开放菜单和路由，活动处理权随运营身份生效', async () => {
  login([], ['banner_configuration'])
  const visible = menu.filter(canAccessMenu).map((entry) => entry.path)
  expect(visible).toContain('/operations/home-banners')
  expect(visible).toContain('/operations/submissions')
  expect(visible).not.toContain('/operations/events')
  expect(visible).not.toContain('/guides/reviews')
  await router.push('/operations/events')
  expect(router.currentRoute.value.path).toBe('/403')
  await router.push('/operations/home-banners')
  expect(router.currentRoute.value.path).toBe('/operations/home-banners')
  login(['crisis_operator'])
  await router.push('/operations/submissions')
  expect(router.currentRoute.value.path).toBe('/operations/submissions')
  await router.push('/operations/home-banners')
  expect(router.currentRoute.value.path).toBe('/403')
})

it('核实素材 A 原上传不会切走 B 的抽屉，也不会清空 B 名称和文件', async () => {
  login([], ['banner_configuration'])
  const sourceA = newUploadFile('a.jpg')
  const sourceB = newUploadFile('b.jpg')
  const resultA = { ...assetA, version: 2 }
  const writes: RequestInit[] = []
  let readsA = 0
  respondWith((input, init = {}) => {
    if (typeof input !== 'string') return new Response(null, { status: 404 })
    if (input.startsWith(libraryURL + '?')) return response({ items: [assetA, assetB] })
    if (input === libraryURL + '/' + assetA.asset_id + '/versions') {
      writes.push(init)
      return writes.length === 1 ? new Response(null, { status: 503 }) : response(resultA, 201)
    }
    if (input === libraryURL + '/' + assetA.asset_id) {
      readsA++
      return response(assetDetail(writes.length < 2 ? assetA : resultA))
    }
    if (input === libraryURL + '/' + assetB.asset_id) return response(assetDetail(assetB))
    return new Response(null, { status: 404 })
  })
  const view = await open('/operations/banner-assets')
  await view.get('.asset-grid li:first-child button').trigger('click')
  await flushPromises()
  await chooseUploadFile(view, sourceA)
  await view.get('form.asset-form:has(input[type=file])').trigger('submit')
  await flushPromises()
  expect(useBannerUploads().attempts.get('library')?.uncertain).toBe(true)
  await view.get('.el-drawer__close-btn').trigger('click')
  await flushPromises()
  expect(view.find('input[type=file]').exists()).toBe(false)
  await view.get('.asset-grid li:nth-child(2) button').trigger('click')
  await flushPromises()
  const nameInput = view.get('form.asset-form input:not([type=file])')
  await nameInput.setValue('素材 B 临时名称')
  await chooseUploadFile(view, sourceB)
  const fileInput = view.get('input[type=file]').element
  await button(view, '核实上次上传').trigger('click')
  await flushPromises()
  expect(fieldValue(view.get('form.asset-form input:not([type=file])').element)).toBe(
    '素材 B 临时名称',
  )
  expect(view.get('input[type=file]').element).toBe(fileInput)
  expect(fileInput instanceof HTMLInputElement && fileInput.files?.[0]).toBe(sourceB)
  expect(readsA).toBe(1)
  expect(useBannerUploads().libraryDrafts.size).toBe(1)
  expect(useBannerUploads().accepted.size).toBe(1)
  expect(writes).toHaveLength(2)
  const keys = writes.map((init) => new Headers(init.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(keys[1]).toBe(keys[0])
  for (const { body } of writes) {
    if (!(body instanceof FormData)) throw new Error('未使用原上传表单')
    expect(body.get('file')).toBe(sourceA)
    expect(body.get('expected_version')).toBe('1')
  }
})

it.each([false, true])(
  '轮播从原表单恢复时仅在目录未变且图片解码后继续选用（目录变化 %s）',
  async (changed) => {
    login([], ['banner_configuration'])
    vi.stubGlobal(
      'URL',
      Object.assign(class extends URL {}, {
        createObjectURL: vi.fn().mockReturnValue('blob:private-banner'),
        revokeObjectURL: vi.fn(),
      }),
    )
    const uploaded = newUploadFile('rotation.jpg')
    let writes = 0
    respondWith((input, init) => {
      if (typeof input !== 'string') return new Response(null, { status: 404 })
      if (input.includes('/home/banners')) return response({ items: [] })
      if (input.includes('/home/banner-events')) return response({ items: [] })
      if (input.startsWith(libraryURL + '?')) return response({ items: [] })
      if (input === libraryURL && init?.method === 'POST')
        return ++writes === 1 ? new Response(null, { status: 503 }) : response(assetA, 201)
      if (input === libraryURL + '/' + assetA.asset_id)
        return response(
          assetDetail(changed ? { ...assetA, title: '他人换图', version: 2 } : assetA),
        )
      if (input === assetA.preview_url)
        return new Response('已授权图片', { headers: { 'Content-Type': 'image/jpeg' } })
      return new Response(null, { status: 404 })
    })
    const view = await open('/operations/home-banners')
    await button(view, '新增轮播').trigger('click')
    await flushPromises()
    await button(view, '上传新素材').trigger('click')
    await view.get('.asset-upload input:not([type=file])').setValue('原上传标题')
    await chooseUploadFile(view, uploaded)
    await view.get('form.asset-upload').trigger('submit')
    await flushPromises()
    await view.get('#home-banner-editor input').setValue('继续编辑时保留的文案')
    await view.get('.el-drawer__close-btn').trigger('click')
    await flushPromises()
    await button(view, '核实上次上传').trigger('click')
    await flushPromises()
    expect(writes).toBe(2)
    await button(view, '继续编辑轮播').trigger('click')
    await flushPromises()
    expect(fieldValue(view.get('#home-banner-editor input').element)).toBe('继续编辑时保留的文案')
    expect(view.get('button[form=home-banner-editor]').attributes('disabled')).toBeDefined()
    await view.get('.asset-picker [hidden] img').trigger('load')
    await flushPromises()
    expect(fieldValue(view.get('#home-banner-editor input').element)).toBe('继续编辑时保留的文案')
    if (changed) expect(view.text()).toContain('素材已有变更，请重新选择')
    else {
      await view.get('section[aria-label="首页裁切预览"] img').trigger('load')
      expect(view.get('button[form=home-banner-editor]').attributes('disabled')).toBeUndefined()
    }
    expect(writes).toBe(2)
  },
)

it('恢复隐藏筛选中的最后一条内容后关闭详情并刷新为空', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response({ items: [item], next_cursor: null }))
    .mockResolvedValueOnce(response({ items: [item], next_cursor: null }))
    .mockResolvedValueOnce(
      response({
        ...item,
        original: { body: '合格历史正文', author: '测试用户', notice: '' },
        story: null,
        comments: [],
        comments_more: false,
        exportable: false,
        public_visible: false,
        can_manage_visibility: true,
        visibility_reason: '联调',
      }),
    )
    .mockResolvedValueOnce(
      response({ hidden: false, visibility_revision: 8, visibility_reason: '恢复审核通过的内容' }),
    )
    .mockResolvedValueOnce(response({ items: [], next_cursor: null }))
  const view = await open('/content/wishes')
  await view.findAll('select').at(1)?.setValue('hidden')
  await flushPromises()
  await button(view, '查看详情').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('合格历史正文')
  expect(view.text()).toContain('当前公共区域不可见')
  await view.get('textarea').setValue('恢复审核通过的内容')
  await view.get('section[aria-label="运营可见性"] form').trigger('submit')
  await flushPromises()
  expect(view.text()).toContain('未找到符合条件的内容')
  expect(view.text()).not.toContain('合格历史正文')
  const path = transport.mock.calls[4]?.[0]
  const body = transport.mock.calls[3]?.[1]?.body
  if (typeof path !== 'string' || typeof body !== 'string') throw new Error('未收到筛选或恢复请求')
  expect(path).toContain('visibility=hidden')
  expect(JSON.parse(body)).toEqual({
    hidden: false,
    expected_revision: 7,
    reason: '恢复审核通过的内容',
  })
})

it('更新活动投稿进度遇到未知结果时复用命令，并刷新原活动中已选状态', async () => {
  login(['review_operator'])
  const row = {
    id: 'receipt-test',
    event_id: 'event-test',
    receipt_no: 'LYC-0123',
    accepted_at: at,
    event_title_at_accept: '已停止收件活动',
    title: '运营可见的投稿正文标题',
    body: '原始正文',
    status: 'pending',
    version: 3,
  }
  transport
    .mockResolvedValueOnce(
      response({
        items: [
          {
            id: row.event_id,
            title: row.event_title_at_accept,
            intro: '',
            mode: 'internal',
            opens_at: at,
            closes_at: at,
            published: true,
            version: 5,
            phase: 'closed',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(response({ items: [row], event_has_submissions: true }))
    .mockResolvedValueOnce(response({ items: [row], event_has_submissions: true }))
    .mockResolvedValueOnce(response(row))
    .mockRejectedValueOnce(new TypeError('连接断开'))
    .mockResolvedValueOnce(response({ ...row, status: 'accepted', version: 4 }))
    .mockResolvedValueOnce(response({ items: [], event_has_submissions: true }))
  const view = await open('/operations/submissions')
  await view.findAll('select').at(1)?.setValue('pending')
  await flushPromises()
  await button(view, '处理进度').trigger('click')
  await flushPromises()
  await view.get('#submission-editor select').setValue('accepted')
  await view.get('#submission-editor').trigger('submit')
  await flushPromises()
  expect(view.text()).toContain('时连接异常')
  expect(view.get('#submission-editor select').attributes('disabled')).toBeDefined()
  await button(view, '核实上次操作').trigger('click')
  await flushPromises()
  const [first, second] = transport.mock.calls.filter(([, init]) => init?.method === 'PATCH')
  expect(first?.[1]?.body).toBe(second?.[1]?.body)
  expect(new Headers(first?.[1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(second?.[1]?.headers).get('Idempotency-Key'),
  )
  expect(view.text()).toContain('该状态下暂无稿件')
  expect(view.text()).not.toContain('LYC-0123')
})

it('攻略管理只向危机运营和超管显示，纯审核岗仍可访问审核', async () => {
  login(['review_operator'], ['guide_recommendations'])
  expect(menu.filter(canAccessMenu).map((entry) => entry.path)).not.toContain('/guides/governance')
  await router.push('/guides/governance')
  expect(router.currentRoute.value.path).toBe('/403')
  await router.push('/guides/governance/?view=comment')
  expect(router.currentRoute.value.path).toBe('/403')
  await router.push('/guides/reviews')
  expect(router.currentRoute.value.path).toBe('/guides/reviews')
  login(['crisis_operator'])
  expect(menu.filter(canAccessMenu).map((entry) => entry.path)).toContain('/guides/governance')
  await router.push('/guides/governance')
  expect(router.currentRoute.value.path).toBe('/guides/governance')
})

it('攻略审核列表和详情区分自动通过与既有人工通过记录', async () => {
  login(['review_operator'])
  const manual = {
    id,
    guide_id: id,
    version: 2,
    status: 'approved',
    title: '人工通过的攻略',
    author: { label: '小鲤鱼' },
    submitted_at: at,
  }
  const automatic = {
    ...manual,
    id: '00000000-0000-4000-8000-000000000002',
    title: '自动通过的攻略',
    automatic: true,
  }
  const submission = {
    revision: 2,
    title: automatic.title,
    category: 'life',
    attempt_id: automatic.id,
    body_blocks: [{ type: 'paragraph', spans: [{ text: '攻略内容', bold: false }] }],
    image_ids: [],
    images: [],
  }
  transport
    .mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ items: [manual, automatic] }))
    .mockResolvedValueOnce(response({ ...automatic, submission, public: submission }))
  const view = await open('/guides/reviews')
  expect(view.text()).toContain('暂无符合条件的审核记录')
  await view.get('label select:has(option[value="approved"])').setValue('approved')
  await flushPromises()
  const [manualRow, automaticRow] = view.findAll('tbody tr')
  expect(manualRow?.get('td:nth-child(3)').text()).toBe('已通过')
  expect(automaticRow?.get('td:nth-child(3)').text()).toBe('自动通过')
  await automaticRow?.get('button').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('投稿人 小鲤鱼 · 自动通过')
  expect(view.findAll('button').every((element) => element.text() !== '处理审核')).toBe(true)
})

it('危机运营读取已审版并按详情版本提交攻略下架原因', async () => {
  login(['crisis_operator'])
  const guide = { id, title: '现行攻略', version: 7, hidden: false, first_published_at: at }
  transport
    .mockResolvedValueOnce(response({ items: [guide] }))
    .mockResolvedValueOnce(
      response({
        ...guide,
        version: 8,
        public_revision: 3,
        category: 'life',
        body_blocks: [{ type: 'paragraph', spans: [{ text: '仅限已审正文', bold: false }] }],
        image_ids: [],
        images: [],
      }),
    )
    .mockResolvedValueOnce(response({ ...guide, version: 9, hidden: true }))
    .mockResolvedValueOnce(response({ items: [{ ...guide, version: 9, hidden: true }] }))
  const view = await open('/guides/governance')
  await button(view, '下架攻略').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('仅限已审正文')
  expect(view.text()).toContain('攻略将从小程序公开详情')
  await view.get('textarea').setValue('复核当前已审版本')
  await view.get('#guide-governance-editor').trigger('submit')
  await flushPromises()
  expect(transport.mock.calls[2]?.[0]).toBe(`/api/v1/admin/guide-governance/${id}/visibility`)
  expect(readBody(transport.mock.calls[2]?.[1])).toEqual({
    hidden: true,
    expected_version: 8,
    reason: '复核当前已审版本',
  })
  expect(view.text()).toContain('恢复展示')
})

it('筛选保留全局名次，从可选攻略新增一次人工推荐', async () => {
  login([], ['guide_recommendations'])
  const initial = {
    id,
    title: '小众攻略',
    category: 'life',
    rank: 2,
    on_home: false,
    version: 8,
    recommended: false,
    interaction_heat: 20,
    recommendation_bonus: 0,
    total_heat: 20,
    first_published_at: at,
  }
  const list = { items: [initial], display_count: 1, config_version: 1 }
  const toggled = {
    ...initial,
    version: 9,
    recommended: true,
    recommendation_bonus: 100,
    total_heat: 120,
  }
  transport
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response(toggled))
    .mockResolvedValueOnce(response({ ...list, items: [toggled] }))
  const view = await open('/guides/recommendations')
  await view.get('input:not([type=number])').setValue('小众')
  await view.get('form.experience-filters:not(.experience-panel)').trigger('submit')
  await flushPromises()
  expect(transport.mock.calls[1]?.[0]).toContain('keyword=')
  expect(view.get('tbody tr td').text()).toBe('2')
  expect(view.get('tbody').text()).toContain('未展示')
  await button(view, '新增推荐').trigger('click')
  await flushPromises()
  expect(transport.mock.calls[2]?.[0]).toContain('scope=available')
  await button(view.get('.candidate-list'), '开启推荐').trigger('click')
  await flushPromises()
  expect(readBody(transport.mock.calls[3]?.[1])).toEqual({
    recommended: true,
    expected_version: 8,
  })
  expect(view.get('tbody').text()).toContain('+100')
  expect(view.get('tbody').text()).toContain('未展示')
})

it('固定首图仅在运营授权下可发布，恢复默认携带当前版本', async () => {
  login([], ['banner_configuration'])
  const hero = {
    mode: 'custom',
    version: 3,
    image_asset_id: 'pavilion',
    preview_url: '/api/v1/admin/home/banner-asset-images/pavilion',
    kicker: '运营引导',
    title: '首图文案',
    subtitle: '当前首图预览',
  }
  transport.mockImplementation((input, init) => {
    if (typeof input === 'string' && input.endsWith('/home/hero'))
      return Promise.resolve(
        init?.method === 'PUT' ? response({ mode: 'default', version: 4 }) : response(hero),
      )
    if (typeof input === 'string' && input.includes('banner-assets?'))
      return Promise.resolve(response({ items: [] }))
    return Promise.resolve(new Response(null, { status: 404 }))
  })
  const view = await open('/operations/home-hero')
  expect(view.text()).toContain('首图文案')
  await button(view, '恢复默认').trigger('click')
  await flushPromises()
  await button(view, '确认恢复默认').trigger('click')
  await flushPromises()
  const update = transport.mock.calls.find((call) => call[1]?.method === 'PUT')
  expect(readBody(update?.[1])).toEqual({ mode: 'default', expected_version: 3 })
  expect(view.text()).toContain('当前生效：默认首图')
})

it.each([false, true])(
  '删除遇到引用冲突后同步素材卡，保留搜索及已加载页（原请求重试 %s）',
  async (retryFirst) => {
    login([], ['banner_configuration'])
    const assetId = '00000000-0000-4000-8000-000000000002'
    const imagePath = '/api/v1/admin/home/banner-asset-images/pavilion'
    const libraryPath = '/api/v1/admin/home/banner-assets'
    const selected = {
      asset_id: assetId,
      image_asset_id: 'pavilion',
      preview_url: imagePath,
      title: '水榭二号图',
      version: 5,
      reference_count: 0,
    }
    const first = { ...selected, asset_id: id, title: '水榭一号图' }
    const deleteKeys: (string | null)[] = []
    let directoryReads = 0
    let conflicting = false
    transport.mockImplementation((input, init) => {
      if (typeof input !== 'string') return Promise.resolve(new Response(null, { status: 404 }))
      if (input.startsWith(libraryPath + '?')) {
        directoryReads++
        const filter = new URL(input, 'http://127.0.0.1').searchParams
        if (filter.has('cursor'))
          return Promise.resolve(response({ items: [selected], next_cursor: 'third-page' }))
        return Promise.resolve(response({ items: [first], next_cursor: 'second-page' }))
      }
      if (input === `${libraryPath}/${assetId}`) {
        if (init?.method === 'DELETE') {
          expect(readBody(init)).toEqual({ expected_version: 5 })
          deleteKeys.push(new Headers(init.headers).get('Idempotency-Key'))
          if (retryFirst && deleteKeys.length === 1)
            return Promise.resolve(new Response(null, { status: 503 }))
          conflicting = true
          return Promise.resolve(new Response(null, { status: 409 }))
        }
        const references = conflicting
          ? [{ kind: 'hero', id, title: '固定首图', online: true, image_asset_id: 'pavilion' }]
          : []
        return Promise.resolve(
          response({
            ...selected,
            reference_count: references.length,
            references,
            versions: [],
          }),
        )
      }
      return Promise.resolve(new Response(null, { status: 404 }))
    })

    const view = await open('/operations/banner-assets')
    const filter = view.get('form.experience-filters')
    await filter.get('input').setValue('水榭')
    await filter.trigger('submit')
    await flushPromises()
    await button(view, '加载更多素材').trigger('click')
    await flushPromises()
    const grid = view.get('.asset-grid')
    const selectedCard = grid.get('li:nth-child(2)')
    expect(selectedCard.text()).toContain('0 处使用')
    await selectedCard.get('button').trigger('click')
    await flushPromises()
    await button(view, '删除素材').trigger('click')
    await button(view, '确认删除素材').trigger('click')
    await flushPromises()
    if (retryFirst) {
      await button(view, '核实上次操作').trigger('click')
      await flushPromises()
      expect(deleteKeys).toEqual([deleteKeys[0], deleteKeys[0]])
    }
    expect(deleteKeys[0]).toBeTruthy()
    expect(view.get('section[aria-label="素材引用"]').text()).toContain('固定首图')
    expect(selectedCard.text()).toContain('1 处使用')
    expect(grid.text()).toContain('水榭一号图')
    expect(filter.get('input').element.value).toBe('水榭')
    expect(directoryReads).toBe(3)
    expect(button(view, '加载更多素材').exists()).toBe(true)
  },
)

it('首次操作限流可再次提交，原结果未知后的限流保留原请求', async () => {
  login([], ['guide_recommendations'])
  const guide = {
    id,
    title: '限流验收攻略',
    category: 'life',
    rank: 1,
    on_home: true,
    version: 5,
    recommended: false,
    interaction_heat: 20,
    recommendation_bonus: 0,
    total_heat: 20,
    first_published_at: at,
  }
  const read = { items: [guide], display_count: 1, config_version: 1 }
  transport
    .mockResolvedValueOnce(response(read))
    .mockResolvedValueOnce(
      Response.json(
        { code: 429, error_code: 'RATE_LIMITED', request_id: 'fixture', message: '请求过多' },
        { status: 429 },
      ),
    )
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(response({ id, recommended: true }))
    .mockResolvedValueOnce(
      response({
        ...read,
        items: [{ ...guide, recommended: true, total_heat: 120, recommendation_bonus: 100 }],
      }),
    )
  const view = await open('/guides/recommendations')
  await button(view, '开启推荐').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('操作过于频繁，请稍后再试。')
  expect(view.text()).not.toContain('核实上次操作')
  await button(view, '开启推荐').trigger('click')
  await flushPromises()
  await button(view, '核实上次操作').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('请求过于频繁，暂时无法核实')
  await button(view, '核实上次操作').trigger('click')
  await flushPromises()
  const keys = transport.mock.calls
    .slice(1, 5)
    .map((call) => new Headers(call[1]?.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(keys[1]).toBeTruthy()
  expect(keys[1]).not.toBe(keys[0])
  expect(keys.slice(2)).toEqual([keys[1], keys[1]])
  expect(view.text()).toContain('取消推荐')
})

it('已审治理详情保留图片原位置，失效图省略后不重排编号', async () => {
  const path = `/api/v1/admin/guide-governance/${id}/images/${id}`
  transport.mockResolvedValueOnce(
    response({
      id,
      title: '已审版',
      version: 5,
      hidden: true,
      first_published_at: at,
      public_revision: 3,
      category: 'life',
      body_blocks: [{ type: 'paragraph', spans: [{ text: '管理正文', bold: false }] }],
      image_ids: [
        '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000003',
        id,
      ],
      images: [
        { id, position: 2, preview_url: path + '/preview', original_url: path + '/original' },
      ],
    }),
  )
  const detail = await createGuideOperationsClient('synthetic', () => true).governanceDetail(
    id,
    new AbortController().signal,
  )
  expect(detail.snapshot.images[0]?.position).toBe(2)
})

it('切换推荐范围查询失败时清除旧行与旧游标', async () => {
  login([], ['guide_recommendations'])
  const list = {
    items: [
      {
        id,
        title: '旧的一页',
        category: 'life',
        rank: 2,
        on_home: false,
        version: 8,
        recommended: false,
        interaction_heat: 20,
        recommendation_bonus: 0,
        total_heat: 20,
        first_published_at: at,
      },
    ],
    next_cursor: 'previous',
    display_count: 1,
    config_version: 1,
  }
  transport
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const view = await open('/guides/recommendations')
  expect(view.text()).toContain('旧的一页')
  await button(view, '首页展示中').trigger('click')
  await flushPromises()
  expect(view.text()).not.toContain('旧的一页')
  expect(view.text()).not.toContain('加载更多攻略')
  expect(transport.mock.calls[1]?.[0]).toContain('scope=home')
  expect(transport.mock.calls[1]?.[0]).not.toContain('cursor')
  expect(view.findAll('.floating-notice')).toHaveLength(1)
})

it('榜单跨页已变时从原条件首批重查', async () => {
  login([], ['guide_recommendations'])
  const page = { items: [], next_cursor: 'next', display_count: 1, config_version: 1 }
  transport
    .mockResolvedValueOnce(response(page))
    .mockResolvedValueOnce(Response.json({ error_code: 'GUIDE_RANK_CHANGED' }, { status: 409 }))
    .mockResolvedValueOnce(
      response({ ...page, next_cursor: null, display_count: 2, config_version: 2 }),
    )
  const view = await open('/guides/recommendations')
  await button(view, '加载更多攻略').trigger('click')
  await flushPromises()
  expect(transport.mock.calls[1]?.[0]).toContain('cursor=next')
  expect(transport.mock.calls[2]?.[0]).not.toContain('cursor')
  expect(view.text()).toContain('已重新查询第一页')
  const count = view.get('input[type=number]').element
  expect(count instanceof HTMLInputElement && count.value).toBe('2')
})

it('展示数回执先应用版本，刷新失败只重读且下一次保存沿用回执版本', async () => {
  login([], ['guide_recommendations'])
  const page = { items: [], display_count: 1, config_version: 6 }
  const saved = { display_count: 3, config_version: 7 }
  transport
    .mockResolvedValueOnce(response(page))
    .mockResolvedValueOnce(response(saved))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(response({ ...page, ...saved }))
    .mockResolvedValueOnce(response({ display_count: 4, config_version: 8 }))
    .mockResolvedValueOnce(response({ ...page, display_count: 4, config_version: 8 }))
  const view = await open('/guides/recommendations')
  const editor = view.get('form.experience-panel')
  await editor.get('input[type=number]').setValue('3')
  await editor.trigger('submit')
  await flushPromises()
  expect(view.text()).toContain('操作已完成，列表暂时未更新')
  expect(fieldValue(editor.get('input[type=number]').element)).toBe('3')
  expect(view.text()).not.toContain('核实上次操作')
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  await editor.get('input[type=number]').setValue('4')
  await editor.trigger('submit')
  await flushPromises()
  expect(transport.mock.calls.map(([, init]) => init?.method ?? 'GET')).toEqual([
    'GET',
    'PUT',
    'GET',
    'GET',
    'PUT',
    'GET',
  ])
  expect(readBody(transport.mock.calls[4]?.[1])).toEqual({ display_count: 4, expected_version: 7 })
  expect(fieldValue(editor.get('input[type=number]').element)).toBe('4')
})

it('推荐候选旧页变更后沿当时筛选重查首批，旧游标和候选不拼接', async () => {
  login([], ['guide_recommendations'])
  const list = { items: [], display_count: 3, config_version: 2 }
  const row = {
    id,
    title: '被旧游标遗漏的攻略',
    category: 'life',
    rank: 2,
    on_home: true,
    version: 5,
    recommended: false,
    interaction_heat: 2,
    recommendation_bonus: 0,
    total_heat: 2,
    first_published_at: at,
  }
  transport
    .mockResolvedValueOnce(response(list))
    .mockResolvedValueOnce(response({ ...list, items: [row], next_cursor: 'legacy' }))
    .mockResolvedValueOnce(response({ ...list, items: [row], next_cursor: 'legacy' }))
    .mockResolvedValueOnce(Response.json({ error_code: 'GUIDE_RANK_CHANGED' }, { status: 409 }))
    .mockResolvedValueOnce(response(list))
  const view = await open('/guides/recommendations')
  await button(view, '新增推荐').trigger('click')
  await flushPromises()
  await view.get('[role=dialog] input').setValue('筛选保留')
  await view.get('[role=dialog] form').trigger('submit')
  await flushPromises()
  await button(view, '加载更多候选').trigger('click')
  await flushPromises()
  const scopes = transport.mock.calls.slice(3).map(([url]) => {
    if (typeof url !== 'string') throw new Error('缺少候选请求地址')
    return new URL(url, 'http://127.0.0.1').searchParams
  })
  expect(scopes.map((param) => [param.get('keyword'), param.get('cursor')])).toEqual([
    ['筛选保留', 'legacy'],
    ['筛选保留', null],
  ])
  expect(view.text()).not.toContain(row.title)
})

it('选图器在搜索条件变动及失败期间不能选用旧的已加载图片', async () => {
  login([], ['banner_configuration'])
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn().mockReturnValue('blob:private-search-result'),
      revokeObjectURL: vi.fn(),
    }),
  )
  respondWith((input) => {
    if (typeof input !== 'string') return new Response(null, { status: 404 })
    if (input.endsWith('/home/hero')) return response({ mode: 'default', version: 1 })
    if (input.startsWith(libraryURL + '?'))
      return input.includes('keyword=')
        ? new Response(null, { status: 503 })
        : response({ items: [assetA], next_cursor: 'old' })
    if (input === assetA.preview_url)
      return new Response('已授权图片', { headers: { 'Content-Type': 'image/jpeg' } })
    return new Response(null, { status: 404 })
  })
  const view = await open('/operations/home-hero')
  await button(view, '更换背景图').trigger('click')
  await flushPromises()
  await view.get('.asset-option img').trigger('load')
  expect(view.get('.asset-option').attributes('disabled')).toBeUndefined()
  await view.get('.asset-picker input').setValue('其他图')
  expect(view.get('.asset-option').attributes('disabled')).toBeDefined()
  expect(button(view, '加载更多素材').attributes('disabled')).toBeDefined()
  await view.get('.asset-option').trigger('click')
  expect(view.text()).toContain('请选择一张已审素材后发布')
  await view.get('.asset-picker form.experience-filters').trigger('submit')
  await flushPromises()
  expect(view.find('.asset-option').exists()).toBe(false)
  expect(view.text()).not.toContain('加载更多素材')
})

it('轮播正式文章保存使用可预览的规范值，控件保留原串内的换行供拒绝', async () => {
  login([], ['banner_configuration'])
  const shortURL = 'https://mp.weixin.qq.com/s/ABcd_12'
  const banner = {
    id,
    title: '文章轮播',
    image_asset_id: 'pavilion',
    image_url: '/api/v1/home/banner-assets/pavilion',
    preview_url: assetA.preview_url,
    position: 2,
    online: false,
    target: { kind: 'article', article_url: shortURL },
    version: 3,
  }
  const writes: RequestInit[] = []
  respondWith((input, init = {}) => {
    if (typeof input !== 'string') return new Response(null, { status: 404 })
    if (input.includes('/home/banner-events') || input.startsWith(libraryURL + '?'))
      return response({ items: [] })
    if (input.includes('/home/banners?')) return response({ items: [banner] })
    if (input.endsWith('/home/banners/' + id) && init.method === 'PATCH') {
      writes.push(init)
      return response({ ...banner, version: 4 })
    }
    return new Response(null, { status: 404 })
  })
  const view = await open('/operations/home-banners')
  await button(view, '编辑轮播').trigger('click')
  await flushPromises()
  const article = view.get('#home-banner-editor textarea')
  const input = 'https://mp.weixin.qq.com/s/AB\ncd_12'
  await article.setValue(input)
  expect(fieldValue(article.element)).toBe(input)
  expect(article.attributes('aria-invalid')).toBe('true')
  expect(view.find('#home-banner-editor a').exists()).toBe(false)
  await view.get('#home-banner-editor').trigger('submit')
  expect(writes).toHaveLength(0)
  await article.setValue('\u3000\uFEFF' + shortURL + '\u3000')
  expect(view.get('#home-banner-editor a').attributes('href')).toBe(shortURL)
  await view.get('#home-banner-editor').trigger('submit')
  await flushPromises()
  expect(writes).toHaveLength(1)
  expect(readBody(writes[0])).toMatchObject({
    target: { kind: 'article', article_url: shortURL },
    expected_version: 3,
  })
})

it.each([undefined, id])('评论治理只显示自身隐藏位，根评论关联值 %s', async (rootId) => {
  login(['crisis_operator'])
  const row = {
    id,
    guide_id: id,
    guide_title: '已下架攻略',
    root_id: rootId,
    body: '待复核回复',
    author: { label: '小鲤鱼' },
    submitted_at: at,
    version: 2,
    status: 'approved',
    hidden: true,
  }
  const restored = { ...row, hidden: false, version: 3 }
  transport
    .mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ items: [row] }))
    .mockResolvedValueOnce(response(restored))
    .mockResolvedValueOnce(response({ items: [restored] }))
  const view = await open('/guides/governance')
  await button(view, '评论管理').trigger('click')
  await flushPromises()
  const kind = rootId ? '回复' : '评论'
  await button(view, '恢复' + kind).trigger('click')
  await view.get('#guide-governance-editor textarea').setValue('解除自身隐藏')
  await view.get('#guide-governance-editor').trigger('submit')
  await flushPromises()
  expect(view.text()).toContain('当前' + kind + '未隐藏')
  expect(view.text()).not.toContain('已展示')
  await button(view, '查看详情').trigger('click')
  expect(view.text()).toContain('当前状态：未隐藏')
  expect(view.text()).not.toContain('可公开')
})

it('原键恢复默认后查询到新版时提示当前首图，原键和原版本不变', async () => {
  login([], ['banner_configuration'])
  const hero = {
    mode: 'custom',
    version: 6,
    image_asset_id: 'pavilion',
    preview_url: '/api/v1/admin/home/banner-asset-images/pavilion',
    kicker: '初始引导',
    title: '首图第六版',
    subtitle: '当前首图预览',
  }
  let updates = 0
  transport.mockImplementation((input, init) => {
    if (typeof input === 'string' && input.endsWith('/home/hero')) {
      if (init?.method !== 'PUT') return Promise.resolve(response(hero))
      return ++updates === 1
        ? Promise.resolve(new Response(null, { status: 503 }))
        : Promise.resolve(response({ ...hero, version: 8, title: '首图第八版' }))
    }
    if (typeof input === 'string' && input.includes('banner-assets?'))
      return Promise.resolve(response({ items: [] }))
    return Promise.resolve(new Response(null, { status: 404 }))
  })
  const view = await open('/operations/home-hero')
  await button(view, '恢复默认').trigger('click')
  await flushPromises()
  await button(view, '确认恢复默认').trigger('click')
  await flushPromises()
  await button(view, '核实上次操作').trigger('click')
  await flushPromises()
  const calls = transport.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(calls).toHaveLength(2)
  expect(calls[1]?.[1]?.body).toBe(calls[0]?.[1]?.body)
  expect(new Headers(calls[1]?.[1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(calls[0]?.[1]?.headers).get('Idempotency-Key'),
  )
  expect(view.text()).toContain('原操作已受理，之后已有更新。当前为自定义首图第 8 版。')
  expect(view.text()).toContain('首图第八版')
  expect(view.text()).not.toContain('固定首图已恢复默认')
})

it('主动查询和直接打开已读评论均不提示查询完成', async () => {
  login(['crisis_operator'])
  const comment = {
    id,
    guide_id: id,
    guide_title: '所属攻略',
    body: '已读评论',
    author: { label: '小鲤鱼' },
    submitted_at: at,
    version: 2,
    status: 'approved',
    hidden: false,
  }
  transport
    .mockResolvedValueOnce(response({ items: [] }))
    .mockResolvedValueOnce(response({ items: [comment] }))
  const view = await open('/guides/governance')
  await button(view, '评论管理').trigger('click')
  await flushPromises()
  expect(view.text()).not.toContain('查询已完成')
  await button(view, '查看详情').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('已读评论')
  expect(view.text()).not.toContain('查询已完成')
  expect(transport).toHaveBeenCalledTimes(2)
})

it('固定首图预览与保存同时规范空白、控制字符、换行和码点', async () => {
  login([], ['banner_configuration'])
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn().mockReturnValue('blob:hero-preview'),
      revokeObjectURL: vi.fn(),
    }),
  )
  const original = {
    mode: 'custom',
    version: 4,
    image_asset_id: 'pavilion',
    preview_url: '/api/v1/admin/home/banner-asset-images/pavilion',
    kicker: '首图引导',
    title: '仍在生效的首图',
    subtitle: '首图副标题',
  }
  const multiline = '甲🐟'.repeat(59) + '\n乙'
  transport.mockImplementation((input, init) => {
    if (input === original.preview_url)
      return Promise.resolve(
        new Response('有效文件响应', {
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      )
    if (typeof input === 'string' && input.includes('banner-assets?'))
      return Promise.resolve(response({ items: [] }))
    if (init?.method === 'PUT')
      return Promise.resolve(response({ ...original, version: 5, title: multiline }))
    return Promise.resolve(response(original))
  })
  const view = await open('/operations/home-hero')
  await view.get('img[src="blob:hero-preview"]').trigger('load')
  const form = view.get('form.experience-editor')
  const kicker = form.get('input')
  const title = form.get('textarea')
  await kicker.setValue('\uFEFF\u0085\uFEFF')
  expect(view.get('.banner-preview figcaption span').text()).toBe('')
  await form.trigger('submit')
  expect(view.text()).toContain('引导文案须填写 1–80 个字符。')
  await kicker.setValue('首图引导')
  for (const control of ['\u0000', '\t', '\u007f', '\u0085']) {
    await title.setValue(`甲${control}乙`)
    await form.trigger('submit')
    expect(view.text()).toContain('主标题包含不可用字符')
  }
  await title.setValue('🐟'.repeat(121))
  await form.trigger('submit')
  expect(view.text()).toContain('主标题须填写 1–120 个字符。')
  expect(transport.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)
  await title.setValue(`\uFEFF\u0085 \r\n${multiline.replace('\n', '\r')}\uFEFF`)
  expect(view.get('.banner-preview figcaption strong').text()).toBe(multiline)
  await form.trigger('submit')
  await flushPromises()
  const update = transport.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(readBody(update?.[1])).toEqual({
    mode: 'custom',
    image_asset_id: 'pavilion',
    kicker: '首图引导',
    title: multiline,
    subtitle: '首图副标题',
    crop: { x: 50, y: 50, scale: 1 },
    expected_version: 4,
  })
})

it('从裁切预览打开素材库并将手动裁切保存为首图版本', async () => {
  login([], ['banner_configuration'])
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn().mockReturnValue('blob:approved-hero'),
      revokeObjectURL: vi.fn(),
    }),
  )
  const original = {
    ...assetB,
    title: '原始首图',
    image_asset_id: 'home-hero-original',
    preview_url: '/api/v1/admin/home/banner-asset-images/home-hero-original',
    protected: true,
  }
  let published: unknown = {
    mode: 'default',
    version: 1,
    image_asset_id: original.image_asset_id,
    preview_url: original.preview_url,
  }
  respondWith((input, init) => {
    if (input === original.preview_url || input === assetA.preview_url)
      return new Response('已审图片', { headers: { 'Content-Type': 'image/jpeg' } })
    if (typeof input === 'string' && input.includes('banner-assets?'))
      return response({ items: [original, assetA] })
    if (init?.method === 'PUT') {
      const settings = readBody(init)
      if (!settings || typeof settings !== 'object') throw new Error('缺少首图设置')
      published = { ...settings, version: 2, preview_url: assetA.preview_url }
    }
    return response(published)
  })
  const view = await open('/operations/home-hero')
  expect(view.find('section.asset-picker').exists()).toBe(false)
  await button(view, '更换背景图').trigger('click')
  await flushPromises()
  expect(view.get('section.asset-picker').text()).toContain('原始首图')
  const options = view.findAll('button.asset-option')
  const asset = options.find((option) => option.text().includes('素材 A'))
  if (!asset) throw new Error('缺少已审素材')
  await asset.get('img').trigger('load')
  await asset.trigger('click')
  await flushPromises()
  expect(view.find('section.asset-picker').exists()).toBe(false)
  await view.get('section[aria-label="首图预览"] img').trigger('load')
  const controls = view.findAll('.hero-crop-controls input[type="range"]')
  expect(controls).toHaveLength(3)
  await controls[0]?.setValue('1.72')
  await controls[1]?.setValue('18')
  await controls[2]?.setValue('73')
  expect(view.get('.banner-preview').attributes('style')).toContain('--banner-position: 18% 73%')
  await view.get('form.experience-editor').trigger('submit')
  await flushPromises()
  const update = transport.mock.calls.find(([, init]) => init?.method === 'PUT')
  expect(readBody(update?.[1])).toMatchObject({
    image_asset_id: 'pavilion',
    crop: { x: 18, y: 73, scale: 1.72 },
    expected_version: 1,
  })
  expect(view.text()).toContain('当前生效：自定义首图 · 第 2 版')
})

it('活动删除在独立弹窗二次确认，成功后自动更新活动列表', async () => {
  login([], ['activity_configuration'])
  const event = {
    id,
    title: '专用验收征集',
    intro: '测试删除时仍保留已收到的投稿。',
    mode: 'internal',
    opens_at: at,
    closes_at: '2026-12-20T09:00:00+08:00',
    published: true,
    version: 7,
    phase: 'open',
  }
  transport
    .mockResolvedValueOnce(response({ items: [event] }))
    .mockResolvedValueOnce(response({ id, version: 8, deleted: true }))
    .mockResolvedValueOnce(response({ items: [] }))
  const view = await open('/operations/events')
  expect(view.text()).toContain(event.title)
  expect(view.text()).not.toContain('刷新列表')
  await button(view, '删除活动').trigger('click')
  await flushPromises()
  expect(view.get('[role=dialog]').text()).toContain('已有投稿与回执仍可查看')
  expect(transport).toHaveBeenCalledTimes(1)
  await button(view, '确认删除').trigger('click')
  await flushPromises()
  expect(transport.mock.calls[1]?.[0]).toBe('/api/v1/admin/events/' + id)
  const request = transport.mock.calls[1]?.[1]
  expect(request?.method).toBe('DELETE')
  expect(new Headers(request?.headers).get('Idempotency-Key')).toBeTruthy()
  expect(readBody(request)).toEqual({ expected_version: 7 })
  expect(transport.mock.calls[2]?.[0]).toBe('/api/v1/admin/events?limit=20')
  expect(view.text()).toContain('暂无征集活动')
  expect(view.text()).not.toContain(event.title)
})

function enableBannerImages() {
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn().mockReturnValue('blob:approved-hero'),
      revokeObjectURL: vi.fn(),
    }),
  )
}
function fixtureHero(asset: typeof assetA = assetA) {
  return {
    mode: 'default',
    version: 1,
    image_asset_id: asset.image_asset_id,
    preview_url: asset.preview_url,
  }
}

it('关闭首图选图弹窗后在主页核实，正式发布携带新受理的图片', async () => {
  login([], ['banner_configuration'])
  enableBannerImages()
  const writes: RequestInit[] = []
  let updates = 0
  let hero: unknown = fixtureHero()
  respondWith((input, init = {}) => {
    if (input === '/api/v1/admin/media-upload-intents') return new Response(null, { status: 404 })
    if (input === libraryURL && init.method === 'POST') {
      writes.push(init)
      return writes.length === 1 ? new Response(null, { status: 503 }) : response(assetB, 201)
    }
    if (input === libraryURL + '/' + assetB.asset_id) return response(assetDetail(assetB))
    if (typeof input === 'string' && input.startsWith(libraryURL + '?'))
      return response({ items: [assetA] })
    if (input === assetA.preview_url || input === assetB.preview_url)
      return new Response('授权图片', { headers: { 'Content-Type': 'image/jpeg' } })
    if (init.method === 'PUT') {
      const settings = readBody(init)
      expect(settings).toMatchObject({
        image_asset_id: assetB.image_asset_id,
        title: '更换后的首图',
      })
      if (settings && typeof settings === 'object')
        hero = { ...settings, version: 2, preview_url: assetB.preview_url }
      updates++
    }
    return response(hero)
  })
  const view = await open('/operations/home-hero')
  await view.get('.hero-crop-surface img').trigger('load')
  await view.get('form.experience-editor textarea').setValue('更换后的首图')
  await button(view, '更换背景图').trigger('click')
  await flushPromises()
  await button(view, '上传新素材').trigger('click')
  await view.get('.asset-upload input:not([type=file])').setValue('核实后用作背景')
  await chooseUploadFile(view, newUploadFile('hero.jpg'))
  await view.get('form.asset-upload').trigger('submit')
  await flushPromises()
  await button(view, '关闭').trigger('click')
  await flushPromises()
  expect(view.find('.asset-picker').exists()).toBe(false)
  await button(view, '核实上次上传').trigger('click')
  await flushPromises()
  expect(writes).toHaveLength(2)
  const keys = writes.map((init) => new Headers(init.headers).get('Idempotency-Key'))
  expect(keys[1]).toBe(keys[0])
  expect(button(view, '保存并发布').attributes('disabled')).toBeDefined()
  await view.get('main [hidden] img').trigger('load')
  await flushPromises()
  await view.get('.hero-crop-surface img').trigger('load')
  expect(button(view, '保存并发布').attributes('disabled')).toBeUndefined()
  await view.get('form.experience-editor').trigger('submit')
  await flushPromises()
  expect(updates).toBe(1)
})

it('收起首图上传保留文件，预览失败后重选同一张图可以恢复', async () => {
  login([], ['banner_configuration'])
  enableBannerImages()
  let reads = 0
  respondWith((input) => {
    if (input === assetA.preview_url)
      return ++reads === 1
        ? new Response(null, { status: 503 })
        : new Response('授权图片', { headers: { 'Content-Type': 'image/jpeg' } })
    if (typeof input === 'string' && input.startsWith(libraryURL + '?'))
      return response({ items: [assetA] })
    return response(fixtureHero())
  })
  const view = await open('/operations/home-hero')
  expect(view.get('.hero-crop-surface').text()).toContain('预览不可用')
  await view.get('form.experience-editor textarea').setValue('保留正在编辑的文案')
  await button(view, '更换背景图').trigger('click')
  await flushPromises()
  await view.get('.asset-option img').trigger('load')
  await button(view, '上传新素材').trigger('click')
  await view.get('.asset-upload input:not([type=file])').setValue('尚未提交的名称')
  const file = newUploadFile('guard.jpg')
  await chooseUploadFile(view, file)
  await button(view, '收起上传').trigger('click')
  const beforeLeave = new Event('beforeunload', { cancelable: true })
  globalThis.dispatchEvent(beforeLeave)
  expect(beforeLeave.defaultPrevented).toBe(true)
  await button(view, '上传新素材').trigger('click')
  expect(fieldValue(view.get('.asset-upload input:not([type=file])').element)).toBe(
    '尚未提交的名称',
  )
  expect(view.get<HTMLInputElement>('input[type=file]').element.files?.[0]).toBe(file)
  const { ElMessageBox } = await import('element-plus')
  const confirm = vi.spyOn(ElMessageBox, 'confirm')
  try {
    confirm.mockRejectedValueOnce('cancel')
    await view.get('.asset-option').trigger('click')
    await flushPromises()
    expect(view.get<HTMLInputElement>('input[type=file]').element.files?.[0]).toBe(file)
    confirm.mockImplementationOnce(() =>
      Promise.resolve('confirm' as Awaited<ReturnType<typeof ElMessageBox.confirm>>),
    )
    await view.get('.asset-option').trigger('click')
    await flushPromises()
    expect(view.find('.asset-picker').exists()).toBe(false)
    expect(reads).toBe(3)
    await view.get('.hero-crop-surface img').trigger('load')
    expect(button(view, '保存并发布').attributes('disabled')).toBeUndefined()
    expect(fieldValue(view.get('form.experience-editor textarea').element)).toBe(
      '保留正在编辑的文案',
    )
  } finally {
    confirm.mockRestore()
  }
})

it('轮播删除已受理后列表失败，关闭删除弹窗且恢复只读', async () => {
  login([], ['banner_configuration'])
  const banner = {
    id,
    title: '待删轮播',
    image_asset_id: assetA.image_asset_id,
    preview_url: assetA.preview_url,
    image_url: '/api/v1/home/banner-assets/pavilion',
    position: 0,
    online: false,
    target: { kind: 'article', article_url: 'https://mp.weixin.qq.com/s/ABcd_12' },
    version: 1,
  }
  let reads = 0
  let deletes = 0
  respondWith((input, init) => {
    if (init?.method === 'DELETE') {
      deletes++
      return response({ id, version: 2, deleted: true })
    }
    if (typeof input === 'string' && input.includes('/home/banners?')) {
      reads++
      if (reads === 1) return response({ items: [banner] })
      if (reads === 2) return new Response(null, { status: 503 })
      return response({ items: [] })
    }
    return response({ items: [] })
  })
  const view = await open('/operations/home-banners')
  await button(view, '删除轮播').trigger('click')
  await button(view, '确认删除轮播').trigger('click')
  await flushPromises()
  expect(view.find('.el-dialog').exists()).toBe(false)
  expect(view.text()).not.toContain('待删轮播')
  expect(view.text()).toContain('轮播已删除，列表暂时未更新')
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  expect(reads).toBe(3)
  expect(deletes).toBe(1)
})

it('征集设置已追加活动时自动刷新不回退首批', async () => {
  login([], ['activity_configuration'])
  const event = {
    id,
    title: '第一批活动',
    intro: '测试介绍',
    mode: 'info',
    opens_at: at,
    closes_at: '2026-12-20T09:00:00+08:00',
    published: true,
    version: 1,
    phase: 'open',
  }
  let reads = 0
  respondWith((input) => {
    if (typeof input === 'string' && input.includes('/admin/events')) {
      reads++
      return input.includes('cursor=')
        ? response({
            items: [{ ...event, id: assetB.asset_id, title: '第二批活动' }],
            next_cursor: null,
          })
        : response({ items: [event], next_cursor: 'later' })
    }
    return response({ items: [] })
  })
  const view = await open('/operations/events')
  await button(view, '加载更多活动').trigger('click')
  await flushPromises()
  globalThis.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(view.text()).toContain('第一批活动')
  expect(view.text()).toContain('第二批活动')
  expect(reads).toBe(2)
})
it('恢复旧盒遇到同期已占用，保留隐藏并仅重读原盒，不替换新稿', async () => {
  login(['review_operator'])
  const box = {
    ...item,
    category: 'task_box',
    task_box_event_id: '00000000-0000-4000-8000-000000000021',
  }
  const detail = {
    ...box,
    original: { body: '旧盒公开正文', author: '作者', notice: '' },
    story: null,
    comments: [],
    comments_more: false,
    exportable: false,
    public_visible: false,
    can_manage_visibility: true,
    visibility_reason: '下架',
  }
  transport
    .mockResolvedValueOnce(response({ items: [box], next_cursor: null }))
    .mockResolvedValueOnce(response(detail))
    .mockResolvedValueOnce(
      Response.json(
        {
          code: 409,
          error_code: 'TASK_BOX_ALREADY_CREATED',
          request_id: 'conflict',
          message: '已有任务盒',
        },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(response(detail))
  const view = await open('/content/wishes')
  await button(view, '查看详情').trigger('click')
  await flushPromises()
  await view.get('textarea').setValue('恢复原盒')
  await view.get('section[aria-label="运营可见性"] form').trigger('submit')
  await flushPromises()
  expect(view.text()).toContain('运营隐藏')
  expect(view.text()).toContain('本期已有其他任务盒或草稿')
  expect(view.text()).not.toContain('已恢复运营可见性')
  expect(transport.mock.calls[3]?.[0]).toBe(transport.mock.calls[1]?.[0])
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1)
})
it('恢复旧盒丢回执后仅核实原请求，撤岗立即清空原文和待核实状态', async () => {
  login(['review_operator'])
  const box = {
    ...item,
    category: 'task_box',
    task_box_event_id: '00000000-0000-4000-8000-000000000021',
  }
  const detail = {
    ...box,
    original: { body: '正在恢复的旧盒', author: '作者', notice: '' },
    story: null,
    comments: [],
    comments_more: false,
    exportable: false,
    public_visible: false,
    can_manage_visibility: true,
    visibility_reason: '下架',
  }
  transport
    .mockResolvedValueOnce(response({ items: [box], next_cursor: null }))
    .mockResolvedValueOnce(response(detail))
    .mockRejectedValueOnce(new TypeError('连接已断开'))
    .mockResolvedValueOnce(
      response({ hidden: true, visibility_revision: 8, visibility_reason: '恢复原盒' }),
    )
  const view = await open('/content/wishes')
  await button(view, '查看详情').trigger('click')
  await flushPromises()
  await view.get('textarea').setValue('恢复原盒')
  const submit = async () => {
    await view.get('section[aria-label="运营可见性"] form').trigger('submit')
    await flushPromises()
  }
  await submit()
  expect(view.text()).toContain('核实上次操作')
  await submit()
  expect(view.text()).toContain('核实上次操作')
  const writes = transport.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(writes).toHaveLength(2)
  expect(writes[1]?.[0]).toBe(writes[0]?.[0])
  expect(readBody(writes[1]?.[1])).toEqual(readBody(writes[0]?.[1]))
  expect(new Headers(writes[1]?.[1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(writes[0]?.[1]?.headers).get('Idempotency-Key'),
  )
  useAdminStore().forbidden++
  await flushPromises()
  expect(view.text()).not.toContain('正在恢复的旧盒')
  expect(view.text()).not.toContain('核实上次操作')
})
