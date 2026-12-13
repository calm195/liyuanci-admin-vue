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
  await button(view, '重试查询排行').trigger('click')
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
