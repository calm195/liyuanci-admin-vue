import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { router, canAccessMenu, menu } from '@/router'
import { useAdminStore } from '@/stores/admin'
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
