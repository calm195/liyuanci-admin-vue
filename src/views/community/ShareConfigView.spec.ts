import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { menu, router, canAccessMenu } from '@/router'
import { useAdminStore } from '@/stores/admin'
import type { CommunityPermission } from '@/types/admin'
import { defaults } from '@/types/share-config'

const transport = vi.fn<typeof fetch>()
const path = '/operations/share-config'
const api = '/api/v1/admin/share-config'
let pinia: ReturnType<typeof createPinia>
let wrapper: VueWrapper | undefined
function login(permissions: CommunityPermission[], supervisor = false) {
  useAdminStore().session = {
    token: 'session',
    account: {
      id: 'operator',
      login_name: '校园运营',
      version: 1,
      roles: supervisor ? ['super_admin'] : [],
      community_permissions: permissions,
      active: true,
    },
  }
}
function respond(data: unknown) {
  return Response.json({ code: 0, request_id: 'test', message: '成功', data })
}
const published = {
  schema: 1,
  published: defaults,
  revision: 7,
  published_asset_valid: true,
  capabilities: { edit: false, publish: false, rollback: false, assets: false },
}
const editable = {
  ...published,
  draft: defaults,
  draft_version: 9,
  base_revision: 7,
  stale: false,
  draft_asset_valid: true,
  capabilities: { ...published.capabilities, edit: true },
}
const admin = {
  ...editable,
  capabilities: { edit: true, publish: true, rollback: true, assets: true },
}
async function open() {
  await router.push(path)
  const view = mount(RouterView, {
    global: { plugins: [pinia, router], stubs: { NoticePortal: true } },
  })
  wrapper = view
  await flushPromises()
  return view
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
it('分享权限独立于轮播和稿件处理，未授权直达也被拒绝', async () => {
  const paths = () => menu.filter(canAccessMenu).map((v) => v.path)
  login(['banner_configuration'])
  expect(paths()).not.toContain(path)
  await router.push(path)
  expect(router.currentRoute.value.path).toBe('/403')
  for (const permission of ['share_configuration', 'share_history'] as const) {
    login([permission])
    expect(paths()).toContain(path)
    expect(paths()).not.toContain('/operations/submissions')
    expect(paths()).not.toContain('/operations/banner-assets')
  }
})
it('历史查阅岗可见线上图文，没有编辑或发布操作', async () => {
  login(['share_history'])
  transport.mockResolvedValueOnce(respond(published)).mockResolvedValueOnce(respond({ items: [] }))
  const view = await open()
  expect(view.get('#slogan').attributes('disabled')).toBeDefined()
  expect(view.find('#publish').exists()).toBe(false)
  expect(view.find('#save').exists()).toBe(false)
  expect(view.find('#choose').exists()).toBe(false)
  await view.get('[data-tab="history"]').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('还没有发布记录')
  expect(transport).toHaveBeenCalledTimes(2)
})
it('分享配置岗校验文案、保留最后一项，不请求未授权素材，撤权后清除草稿', async () => {
  login(['share_configuration'])
  transport.mockResolvedValueOnce(
    respond({
      ...editable,
      draft: { ...defaults, slogan: '未发布介绍', hero: { image_asset_id: 'photo-abc' } },
    }),
  )
  const view = await open()
  expect(view.text()).toContain('需轮播配置权限')
  expect(view.find('#publish').exists()).toBe(false)
  for (const s of defaults.sections)
    await view.get('[data-flip="item-' + s.key + '"]').trigger('click')
  expect(view.findAll('.slot')).toHaveLength(1)
  await view.get('#slogan').setValue('www.example.com')
  expect(view.get('#save').attributes('disabled')).toBeDefined()
  expect(view.text()).toContain('单行纯文本')
  await view.get('#undo').trigger('click')
  expect(view.findAll('.slot')).toHaveLength(4)
  expect(transport).toHaveBeenCalledTimes(1)
  const session = useAdminStore().session
  if (session) session.account.community_permissions = []
  await flushPromises()
  expect(view.find('#slogan').exists()).toBe(false)
  expect(view.text()).not.toContain('未发布介绍')
})
it('保存结果未知锁定编辑，核实只重放相同载荷、版本和幂等键，成功后回读', async () => {
  login([], true)
  transport
    .mockResolvedValueOnce(respond(admin))
    .mockRejectedValueOnce(new TypeError('响应中断'))
    .mockResolvedValueOnce(
      respond({
        action: 'save_draft',
        revision: 7,
        base_revision: 7,
        draft_version: 10,
        stale: false,
      }),
    )
    .mockResolvedValueOnce(
      respond({ ...admin, draft_version: 10, draft: { ...defaults, slogan: '校园生活' } }),
    )
  const view = await open()
  await view.get('#slogan').setValue('  校园生活  ')
  await view.get('#save').trigger('click')
  await flushPromises()
  expect(view.get('#slogan').attributes('disabled')).toBeDefined()
  expect(view.get('#publish').attributes('disabled')).toBeDefined()
  await view.get('#verify').trigger('click')
  await flushPromises()
  const calls = transport.mock.calls.filter(([url]) => url === api + '/draft')
  expect(calls).toHaveLength(2)
  expect(calls[0]?.[1]?.body).toBe(calls[1]?.[1]?.body)
  const keys = calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(keys[0]).toEqual(keys[1])
  expect(view.get('#publish').attributes('disabled')).toBeUndefined()
  expect(view.text()).toContain('草稿第 10 版')
})

it('版本冲突保留本地编辑，重新读取并比对后才能覆盖他人草稿', async () => {
  login([], true)
  transport
    .mockResolvedValueOnce(respond(admin))
    .mockResolvedValueOnce(
      Response.json(
        {
          code: 409,
          message: '版本已更新',
          error_code: 'VERSION_CONFLICT',
          request_id: 'conflict',
        },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(
      respond({ ...admin, draft_version: 10, draft: { ...defaults, slogan: '别人保存的内容' } }),
    )
  const view = await open()
  await view.get('#slogan').setValue('本地编辑')
  await view.get('#save').trigger('click')
  await flushPromises()
  await view.get('#refresh').trigger('click')
  await flushPromises()
  expect(view.text()).toContain('草稿已被其他人更新')
  expect(view.get('#slogan').element).toHaveProperty('value', '本地编辑')
  expect(view.get('#save').attributes('disabled')).toBeDefined()
  expect(view.get('#publish').attributes('disabled')).toBeDefined()
  expect(view.find('#rebase').exists()).toBe(true)
  await view.get('#undo').trigger('click')
  expect(view.get('#slogan').element).toHaveProperty('value', '别人保存的内容')
})
it('已保存但最新状态回读失败时，重试只重新读取，不再发送写命令', async () => {
  login([], true)
  transport
    .mockResolvedValueOnce(respond(admin))
    .mockResolvedValueOnce(
      respond({
        action: 'save_draft',
        revision: 7,
        draft_version: 10,
        base_revision: 7,
        stale: false,
      }),
    )
    .mockRejectedValueOnce(new TypeError('连接断开'))
    .mockResolvedValueOnce(
      respond({ ...admin, draft_version: 10, draft: { ...defaults, slogan: '校园伙伴' } }),
    )
  const view = await open()
  await view.get('#slogan').setValue('校园伙伴')
  await view.get('#save').trigger('click')
  await flushPromises()
  expect(view.get('#publish').attributes('disabled')).toBeDefined()
  expect(view.find('#verify').exists()).toBe(false)
  await view.get('#refresh').trigger('click')
  await flushPromises()
  expect(view.get('#publish').attributes('disabled')).toBeUndefined()
  expect(transport.mock.calls.filter(([url]) => url === api + '/draft')).toHaveLength(1)
})

it.each([
  [422, 'CONTENT_REVIEW_REQUIRED', 'slogan', 'slogan'],
  [409, 'BANNER_IMAGE_INVALID', 'hero', 'choose'],
] as const)(
  '丢包后原键核实遇到确定拒绝 %s %s，允许修正原草稿',
  async (status, code, field, target) => {
    login([], true)
    transport
      .mockResolvedValueOnce(respond(admin))
      .mockRejectedValueOnce(new TypeError('响应中断'))
      .mockResolvedValueOnce(
        Response.json(
          {
            code: status,
            message: '请求未完成',
            error_code: code,
            field,
            request_id: 'rejection',
          },
          { status },
        ),
      )
    const view = await open()
    await view.get('#slogan').setValue('修改这条草稿')
    await view.get('#save').trigger('click')
    await flushPromises()
    await view.get('#verify').trigger('click')
    await flushPromises()
    expect(view.find('#verify').exists()).toBe(false)
    expect(view.get('#' + target).attributes('disabled')).toBeUndefined()
    expect(view.get('#slogan').element).toHaveProperty('value', '修改这条草稿')
    expect(view.get('#save').attributes('disabled')).toBeDefined()
    expect(view.find('#goto').exists()).toBe(true)
  },
)

it('原键核实遇到非业务回执及幂等冲突仍然锁定，不允许另发新命令', async () => {
  login([], true)
  transport
    .mockResolvedValueOnce(respond(admin))
    .mockRejectedValueOnce(new TypeError('响应中断'))
    .mockResolvedValueOnce(
      Response.json({ error_code: 'CONTENT_REVIEW_REQUIRED' }, { status: 422 }),
    )
    .mockResolvedValueOnce(
      Response.json(
        {
          code: 409,
          message: '核实冲突',
          error_code: 'IDEMPOTENCY_CONFLICT',
          request_id: 'conflict',
        },
        { status: 409 },
      ),
    )
  const view = await open()
  await view.get('#slogan').setValue('保留原请求')
  await view.get('#save').trigger('click')
  await flushPromises()
  for (let retry = 0; retry < 2; retry++) {
    await view.get('#verify').trigger('click')
    await flushPromises()
    expect(view.get('#slogan').attributes('disabled')).toBeDefined()
    expect(view.find('#verify').exists()).toBe(true)
  }
  const keys = transport.mock.calls
    .slice(1)
    .map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
  expect(keys).toHaveLength(3)
  expect(new Set(keys).size).toBe(1)
})

it('查历史时另一位管理员已发布，提醒重读并保留待比对草稿，不能按旧线上版操作', async () => {
  login([], true)
  const newer = { ...defaults, slogan: '新版介绍' }
  transport
    .mockResolvedValueOnce(respond(admin))
    .mockResolvedValueOnce(
      respond({
        items: [
          {
            revision: 8,
            config: newer,
            operator: '站点管理员',
            reason: '更新文案',
            asset_valid: true,
            restorable: false,
            published_at: '2026-12-23T10:10:00+08:00',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      respond({
        ...admin,
        revision: 8,
        published: newer,
        draft: newer,
        draft_version: 10,
        base_revision: 8,
      }),
    )
    .mockResolvedValueOnce(respond({ items: [] }))
  const view = await open()
  await view.get('#slogan').setValue('未保存介绍')
  await view.get('[data-tab="history"]').trigger('click')
  await flushPromises()
  expect(view.find('#refresh').exists()).toBe(true)
  expect(view.get('[data-check="0"]').attributes('disabled')).toBeDefined()
  await view.get('#refresh').trigger('click')
  await flushPromises()
  await view.get('[data-tab="brand"]').trigger('click')
  expect(view.get('#slogan').element).toHaveProperty('value', '未保存介绍')
  expect(view.text()).toContain('线上第 8 版')
  expect(view.get('#save').attributes('disabled')).toBeDefined()
  expect(view.find('#rebase').exists()).toBe(true)
})

it('线上主图超时后允许重试，保留草稿且不会将后台凭据发送至公开接口', async () => {
  login([], true)
  const cfg = { ...defaults, hero: { image_asset_id: 'image-123' } }
  const deadline = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
  try {
    transport
      .mockResolvedValueOnce(respond({ ...admin, draft: cfg, published: cfg }))
      .mockImplementationOnce(
        (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('主图读取超时')), {
              once: true,
            })
          }),
      )
      .mockResolvedValueOnce(new Response('不可读', { status: 404 }))
    const view = await open()
    await view.get('#slogan').setValue('保留原编辑')
    expect(view.text()).toContain('正在核对主图')
    expect(view.get('#save').attributes('disabled')).toBeDefined()
    deadline.abort()
    await flushPromises()
    expect(view.text()).toContain('主图读取失败')
    expect(view.get('#slogan').element).toHaveProperty('value', '保留原编辑')
    timeout.mockRestore()
    await view.get('.msg .link').trigger('click')
    await flushPromises()
    const calls = transport.mock.calls.filter(
      ([url]) => url === '/api/v1/share-config/images/image-123?revision=7',
    )
    expect(calls).toHaveLength(2)
    for (const [, init] of calls) {
      expect(new Headers(init?.headers).has('Authorization')).toBe(false)
      expect(init?.credentials).toBe('omit')
    }
  } finally {
    timeout.mockRestore()
  }
})
