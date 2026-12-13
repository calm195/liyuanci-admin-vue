import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { router } from '@/router'
import { useAdminStore } from '@/stores/admin'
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
    .mockResolvedValueOnce(response({ hidden: false, visibility_revision: 8 }))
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
