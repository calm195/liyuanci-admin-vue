import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import FeedbackView from './FeedbackView.vue'
import { useAdminStore } from '@/stores/admin'
import type { Role } from '@/types/admin'

const pending = {
  id: 'feedback-demo',
  status: 'pending',
  version: 1,
  summary: '合成建议摘要',
  body: '合成建议正文',
  created_at: '2026-12-08T01:00:00Z',
  resolved_at: null,
  resolved_by: null,
  reply: null,
}
const resolved = {
  ...pending,
  status: 'resolved',
  version: 2,
  resolved_at: '2026-12-08T02:00:00Z',
  resolved_by: '合成运营',
  reply: '谢谢建议，我们会继续改进。',
}
const envelope = (data: unknown) =>
  Response.json({ code: 0, message: '成功', request_id: 'synthetic', data })

async function setup(request: typeof fetch, roles: Role[] = ['review_operator']) {
  vi.stubGlobal('fetch', request)
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'operator-token',
    account: { id: 'operator', login_name: '合成运营', version: 1, active: true, roles },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/feedback', component: FeedbackView }],
  })
  await router.push('/feedback')
  const wrapper = mount(RouterView, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

afterEach(() => vi.unstubAllGlobals())

it('反馈未知结果复用原键，办结移出待处理并提供只读详情', async () => {
  let writes = 0
  const transport = vi.fn<typeof fetch>().mockImplementation((url, init) => {
    const path = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url
    if (init?.method === 'POST') {
      writes++
      return Promise.resolve(
        writes === 1 ? new Response(null, { status: 503 }) : envelope(resolved),
      )
    }
    if (path.includes('?')) {
      const visible = path.includes('status=resolved') === (writes === 2)
      const item = writes === 2 ? resolved : pending
      return Promise.resolve(
        envelope({ items: visible ? [item] : [], limit: 20, page: 1, total: visible ? 1 : 0 }),
      )
    }
    return Promise.resolve(envelope(writes === 2 ? resolved : pending))
  })
  const wrapper = await setup(transport)
  expect(wrapper.text()).toContain('合成建议摘要')
  await wrapper.get('tbody button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('合成建议正文')
  await wrapper.get('textarea').setValue(resolved.reply)
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('使用原请求重试')
  expect(wrapper.get('textarea').attributes('disabled')).toBeDefined()
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  const commands = transport.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(commands).toHaveLength(2)
  expect(commands[0]?.[0]).toBe('/api/v1/admin/feedback/feedback-demo/resolve')
  expect(commands[0]?.[1]?.body).toBe(
    JSON.stringify({ reply: resolved.reply, expected_version: 1 }),
  )
  const key = new Headers(commands[0]?.[1]?.headers).get('Idempotency-Key')
  expect(key).toBeTruthy()
  expect(new Headers(commands[1]?.[1]?.headers).get('Idempotency-Key')).toBe(key)
  expect(commands[1]?.[1]?.body).toBe(commands[0]?.[1]?.body)
  expect(wrapper.text()).toContain('暂无待处理反馈')
  expect(wrapper.text()).toContain(resolved.reply)
  expect(wrapper.find('textarea').exists()).toBe(false)
  await wrapper.get('[data-overlay-close]').trigger('click')
  await flushPromises()
  await wrapper.get('.feedback-tabs button:last-child').trigger('click')
  await flushPromises()
  await wrapper.get('tbody button').trigger('click')
  await flushPromises()
  expect(wrapper.text()).toContain('处理人：合成运营')
  expect(wrapper.find('textarea').exists()).toBe(false)
  wrapper.unmount()
})

it('仅有危机角色时不请求反馈队列', async () => {
  const transport = vi.fn<typeof fetch>()
  const wrapper = await setup(transport, ['crisis_operator'])
  expect(transport).not.toHaveBeenCalled()
  expect(wrapper.find('table').exists()).toBe(false)
  wrapper.unmount()
})
