import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canAccessMenu, menu, router } from '@/router'
import { useAdminStore } from '@/stores/admin'
import type { Role } from '@/types/admin'

const pagePath = '/content-publishing-policy'
const apiPath = '/api/v1/admin/content-publishing-policy?version=2'
const initial = {
  version: 3,
  whisper_requires_verification: true,
  wish_requires_verification: true,
  comment_requires_verification: false,
}
const switchLabels = ['发布悄悄话', '发布心愿', '发布评论'] as const
const transport = vi.fn<typeof fetch>()
let wrapper: VueWrapper | undefined
let pinia: ReturnType<typeof createPinia>

function policyResponse(data: unknown) {
  return Response.json({ code: 0, data })
}

function setSession(role: Role, id = 'first') {
  useAdminStore().session = {
    token: `synthetic-${id}`,
    account: { id, login_name: '测试账号', active: true, version: 1, roles: [role] },
  }
}

async function openPage(role: Role = 'super_admin') {
  setSession(role)
  await router.push(pagePath)
  const mounted = mount(RouterView, {
    global: {
      plugins: [pinia, router],
      stubs: { NoticePortal: { template: '<div><slot /></div>' } },
    },
  })
  wrapper = mounted
  await flushPromises()
  return mounted
}

function findSwitch(view: VueWrapper, text: (typeof switchLabels)[number]) {
  return view.get(`button[role="switch"][aria-label="${text}需要学生认证"]`)
}

function findButton(view: VueWrapper, text: string) {
  const match = view.findAll('button').find((button) => button.text() === text)
  if (!match) throw new Error(`找不到按钮 ${text}`)
  return match
}

function writeRequests() {
  return transport.mock.calls.filter(([, request]) => request?.method === 'PUT')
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

describe('发布认证限制管理', () => {
  it('展示当前生效状态并且只在显式保存时提交完整版本化配置', async () => {
    transport
      .mockResolvedValueOnce(policyResponse(initial))
      .mockResolvedValueOnce(
        policyResponse({ ...initial, version: 4, whisper_requires_verification: false }),
      )
    const view = await openPage()
    const save = findButton(view, '保存设置')
    expect(switchLabels.map((label) => findSwitch(view, label).attributes('aria-checked'))).toEqual(
      ['true', 'true', 'false'],
    )
    expect(save.attributes('disabled')).toBeDefined()

    await findSwitch(view, '发布悄悄话').trigger('click')
    expect(findSwitch(view, '发布悄悄话').attributes('aria-checked')).toBe('false')
    expect(view.get('.policy-option').text()).toContain('当前生效：需要学生认证')
    expect(writeRequests()).toHaveLength(0)
    await view.get('form').trigger('submit')
    await flushPromises()

    const [path, request] = writeRequests()[0] ?? []
    expect(path).toBe(apiPath)
    expect(new Headers(request?.headers).get('Authorization')).toBe('Bearer synthetic-first')
    expect(new Headers(request?.headers).get('Idempotency-Key')).toBeTruthy()
    if (typeof request?.body !== 'string') throw new Error('没有收到配置请求正文')
    expect(JSON.parse(request.body)).toEqual({
      expected_version: 3,
      whisper_requires_verification: false,
      wish_requires_verification: true,
      comment_requires_verification: false,
    })
    expect(view.get('.policy-option').text()).toContain('当前生效：无需学生认证')
    expect(view.text()).toContain('已确认当前生效的发布认证限制')
  })

  it('遇到版本冲突先读取新的生效选项，再接受重新选择', async () => {
    const changed = { ...initial, version: 4, wish_requires_verification: false }
    transport
      .mockResolvedValueOnce(policyResponse(initial))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(policyResponse(changed))
      .mockResolvedValueOnce(
        policyResponse({ ...changed, version: 5, comment_requires_verification: true }),
      )
    const view = await openPage()
    await findSwitch(view, '发布评论').trigger('click')
    await view.get('form').trigger('submit')
    await flushPromises()

    expect(view.text()).toContain('请核对当前生效设置后重新选择')
    expect(findSwitch(view, '发布评论').attributes('disabled')).toBeDefined()
    await view.get('form').trigger('submit')
    expect(writeRequests()).toHaveLength(1)

    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    await flushPromises()
    expect(findSwitch(view, '发布心愿').attributes('aria-checked')).toBe('false')
    expect(findSwitch(view, '发布评论').attributes('aria-checked')).toBe('false')
    await findSwitch(view, '发布评论').trigger('click')
    await view.get('form').trigger('submit')
    await flushPromises()
    const first = writeRequests()[0]?.[1]
    const latest = writeRequests()[1]?.[1]
    expect(new Headers(latest?.headers).get('Idempotency-Key')).not.toBe(
      new Headers(first?.headers).get('Idempotency-Key'),
    )
    if (typeof latest?.body !== 'string') throw new Error('没有收到刷新后的配置请求正文')
    expect(JSON.parse(latest.body)).toEqual({
      expected_version: 4,
      whisper_requires_verification: true,
      wish_requires_verification: false,
      comment_requires_verification: true,
    })
  })

  it('读到当前状态后仍保留未知结果的原始请求，连续提交也只发起一次写入', async () => {
    const changed = { ...initial, version: 4, wish_requires_verification: false }
    transport
      .mockResolvedValueOnce(policyResponse(initial))
      .mockRejectedValueOnce(new Error('网络断开'))
      .mockResolvedValueOnce(policyResponse(changed))
      .mockResolvedValueOnce(policyResponse(changed))
    const view = await openPage()
    await findSwitch(view, '发布悄悄话').trigger('click')
    const form = view.get('form')
    const firstSubmit = form.trigger('submit')
    await form.trigger('submit')
    await firstSubmit
    await flushPromises()
    expect(view.text()).toContain('未收到「保存发布认证限制」的有效回复')
    expect(writeRequests()).toHaveLength(1)

    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(findSwitch(view, '发布悄悄话').attributes('disabled')).toBeDefined()
    expect(findSwitch(view, '发布悄悄话').attributes('aria-checked')).toBe('false')
    expect(findSwitch(view, '发布心愿').attributes('aria-checked')).toBe('true')
    expect(findButton(view, '核实本次保存').attributes('disabled')).toBeUndefined()
    await form.trigger('submit')
    await flushPromises()

    const first = writeRequests()[0]?.[1]
    const replay = writeRequests()[1]?.[1]
    expect(replay?.body).toBe(first?.body)
    expect(new Headers(replay?.headers).get('Idempotency-Key')).toBe(
      new Headers(first?.headers).get('Idempotency-Key'),
    )
    expect(findSwitch(view, '发布悄悄话').attributes('aria-checked')).toBe('true')
    expect(findSwitch(view, '发布心愿').attributes('aria-checked')).toBe('false')
  })

  it('运营岗位无后台入口，直接访问也会被拒绝', async () => {
    await openPage('review_operator')
    const entry = menu.find((item) => item.path === pagePath)
    expect(entry && canAccessMenu(entry)).toBe(false)
    expect(router.currentRoute.value.path).toBe('/403')
    expect(transport).not.toHaveBeenCalled()
  })

  it('换号后忽略旧会话的保存响应', async () => {
    let complete: ((response: Response) => void) | undefined
    const delayed = new Promise<Response>((resolve) => {
      complete = resolve
    })
    transport.mockResolvedValueOnce(policyResponse(initial)).mockReturnValueOnce(delayed)
    const view = await openPage()
    await findSwitch(view, '发布悄悄话').trigger('click')
    await view.get('form').trigger('submit')
    expect(writeRequests()).toHaveLength(1)
    setSession('super_admin', 'second')
    complete?.(policyResponse({ ...initial, version: 4 }))
    await flushPromises()
    expect(view.find('[role="switch"]').exists()).toBe(false)
    expect(view.text()).not.toContain('已确认当前生效的发布认证限制')
  })

  it('后端未返回完整配置时不可编辑或保存，可重新读取', async () => {
    transport
      .mockResolvedValueOnce(policyResponse({ version: 3, whisper_requires_verification: false }))
      .mockResolvedValueOnce(policyResponse(initial))
    const view = await openPage()
    expect(view.find('form').exists()).toBe(false)
    expect(view.text()).toContain('操作未完成')
    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    await flushPromises()
    expect(view.findAll('[role="switch"]')).toHaveLength(3)
    expect(writeRequests()).toHaveLength(0)
  })
})
