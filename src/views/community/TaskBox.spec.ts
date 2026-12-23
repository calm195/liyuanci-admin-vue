import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { router, menu, canAccessMenu } from '@/router'
import { useAdminStore } from '@/stores/admin'
import type { CommunityPermission, Role } from '@/types/admin'
import { createTaskBoxClient } from '@/services/task-box'

const transport = vi.fn<typeof fetch>()
let pinia: ReturnType<typeof createPinia>
let view: VueWrapper | undefined
const activity = '/task-box/events'
const history = '/task-box/history'
const wishes = '/task-box/wishes'
const review = '/task-box/reviews'
const event = {
  id: 'winter',
  name: '冬日任务盒',
  category: '冬日企划',
  tag: '#冬日',
  description: '冬日愿望',
  kinds: ['运动', '记录'],
  version: 4,
  phase: 'collecting',
  enabled: true,
  starts_at: '2026-12-15T00:00:00Z',
  opens_at: '2026-12-25T12:00:00Z',
  server_time: '2026-12-18T00:00:00Z',
}
const opened = { ...event, phase: 'closed', enabled: false, server_time: '2028-02-01T00:00:00Z' }
const task = { status: 'approved', id: 'q1', body: '独立任务', version: 2, kind: '运动' }
const storedFeedback = { id: 'f', status: 'approved', version: 2, body: '反馈文字', image_ids: [] }
const wish = {
  id: 'weekend',
  event_id: event.id,
  title: '周末计划',
  owner_id: 'user',
  owner_label: '愿主小林',
  body: '周末做点什么？',
  comments: [{ id: 'note', body: '普通讨论内容' }],
  tasks: [
    task,
    {
      ...task,
      id: 'q2',
      feedback: storedFeedback,
      replies: [{ id: 'r', status: 'approved', body: '任务回复内容' }],
    },
  ],
}
const pending = {
  ...task,
  event_name: event.name,
  type: 'task',
  status: 'pending',
  created_at: event.server_time,
  opens_at: event.opens_at,
  wish_id: wish.id,
  title: wish.title,
  label: '小周',
  image_ids: [],
}
const feedback = {
  ...pending,
  id: 'f',
  type: 'feedback',
  body: '反馈待审原文',
  task_id: task.id,
  task_version: task.version,
  task_body: task.body,
}
function page(items: unknown[]) {
  return { items, page: 1, page_size: 10, total: items.length }
}
function response(data: unknown) {
  return Response.json(
    { code: 0, message: '成功', request_id: 'sample', data },
    { headers: { 'X-Task-Box-Read-Version': '2' } },
  )
}
function serveRequests(handler: (path: string, init?: RequestInit) => Response) {
  transport.mockImplementation((request, init) => {
    if (typeof request !== 'string') throw new Error('测试请求地址格式错误')
    return Promise.resolve(handler(request, init))
  })
}
function login(roles: Role[], permissions: CommunityPermission[] = []) {
  useAdminStore().session = {
    token: 'test',
    account: {
      id: 'tester',
      login_name: '测试运营',
      version: 1,
      active: true,
      roles,
      community_permissions: permissions,
    },
  }
}
async function open(path: string) {
  await router.push(path)
  const wrapper = mount(RouterView, { global: { plugins: [pinia, router] } })
  view = wrapper
  await flushPromises()
  return wrapper
}
async function click(label: string, index = 0) {
  const button = view?.findAll('button').filter((item) => item.text() === label)[index]
  if (!button) throw Error('缺少按钮 ' + label)
  await button.trigger('click')
  await flushPromises()
}
async function toggle() {
  if (!view) throw Error('缺少活动页面')
  await view.get('button[role="switch"]').trigger('click')
  await flushPromises()
}
function withPeriods(periods: unknown[], history: () => Promise<Response>) {
  transport.mockImplementation((input) =>
    typeof input === 'string' && input.startsWith('/api/v1/admin/task-box-events?')
      ? Promise.resolve(response(page(periods)))
      : history(),
  )
}
function body(init?: RequestInit): unknown {
  if (typeof init?.body !== 'string') throw Error('缺少请求体')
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
  view?.unmount()
  view = undefined
  vi.unstubAllGlobals()
})
it('配置、查阅、审核和征集账号各自守住菜单及直达路由', async () => {
  const visible = () =>
    menu
      .filter(canAccessMenu)
      .map((entry) => entry.path)
      .filter((path) => path.includes('task-box'))
  login([], ['task_box_configuration'])
  expect(visible()).toEqual([activity])
  expect(useAdminStore().canProcessEventSubmissions()).toBe(false)
  await router.push('/operations/task-box-history?event=winter')
  expect(router.currentRoute.value.path).toBe('/403')
  login([], ['task_box_history'])
  expect(visible()).toEqual([history, wishes])
  expect(useAdminStore().canProcessEventSubmissions()).toBe(false)
  await router.push('/task-box-reviews?type=report')
  expect(router.currentRoute.value.path).toBe('/403')
  login(['review_operator'])
  expect(visible()).toEqual([review])
  login([], ['task_box_history', 'task_box_configuration'])
  expect(visible()).toEqual([activity, history, wishes])
  expect(useAdminStore().canProcessEventSubmissions()).toBe(false)
  login([], ['activity_configuration'])
  expect(useAdminStore().canProcessEventSubmissions()).toBe(true)
  expect(visible()).toEqual([])
  await router.push(activity)
  expect(router.currentRoute.value.path).toBe('/403')
  expect(transport).not.toHaveBeenCalled()
})
it('旧任务盒地址保留查询参数和锚点，按用途转到独立导航', async () => {
  login(['super_admin'])
  for (const [oldPath, destination] of [
    ['/operations/task-box-events?q=冬日#list', activity + '?q=%E5%86%AC%E6%97%A5#list'],
    ['/operations/task-box-history', history],
    [
      '/operations/task-box-history?event=winter&extra=1#detail',
      wishes + '?event=winter&extra=1#detail',
    ],
    ['/task-box-reviews?type=report', review + '?type=report'],
  ] as const) {
    await router.push(oldPath)
    expect(router.currentRoute.value.fullPath).toBe(destination)
    expect(router.currentRoute.value.meta['group']).toBe('任务盒')
  }
})
it('开盒后筛选末页消失，沿用原条件重读第一页且不接受错误页码', async () => {
  const client = createTaskBoxClient('test', () => true, transport)
  const filters = { phase: 'collecting' as const, q: '冬日' }
  const signal = new AbortController().signal
  transport
    .mockResolvedValueOnce(response({ ...page([]), page: 2, total: 1 }))
    .mockResolvedValueOnce(response(page([event])))
    .mockResolvedValueOnce(response({ ...page([]), page: 3, total: 1 }))
  await expect(client.events(2, filters, signal)).resolves.toMatchObject({
    page: 1,
    total: 1,
    items: [{ id: 'winter' }],
  })
  const firstURL = transport.mock.calls[0]?.[0]
  if (typeof firstURL !== 'string') throw new Error('缺少活动页请求地址')
  expect(transport.mock.calls[1]?.[0]).toBe(firstURL.replace('page=2', 'page=1'))
  await expect(client.events(2, filters, signal)).rejects.toThrow()
  expect(transport).toHaveBeenCalledTimes(3)
})

it('收集期只可改名称、说明，按版本提交，关窗后重新读取，配置者没有历史权限', async () => {
  login([], ['task_box_configuration'])
  const updated = { ...event, name: '新名称', version: 5 }
  transport
    .mockResolvedValueOnce(response(page([event])))
    .mockResolvedValueOnce(response(updated))
    .mockResolvedValueOnce(response(page([updated])))
  const wrapper = await open(activity)
  expect(wrapper.find('a[href^="/task-box/history"]').exists()).toBe(false)
  expect(wrapper.find('a[href^="/task-box/wishes"]').exists()).toBe(false)
  expect(wrapper.findAll('th[scope="col"]').map((item) => item.text())).toEqual([
    '活动名称',
    '开始时间',
    '开盒时间',
    '类别',
    '标签',
    '阶段',
    '开关',
    '操作',
  ])
  expect(wrapper.text()).not.toMatch(/winter|北京时间/)
  await click('编辑')
  expect(wrapper.get('#box-editor fieldset:last-of-type').attributes('disabled')).toBeDefined()
  await wrapper.get('#box-editor input').setValue('新名称')
  await wrapper.get('#box-editor').trigger('submit')
  await flushPromises()
  expect(wrapper.find('#box-editor').exists()).toBe(false)
  expect(wrapper.text()).toContain('新名称')
  const call = transport.mock.calls[1]
  expect(call?.[0]).toBe('/api/v1/admin/task-box-events/winter')
  expect(body(call?.[1])).toEqual({
    name: '新名称',
    description: event.description,
    category: event.category,
    tag: event.tag,
    kinds: event.kinds,
    starts_at: event.starts_at,
    opens_at: event.opens_at,
    expected_version: 4,
  })
})
it('新建校验重复类别与标签，配置和开关分离', async () => {
  login([], ['task_box_configuration'])
  const created = { ...event, enabled: false, phase: 'draft', version: 1 }
  transport
    .mockResolvedValueOnce(response(page([])))
    .mockResolvedValueOnce(response(created))
    .mockResolvedValueOnce(response(page([created])))
  const wrapper = await open(activity)
  await click('新建任务盒')
  await click('添加类别')
  const fields = wrapper.findAll('#box-editor input')
  const values = [
    event.name,
    '2026-12-15T08:00',
    '2026-12-25T20:00',
    event.category,
    '冬 日',
    '运动',
    ' 运动 ',
  ]
  for (const [index, value] of values.entries()) await fields[index]?.setValue(value)
  await wrapper.get('#box-editor textarea').setValue(event.description)
  await wrapper.get('#box-editor').trigger('submit')
  expect(wrapper.text()).toContain('任务类别不能重复')
  await fields[6]?.setValue('记录')
  await wrapper.get('#box-editor').trigger('submit')
  expect(wrapper.text()).toContain('默认标签须由')
  expect(transport).toHaveBeenCalledTimes(1)
  await fields[4]?.setValue('#冬日')
  await wrapper.get('#box-editor').trigger('submit')
  await flushPromises()
  const request = transport.mock.calls[1]?.[1]
  expect(request?.method).toBe('POST')
  expect(body(request)).toMatchObject({
    kinds: event.kinds,
    starts_at: '2026-12-15T00:00:00.000Z',
    opens_at: '2026-12-25T12:00:00.000Z',
  })
  expect(body(request)).not.toHaveProperty('enabled')
  expect(wrapper.get('button[role="switch"]').attributes('title')).toBe('启用活动')
})
it('停收响应丢失只用原请求核实，保留原开盒时段', async () => {
  login([], ['task_box_configuration'])
  const paused = { ...event, phase: 'paused', enabled: false, version: 5 }
  transport
    .mockResolvedValueOnce(response(page([event])))
    .mockRejectedValueOnce(new TypeError('断线'))
    .mockResolvedValueOnce(response(paused))
    .mockResolvedValueOnce(response(page([paused])))
  const wrapper = await open(activity)
  const initialOpen = wrapper.get('[data-label="开盒时间"]').text()
  await toggle()
  expect(wrapper.get('button[role="switch"]').attributes('aria-checked')).toBe('true')
  expect(wrapper.get('button[role="switch"]').attributes('disabled')).toBeDefined()
  await toggle()
  expect(transport).toHaveBeenCalledTimes(2)
  await router.push('/password')
  expect(router.currentRoute.value.path).toBe(activity)
  await click('核实本次切换')
  expect(wrapper.text()).toContain('已停收')
  expect(wrapper.get('button[role="switch"]').attributes('title')).toBe('恢复收集')
  expect(wrapper.get('button[role="switch"]').attributes('aria-checked')).toBe('false')
  expect(wrapper.get('[data-label="开盒时间"]').text()).toBe(initialOpen)
  const first = transport.mock.calls[1]?.[1],
    second = transport.mock.calls[2]?.[1]
  expect(body(first)).toEqual({ enabled: false, expected_version: 4 })
  expect(body(second)).toEqual(body(first))
  const key = new Headers(first?.headers).get('Idempotency-Key')
  expect(key).toBeTruthy()
  expect(new Headers(second?.headers).get('Idempotency-Key')).toBe(key)
  for (const [, init] of transport.mock.calls)
    expect(new Headers(init?.headers).get('X-Task-Box-Version')).toBe('1')
})
it('行内切换冲突后重读，成功回读失败保留确认值并仅允许重读', async () => {
  login([], ['task_box_configuration'])
  const paused = { ...event, phase: 'paused', enabled: false, version: 5 }
  const resumed = { ...event, version: 6 }
  transport
    .mockResolvedValueOnce(response(page([event])))
    .mockResolvedValueOnce(
      Response.json(
        { code: 409, error_code: 'VERSION_CONFLICT', request_id: 'conflict', message: '版本冲突' },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(response(page([paused])))
    .mockResolvedValueOnce(response(resumed))
    .mockRejectedValueOnce(new TypeError('断线'))
    .mockResolvedValueOnce(response(page([resumed])))
  const wrapper = await open(activity)
  const state = () => wrapper.get('button[role="switch"]').attributes('aria-checked')
  await toggle()
  expect(state()).toBe('false')
  expect(transport.mock.calls[2]?.[1]?.method).toBeUndefined()
  await toggle()
  expect(body(transport.mock.calls[3]?.[1])).toEqual({ expected_version: 5, enabled: true })
  expect(state()).toBe('true')
  expect(wrapper.text()).toContain('开关已确认，列表暂时未更新')
  await toggle()
  expect(transport).toHaveBeenCalledTimes(5)
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(state()).toBe('true')
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(2)
})
it('核实启用回执时明确提示其他期次已启用，重读后两行开关与服务端一致', async () => {
  login([], ['task_box_configuration'])
  const next = { ...event, id: 'next', name: '下一期', enabled: false, phase: 'draft', version: 1 }
  transport
    .mockResolvedValueOnce(response(page([next])))
    .mockRejectedValueOnce(new TypeError('断线'))
    .mockResolvedValueOnce(
      Response.json(
        {
          code: 409,
          error_code: 'TASK_BOX_ALREADY_ENABLED',
          request_id: 'conflict',
          message: '活动启用冲突',
        },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(response(page([next, event])))
  const wrapper = await open(activity)
  await toggle()
  await click('核实本次切换')
  expect(wrapper.text()).toContain('已有一期任务盒启用，请先关闭该期活动。')
  expect(wrapper.text()).not.toContain('核实本次切换')
  expect(
    wrapper.findAll('button[role="switch"]').map((row) => row.attributes('aria-checked')),
  ).toEqual(['false', 'true'])
  const requests = transport.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(requests).toHaveLength(2)
  expect(new Headers(requests[0]?.[1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(requests[1]?.[1]?.headers).get('Idempotency-Key'),
  )
})
it('过期开盒仍未启用的草稿只允许先修改配置', async () => {
  login([], ['task_box_configuration'])
  transport.mockResolvedValueOnce(response(page([{ ...opened, phase: 'draft', version: 1 }])))
  const wrapper = await open(activity)
  expect(wrapper.text()).toContain('请先调整开盒时间')
  expect(wrapper.get('button[role="switch"]').attributes('disabled')).toBeDefined()
  expect(
    wrapper
      .findAll('button')
      .find((button) => button.text() === '编辑')
      ?.attributes('disabled'),
  ).toBeUndefined()
  await toggle()
  expect(transport).toHaveBeenCalledTimes(1)
})
it('收集期仅见公开心愿，跨开盒刷新同文两题仅一条完成，一年后仍可查阅', async () => {
  login([], ['task_box_history'])
  let current = event
  const listPath = '/api/v1/admin/task-box-events/winter/wishes'
  const detailPath = listPath + '/' + wish.id
  serveRequests((input, init) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname === '/api/v1/admin/task-box-events') return response(page([current]))
    expect(new Headers(init?.headers).get('X-Task-Box-Read-Version')).toBe('2')
    expect(new Headers(init?.headers).get('X-Task-Box-Version')).toBe('1')
    expect(init?.cache).toBe('no-store')
    const summary = {
      wish_id: wish.id,
      owner_label: wish.owner_label,
      title: wish.title,
      task_count: 2,
      ...(current === opened && { comment_count: 4 }),
    }
    const meta = { event_id: current.id, phase: current.phase, server_time: current.server_time }
    if (url.pathname === listPath) return response({ ...page([summary]), ...meta })
    if (url.pathname === detailPath)
      return response({
        ...summary,
        ...meta,
        body: wish.body,
        version: 1,
        opens_at: current.opens_at,
        ...(current === opened && { completed_count: 1 }),
      })
    if (url.pathname === detailPath + '/tasks')
      return response(
        page([
          { ...task, reply_count: 0 },
          { ...task, id: 'q2', feedback: storedFeedback, reply_count: 1 },
        ]),
      )
    if (url.pathname === detailPath + '/comments')
      return response(
        page([
          { id: 'c', kind: 'comment', body: '普通讨论内容' },
          { id: 'a', kind: 'author_supplement', body: '今天的补充' },
        ]),
      )
    if (
      url.pathname === detailPath + '/tasks/q2/replies' &&
      url.searchParams.get('expected_version') === '2'
    )
      return response(page([{ id: 'r', status: 'approved', body: '任务回复内容' }]))
    throw new Error('意外读取')
  })
  const wrapper = await open(wishes + '?event=winter')
  expect(wrapper.findAll('th[scope="col"]').map((h) => h.text())).toEqual([
    '标题',
    '任务数',
    '评论数',
    '作者',
    '操作',
  ])
  expect(wrapper.findAll('form select')).toHaveLength(1)
  expect(wrapper.get('td[data-label="评论数"]').text()).toBe('未开盒')
  expect(wrapper.get('td[data-label="任务数"]').text()).toBe('2')
  expect(wrapper.text()).not.toContain(wish.body)
  await click('查看')
  expect(wrapper.text()).toContain(wish.body)
  expect(wrapper.text()).not.toContain('普通讨论内容')
  expect(wrapper.text()).not.toContain(task.body)
  expect(wrapper.text()).not.toContain('反馈文字')
  expect(transport.mock.calls).toHaveLength(3)
  current = opened
  globalThis.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(wrapper.get('td[data-label="评论数"]').text()).toBe('4')
  expect(wrapper.text()).toContain('1 / 2')
  expect(wrapper.text()).toContain('普通讨论内容')
  expect(wrapper.text()).toContain('作者补充')
  expect(wrapper.text()).not.toContain('任务回复内容')
  await click('查看回复（1）')
  expect(wrapper.text()).toContain('任务回复内容')
  expect(wrapper.text().split(task.body)).toHaveLength(3)
  expect(wrapper.text()).toContain('反馈文字')
  login([], ['task_box_configuration'])
  await flushPromises()
  expect(wrapper.text()).not.toContain('反馈文字')
})
it('历史切换期次后迟到的旧响应和错期活动回执不能覆盖当前期次', async () => {
  login([], ['task_box_history'])
  let finish: ((r: Response) => void) | undefined
  const summer = { ...opened, id: 'summer', tag: '#夏日', starts_at: '2025-07-01T00:00:00Z' }
  let reads = 0
  withPeriods([event, summer], () => {
    if (++reads > 1)
      return Promise.resolve(
        response({
          ...page([]),
          event_id: summer.id,
          phase: summer.phase,
          server_time: summer.server_time,
        }),
      )
    return new Promise((resolve) => {
      finish = resolve
    })
  })
  const wrapper = await open(wishes + '?event=winter')
  const options = wrapper.findAll('select option').filter((item) => item.attributes('value'))
  expect(options.map((item) => item.text())).toHaveLength(2)
  expect(options[0]?.text()).toContain(event.tag)
  expect(options[1]?.text()).toContain(summer.tag)
  await wrapper.get('select').setValue('summer')
  await flushPromises()
  finish?.(response({ ...page([wish]), event: opened }))
  await flushPromises()
  expect(router.currentRoute.value.query['event']).toBe('summer')
  const old = transport.mock.calls.find(
    ([path]) => typeof path === 'string' && path.includes('/winter/wishes'),
  )
  expect(old?.[1]?.signal?.aborted).toBe(true)
  expect(wrapper.text()).toContain('没有符合条件的公开心愿')
  expect(wrapper.text()).not.toContain(wish.title)
  const client = createTaskBoxClient('sample', () => true, transport)
  transport.mockResolvedValueOnce(response({ ...page([wish]), event: opened }))
  await expect(
    client.history('summer', 1, { q: '', completion: '' }, new AbortController().signal),
  ).rejects.toThrow()
})
it('受理待审反馈，图片不完整则禁用通过，撤权立即清空', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response(page([{ ...feedback, image_ids: ['one', 'two', 'three'] }])))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
  const wrapper = await open(review + '?type=feedback')
  expect(wrapper.text()).not.toContain(feedback.body)
  await click('处理案件')
  expect(wrapper.text()).toContain(feedback.body)
  expect(wrapper.text()).toContain('图片读取失败')
  expect(wrapper.get('.business-primary').attributes('disabled')).toBeDefined()
  const image = transport.mock.calls[1]
  expect(image?.[0]).toBe(
    '/api/v1/task-box-feedback-images/one?feedback_id=f&expected_version=2&variant=thumbnail',
  )
  expect(new Headers(image?.[1]?.headers).get('X-Task-Box-Version')).toBe('1')
  login([], ['task_box_history'])
  await flushPromises()
  expect(wrapper.text()).not.toContain(feedback.body)
})
it('驳回需原因，提交冲突时清空旧图文并按原分类重新读取', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response(page([feedback])))
    .mockResolvedValueOnce(
      Response.json(
        { code: 409, error_code: 'VERSION_CONFLICT', request_id: 'conflict', message: '版本冲突' },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(response(page([])))
  const wrapper = await open(review + '?type=feedback')
  await click('处理案件')
  await click('驳回')
  expect(wrapper.text()).toContain('愿主会看到')
  await wrapper.get('#box-decision textarea').setValue('   ')
  await wrapper.get('#box-decision').trigger('submit')
  expect(transport).toHaveBeenCalledTimes(1)
  await wrapper.get('#box-decision textarea').setValue('重新补充')
  await wrapper.get('#box-decision').trigger('submit')
  await flushPromises()
  expect(body(transport.mock.calls[1]?.[1])).toEqual({
    decision: 'reject',
    expected_version: 2,
    reason: '重新补充',
  })
  expect(transport).toHaveBeenCalledTimes(3)
  expect(wrapper.text()).not.toContain(feedback.body)
  expect(wrapper.text()).toContain('没有符合条件的案件')
})
it('审核结果未知时仅可复核同一决定，不能撤换成新决定', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response(page([pending])))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(response({ id: task.id, type: 'task', version: 3, status: 'approved' }))
    .mockResolvedValueOnce(response(page([])))
  const wrapper = await open(review + '?type=task')
  await click('处理案件')
  await click('通过')
  await wrapper.get('#box-decision').trigger('submit')
  await flushPromises()
  await click('核实本次审核决定')
  const first = transport.mock.calls[1]?.[1],
    second = transport.mock.calls[2]?.[1]
  expect(body(first)).toEqual({ decision: 'approve', reason: '', expected_version: 2 })
  expect(body(second)).toEqual(body(first))
  expect(new Headers(first?.headers).get('Idempotency-Key')).toEqual(
    new Headers(second?.headers).get('Idempotency-Key'),
  )
  expect(wrapper.text()).not.toContain(task.body)
})
it('举报只可下架目标或驳回举报，决定关联举报版本', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(
      response(
        page([
          {
            ...feedback,
            type: 'report',
            target_type: 'task',
            target_body: task.body,
            body: '举报说明',
          },
        ]),
      ),
    )
    .mockResolvedValueOnce(response({ id: 'f', version: 3, type: 'report', status: 'removed' }))
    .mockResolvedValueOnce(response(page([])))
  const wrapper = await open(review + '?type=report')
  await click('处理案件')
  expect(wrapper.text()).toContain('被举报的任务')
  expect(wrapper.text()).not.toContain('确认通过')
  await click('下架目标')
  await wrapper.get('#box-decision textarea').setValue('已核实')
  await wrapper.get('#box-decision').trigger('submit')
  await flushPromises()
  expect(body(transport.mock.calls[1]?.[1])).toEqual({
    decision: 'remove',
    reason: '已核实',
    expected_version: 2,
  })
  expect(wrapper.text()).not.toContain('举报说明')
})

it('拒绝错版、错期、异常阶段和图文不完整的反馈回执', async () => {
  const client = createTaskBoxClient('test', () => true, transport)
  const signal = new AbortController().signal
  transport.mockResolvedValueOnce(response(page([{ ...event, phase: 'open' }])))
  await expect(client.events(1, { q: '', phase: '' }, signal)).rejects.toThrow()
  transport.mockResolvedValueOnce(
    response({ ...page([{ ...wish, event_id: 'wrong' }]), event: opened }),
  )
  await expect(client.history('winter', 1, { q: '', completion: '' }, signal)).rejects.toThrow()
  for (const broken of [
    { body: '  ' },
    { image_ids: ['a', 'a'] },
    { image_ids: ['a', 'b', 'c', 'd'] },
    { task_version: 0 },
    { image_ids: null },
  ]) {
    transport.mockResolvedValueOnce(response(page([{ ...feedback, ...broken }])))
    await expect(
      client.reviewsPage(1, { type: 'feedback', status: 'pending' }, signal),
    ).rejects.toThrow()
  }
  transport.mockResolvedValueOnce(
    response({ id: 'f', version: 2, status: 'approved', type: 'feedback' }),
  )
  await expect(
    client.decide({ id: 'f', version: 2, type: 'feedback' }, 'approve', '', 'stable', signal),
  ).rejects.toThrow()
})

it('历史要求期次一致、逐项审核通过、根楼唯一，旧版不完整数据不计入完成', async () => {
  const client = createTaskBoxClient('sample', () => true, transport)
  const checkedFeedback = { ...feedback, status: 'approved' }
  for (const item of [
    { ...wish, event_id: undefined },
    { ...wish, wish_id: 'other' },
    { ...wish, phase: 'collecting' },
    { ...wish, tasks: [task, task] },
    { ...wish, tasks: [{ ...task, status: undefined }] },
    { ...wish, tasks: [{ ...task, feedback: { ...checkedFeedback, status: undefined } }] },
    { ...wish, tasks: [{ ...task, feedback: { ...checkedFeedback, status: 'pending' } }] },
    { ...wish, tasks: [{ ...task, replies: [{ id: 'r', status: 'rejected', body: '不可公开' }] }] },
  ]) {
    transport.mockResolvedValueOnce(response({ ...page([item]), event: opened }))
    await expect(
      client.history(event.id, 1, { q: '', completion: '' }, new AbortController().signal),
    ).rejects.toThrow()
  }
})
it('授权历史展示开关方向和当时配置，不用本期最新名称覆盖旧记录', async () => {
  login([], ['task_box_history'])
  const logs = [
    {
      ...event,
      action: 'toggle',
      version: 5,
      enabled: false,
      name: '此前名称',
      created_at: '2026-12-26T00:00:00Z',
    },
    { ...event, action: 'toggle', version: 3, enabled: false, created_at: event.server_time },
    {
      ...event,
      action: 'toggle',
      version: 2,
      enabled: true,
      name: '开启时名称',
      created_at: event.starts_at,
    },
    { ...event, action: 'toggle', version: 4, enabled: true, created_at: '2026-12-19T00:00:00Z' },
    { action: 'create', version: 1, created_at: '2026-12-12T00:00:00Z' },
  ]
  withPeriods([opened], () => Promise.resolve(response({ ...page([wish]), event: opened, logs })))
  const wrapper = await open('/operations/task-box-history')
  expect(router.currentRoute.value.path).toBe(history)
  expect(wrapper.findAll('.box-log h2').map((item) => item.text())).toEqual([
    '关闭入口',
    '恢复收集',
    '提前停收',
    '启用活动',
    '新建活动',
  ])
  expect(wrapper.findAll('.box-log details')).toHaveLength(4)
  expect(wrapper.text()).not.toContain(wish.title)
  expect(wrapper.text()).not.toMatch(/winter|北京时间/)
  expect(wrapper.text()).toContain('此前名称')
  expect(wrapper.text()).toContain('开启时名称')
})
it('配置成功回执字段必须与送出的配置一致，错标签、错类别顺序或错时段不能关窗', async () => {
  login([], ['task_box_configuration'])
  transport
    .mockResolvedValueOnce(response(page([event])))
    .mockResolvedValueOnce(response({ ...event, version: 5, name: '修改', tag: '#错标签' }))
    .mockResolvedValueOnce(
      response({ ...event, version: 5, name: '修改', kinds: ['记录', '运动'] }),
    )
    .mockResolvedValueOnce(
      response({ ...event, version: 5, name: '修改', opens_at: '2027-01-01T00:00:00Z' }),
    )
    .mockResolvedValueOnce(response({ ...event, version: 5, name: '修改' }))
    .mockResolvedValueOnce(response(page([{ ...event, version: 5, name: '修改' }])))
  const wrapper = await open(activity)
  await click('编辑')
  await wrapper.get('#box-editor input').setValue('修改')
  await wrapper.get('#box-editor').trigger('submit')
  await flushPromises()
  for (let index = 0; index < 3; index++) {
    expect(wrapper.find('#box-editor').exists()).toBe(true)
    await click('核实上次操作')
  }
  expect(wrapper.find('#box-editor').exists()).toBe(false)
  const commands = transport.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(commands.length).toBe(4)
  expect(
    new Set(commands.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))).size,
  ).toBe(1)
})
it('同页切换审核入口取消旧队列和旧案，返回后仍按当前分类核对', async () => {
  login(['review_operator'])
  let resolveOld: ((value: Response) => void) | undefined
  transport
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    .mockResolvedValueOnce(response(page([feedback])))
    .mockResolvedValueOnce(response(page([pending])))
  const wrapper = await open(review + '?type=task')
  await router.push(review + '?type=feedback')
  await flushPromises()
  expect(transport.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  resolveOld?.(response(page([pending])))
  await flushPromises()
  await click('处理案件')
  expect(wrapper.text()).toContain(feedback.body)
  await router.push(review + '?type=task')
  await flushPromises()
  expect(wrapper.text()).not.toContain(feedback.body)
  expect(transport.mock.calls.at(-1)?.[0]).toContain('type=task')
})
it('拒绝的反馈不再请求失效图片，失权后不能保留原文', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response(page([])))
    .mockResolvedValueOnce(
      response(page([{ ...feedback, image_ids: ['one'], status: 'rejected' }])),
    )
  const wrapper = await open(review + '?type=feedback')
  await wrapper.get('select').setValue('rejected')
  await flushPromises()
  await click('查看案件')
  expect(wrapper.text()).toContain('原配图不可查看')
  expect(transport).toHaveBeenCalledTimes(2)
  useAdminStore().forbidden++
  await flushPromises()
  expect(wrapper.text()).not.toContain(feedback.body)
})
it('反馈所有图片完成解码前不能通过，坏图与重新取图均撤销上一批地址', async () => {
  login(['review_operator'])
  let index = 0
  const revoked = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL() {
        return 'blob:synthetic-' + ++index
      }
      static override revokeObjectURL(url: string) {
        revoked(url)
      }
    },
  )
  serveRequests((input) =>
    input.includes('/task-box-reviews?')
      ? response(page([{ ...feedback, image_ids: ['one', 'two'] }]))
      : new Response('synthetic', { headers: { 'Content-Type': 'image/png' } }),
  )
  const wrapper = await open(review + '?type=feedback')
  await click('处理案件')
  const approve = () =>
    wrapper
      .findAll('button')
      .find((btn) => btn.text() === '通过')
      ?.attributes('disabled')
  const images = () => wrapper.findAll('figure img')
  expect(images()).toHaveLength(2)
  expect(approve()).toBeDefined()
  await images()[0]?.trigger('load')
  await images()[1]?.trigger('error')
  expect(revoked).toHaveBeenCalledTimes(2)
  expect(approve()).toBeDefined()
  expect(images()).toHaveLength(0)
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await images()[0]?.trigger('load')
  expect(approve()).toBeDefined()
  await images()[1]?.trigger('load')
  expect(approve()).toBeUndefined()
  await click('查看原图')
  expect(revoked).toHaveBeenCalledTimes(4)
  expect(approve()).toBeDefined()
  login([], ['task_box_history'])
  await flushPromises()
  expect(revoked).toHaveBeenCalledTimes(6)
  expect(images()).toHaveLength(0)
})
it('旧入口在登录前保留审核对象与案件定位，历史账号不能看案件', async () => {
  await router.push('/moderation?source=task-box-comment&case=one')
  expect(router.currentRoute.value.path).toBe('/login')
  expect(router.currentRoute.value.query['review']).toBe(review + '?type=comment&case=one')
  login([], ['task_box_history'])
  await router.push('/moderation?source=task-box-comment&case=one')
  expect(router.currentRoute.value.path).toBe('/403')
  expect(transport).not.toHaveBeenCalled()
})
it('六个任务盒对象按入口分域，系统进度只展示元数据，切换后保留独立筛选', async () => {
  login(['review_operator'])
  const summary = {
    id: 'sensitive-id',
    version: 3,
    content_version: 5,
    task_box_event_id: event.id,
    event_name: event.name,
    kind: 'wish',
    created_at: event.server_time,
    status: 'human_required',
  }
  function serve(input: RequestInfo | URL) {
    if (typeof input !== 'string') throw Error('请求地址必须是字符串')
    const url = new URL(input, 'http://localhost')
    const progress = url.searchParams.get('status') === 'processing'
    const comment = url.searchParams.get('kind') === 'task_box_comment'
    if (url.pathname.endsWith('/sensitive-id'))
      return response({ ...summary, body: '调阅心愿内容' })
    if (progress)
      return response({
        ...page([{ ...summary, status: 'delayed', review_stage: 'delayed', body: '不可见内容' }]),
        next_cursor: null,
        delayed_total: 1,
      })
    return response({ ...page(comment ? [] : [summary]), next_cursor: null })
  }
  transport.mockImplementation((input) => Promise.resolve(serve(input)))
  const wrapper = await open('/moderation?source=task-box&case=sensitive-id')
  expect(router.currentRoute.value.path).toBe(review)
  expect(wrapper.findAll('nav[aria-label="审核对象"] a')).toHaveLength(6)
  expect(wrapper.text()).toContain('调阅心愿内容')
  await click('关闭案件')
  await wrapper.get('form[aria-label="审核案件筛选"] select').setValue('processing')
  await flushPromises()
  expect(wrapper.text()).toContain('处理延迟 1 条')
  expect(wrapper.text()).toContain(event.name)
  expect(wrapper.text()).not.toMatch(/不可见内容|调阅心愿内容|sensitive-id/)
  expect(wrapper.find('tbody button').exists()).toBe(false)
  await router.push('/moderation?source=task-box-comment')
  await flushPromises()
  expect(transport.mock.calls.at(-1)?.[0]).toContain('kind=task_box_comment')
  expect(wrapper.text()).not.toContain(event.name)
  await router.push(review + '?type=wish')
  await flushPromises()
  expect(transport.mock.calls.at(-1)?.[0]).toContain('status=processing')
  expect(
    transport.mock.calls.filter(
      ([url]) => typeof url === 'string' && url.endsWith('/sensitive-id'),
    ),
  ).toHaveLength(1)
})
it('无对象入口默认展示心愿，当前对象标记唯一', async () => {
  login(['review_operator'])
  transport.mockResolvedValueOnce(response({ ...page([]), next_cursor: null }))
  const wrapper = await open(review)
  expect(router.currentRoute.value.query['type']).toBe('wish')
  expect(transport.mock.calls[0]?.[0]).toContain('kind=task_box_wish')
  const current = wrapper.findAll('nav[aria-label="审核对象"] a[aria-current="page"]')
  expect(current).toHaveLength(1)
  expect(current[0]?.text()).toBe('心愿')
})
it('期次选择器在恢复网络时包含新期次，并保留原有选择', async () => {
  login([], ['task_box_history'])
  let periods = [event]
  transport.mockImplementation((input) =>
    Promise.resolve(
      response(
        typeof input === 'string' && input.startsWith('/api/v1/admin/task-box-events?')
          ? page(periods)
          : { ...page([]), event, logs: [] },
      ),
    ),
  )
  const wrapper = await open(history)
  periods = [{ ...event, id: 'latest', name: '最新一期' }, event]
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(wrapper.findAll('option').some((item) => item.text().includes('最新一期'))).toBe(true)
  expect(wrapper.get('select').element.value).toBe(event.id)
})
it('反馈授权图片已撤销则清空正文并回读队列，不能继续决定', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(response(page([{ ...feedback, image_ids: ['one'] }])))
    .mockResolvedValueOnce(new Response(null, { status: 410 }))
    .mockResolvedValueOnce(response(page([])))
  const wrapper = await open(review + '?type=feedback')
  await click('处理案件')
  expect(wrapper.text()).not.toContain(feedback.body)
  expect(wrapper.text()).toContain('没有符合条件的案件')
  expect(transport).toHaveBeenCalledTimes(3)
})
it('未开始模板先确认替换，改名换序后只改任务类别，保存并回读', async () => {
  login([], ['task_box_configuration'])
  const scheduled = { ...event, phase: 'scheduled', starts_at: '2026-12-24T00:00:00Z' }
  const saved = {
    ...scheduled,
    version: 5,
    kinds: ['自定义', '好好照顾自己', '去看点新的', '学点新东西'],
  }
  transport
    .mockResolvedValueOnce(response(page([scheduled])))
    .mockResolvedValueOnce(response(saved))
    .mockResolvedValueOnce(response(page([saved])))
  const wrapper = await open(activity)
  await click('编辑')
  const names = () => wrapper.findAll('.kind-chip').map((chip) => chip.text())
  await click('套用新年模板')
  await click('保留原类别')
  expect(names()).toEqual(event.kinds)
  await click('套用新年模板')
  await click('确认替换')
  expect(names()).toEqual([
    '好好照顾自己',
    '给你一点好运',
    '去看点新的',
    '学点新东西',
    '试一次没试过的',
  ])
  const setFirst = async (value: string) => wrapper.get('.kind-row input').setValue(value)
  await wrapper.get('button[aria-label="下移第 1 个类别"]').trigger('click')
  expect(wrapper.get('.kind-chip').attributes('style')).toContain('#bd8b2e')
  await wrapper.get('button[aria-label="删除第 5 个类别"]').trigger('click')
  for (const value of ['  ', ' 好好照顾自己 ', '数'.repeat(41)]) {
    await setFirst(value)
    await wrapper.get('#box-editor').trigger('submit')
    expect(wrapper.get('[role=alert]').text()).toMatch(/不能|最多/)
    expect(transport).toHaveBeenCalledTimes(1)
  }
  await setFirst(' 自定义 ')
  expect(wrapper.get('.kind-chip').attributes('style')).toContain('#678080')
  await wrapper.get('#box-editor').trigger('submit')
  await flushPromises()
  expect(body(transport.mock.calls[1]?.[1])).toEqual({
    name: event.name,
    description: event.description,
    category: event.category,
    tag: event.tag,
    starts_at: scheduled.starts_at,
    opens_at: event.opens_at,
    kinds: saved.kinds,
    expected_version: 4,
  })
  await click('编辑')
  expect(names()).toEqual(saved.kinds)
})

it('新关联读取不接受缺回显、重复回显、串期、非法计数和封存明细，不用明细长度替代统计', async () => {
  const client = createTaskBoxClient('auth', () => true, transport)
  const signal = new AbortController().signal
  const read = () => client.wishes(event.id, 1, { q: '', completion: '' }, signal)
  const base = { wish_id: wish.id, title: wish.title, owner_label: wish.owner_label }
  const data = {
    ...page([base]),
    event_id: event.id,
    phase: event.phase,
    server_time: event.server_time,
  }
  for (const value of ['', '1', '2, 2']) {
    transport.mockResolvedValueOnce(
      Response.json(
        { code: 0, message: '成功', request_id: 'r', data },
        { headers: { 'X-Task-Box-Read-Version': value } },
      ),
    )
    await expect(read()).rejects.toThrow()
  }
  for (const change of [
    { event_id: 'summer' },
    page([{ ...base, task_count: -1 }]),
    page([{ ...base, comment_count: 1 }]),
  ]) {
    transport.mockResolvedValueOnce(response({ ...data, ...change }))
    await expect(read()).rejects.toThrow()
  }
  transport.mockResolvedValueOnce(response(data))
  expect((await read()).items[0]?.tasks).toBeUndefined()
  transport.mockResolvedValueOnce(
    response({
      ...data,
      ...base,
      wish_id: 'other',
      version: 1,
      body: '错位',
      opens_at: event.opens_at,
    }),
  )
  await expect(client.wish(event.id, wish.id, signal)).rejects.toThrow()
})

it('撤回占位只可查有效回复，操作版本冲突重新加载，不恢复旧内容', async () => {
  login([], ['task_box_history'])
  const summary = {
    wish_id: wish.id,
    title: wish.title,
    owner_label: wish.owner_label,
    task_count: 1,
    comment_count: 3,
  }
  const meta = { event_id: event.id, phase: opened.phase, server_time: opened.server_time }
  const detail = {
    ...summary,
    ...meta,
    body: wish.body,
    version: 1,
    opens_at: event.opens_at,
    completed_count: 1,
  }
  const withdrawn = {
    id: 'q2',
    status: 'withdrawn',
    version: 8,
    reply_count: 1,
    body: '已撤回正文',
  }
  let removed = false
  serveRequests((input) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname.endsWith('task-box-events')) return response(page([opened]))
    if (url.pathname.endsWith('/wishes')) return response({ ...meta, ...page([summary]) })
    if (url.pathname.endsWith('/tasks'))
      return response(page([{ ...task, reply_count: 0 }, ...(removed ? [] : [withdrawn])]))
    if (url.pathname.endsWith('/comments')) return response(page([]))
    if (url.pathname.endsWith('/replies')) {
      expect(url.searchParams.get('expected_version')).toBe('8')
      removed = true
      return new Response(null, { status: 409 })
    }
    return response(removed ? { ...detail, comment_count: 2 } : detail)
  })
  const wrapper = await open(wishes + '?event=winter')
  await click('查看')
  expect(wrapper.text()).toContain('原任务已撤回')
  expect(wrapper.text()).not.toContain(withdrawn.body)
  await click('查看回复（1）')
  expect(wrapper.text()).not.toContain('原任务已撤回')
  expect(wrapper.text()).toContain('评论数 2')
})
it('任务回复下架不提示下架反馈，举报不含通过项，切换后保留状态', async () => {
  login(['review_operator'])
  serveRequests((input) => {
    const url = new URL(input, 'http://localhost')
    return response(
      page(
        url.searchParams.get('status') === 'approved'
          ? [{ ...feedback, type: 'reply', status: 'approved' }]
          : [],
      ),
    )
  })
  const wrapper = await open(review + '?type=reply')
  await wrapper.get('select').setValue('approved')
  await flushPromises()
  await click('查看案件')
  await click('下架')
  expect(wrapper.text()).toContain('只下架这条任务回复')
  expect(wrapper.text()).not.toContain('完成反馈也将停止展示')
  await click('返回核对')
  await click('关闭')
  await router.push(review + '?type=report')
  await flushPromises()
  expect(wrapper.get('select').text()).not.toContain('已通过')
  await router.push(review + '?type=reply')
  await flushPromises()
  expect(wrapper.get('select').element.value).toBe('approved')
})
it('新卡审核说明即刻公开范围，断网可关闭后从同一会话原键核实', async () => {
  login(['super_admin'])
  transport
    .mockResolvedValueOnce(response(page([{ ...pending, sealed_preview_version: 1 }])))
    .mockRejectedValueOnce(new TypeError('连接中断'))
  const wrapper = await open(review + '?type=task')
  await click('处理案件')
  await click('通过')
  expect(wrapper.get('#box-decision').text()).toContain('立即看到任务类别和公开称呼')
  await wrapper.get('#box-decision').trigger('submit')
  await flushPromises()
  await click('稍后核实')
  expect(wrapper.text()).not.toContain(pending.id)
  expect(wrapper.text()).toContain(wish.title)
  transport
    .mockResolvedValueOnce(response(page([event])))
    .mockResolvedValueOnce(
      response({ id: pending.id, type: 'task', version: 3, status: 'approved' }),
    )
    .mockResolvedValueOnce(response(page([])))
  await router.push(activity)
  await flushPromises()
  await router.push(review + '?type=task')
  await flushPromises()
  expect(wrapper.text()).toContain(wish.title)
  expect(wrapper.text()).not.toContain(pending.body)
  await click('核实本次审核决定')
  const posts = transport.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(posts).toHaveLength(2)
  expect(posts[1]?.[0]).toBe(posts[0]?.[0])
  expect(body(posts[1]?.[1])).toEqual(body(posts[0]?.[1]))
  expect(new Headers(posts[1]?.[1]?.headers).get('Idempotency-Key')).toBe(
    new Headers(posts[0]?.[1]?.headers).get('Idempotency-Key'),
  )
})

it('直达未加载的往期期次仍显示服务端期名，筛选按原期和公开称呼发起，缺回显不显示旧结果', async () => {
  login([], ['task_box_history'])
  const paths: URL[] = []
  serveRequests((input) => {
    const url = new URL(input, 'http://localhost')
    if (url.pathname.endsWith('/task-box-events')) return response(page([event]))
    paths.push(url)
    const data = {
      ...page([
        {
          wish_id: wish.id,
          title: wish.title,
          owner_label: wish.owner_label,
          task_count: 2,
          comment_count: 4,
        },
      ]),
      event_id: 'past',
      phase: opened.phase,
      server_time: opened.server_time,
      event_name: '往期挑战',
      opens_at: opened.opens_at,
    }
    return paths.length === 3
      ? Response.json({ code: 0, message: '成功', request_id: 'r', data })
      : response(data)
  })
  const wrapper = await open(wishes + '?event=past')
  expect(wrapper.get('select option').text()).toContain('往期挑战')
  expect(wrapper.text()).toContain(wish.title)
  await wrapper.get('input[type=search]').setValue('  小林  ')
  await wrapper.findAll('form select')[1]?.setValue('done')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(paths[1]?.pathname).toMatch(/\/past\/wishes$/u)
  expect(paths[1]?.searchParams.get('q')).toBe('小林')
  expect(paths[1]?.searchParams.get('completion')).toBe('done')
  await click('重置')
  expect(wrapper.text()).toContain('服务未确认新版任务盒读取能力')
  expect(wrapper.text()).not.toContain(wish.title)
  await click('重新读取')
  expect(paths[3]?.pathname).toMatch(/\/past\/wishes$/u)
  expect(paths[3]?.searchParams.has('completion')).toBe(false)
  expect(wrapper.text()).toContain(wish.title)
})

it('配置编辑时跨开期，冲突锁定原草稿，关闭重读后不能覆盖已开始期次', async () => {
  login([], ['task_box_configuration'])
  const scheduled = { ...event, phase: 'scheduled', starts_at: '2026-12-24T00:00:00Z' }
  transport
    .mockResolvedValueOnce(response(page([scheduled])))
    .mockResolvedValueOnce(
      Response.json(
        { code: 409, error_code: 'STATE_CONFLICT', request_id: 'r', message: '期次已开始' },
        { status: 409 },
      ),
    )
    .mockResolvedValueOnce(response(page([event])))
  const wrapper = await open(activity)
  await click('编辑')
  await click('套用新年模板')
  await click('确认替换')
  await wrapper.get('#box-editor').trigger('submit')
  await flushPromises()
  expect(wrapper.text()).toContain('关闭后将重新读取活动')
  await wrapper.get('#box-editor').trigger('submit')
  expect(transport).toHaveBeenCalledTimes(2)
  await click('取消')
  await click('编辑')
  expect(wrapper.findAll('.kind-chip').map((chip) => chip.text())).toEqual(event.kinds)
  expect(wrapper.text()).not.toContain('套用新年模板')
  expect(wrapper.text()).not.toContain('添加类别')
})

it('旧卡和不完整的新卡不能按完整新卡审核，读取版本不足时禁用调阅直至重读成功', async () => {
  login(['review_operator'])
  transport
    .mockResolvedValueOnce(
      Response.json({ code: 0, message: '成功', request_id: 'r', data: page([pending]) }),
    )
    .mockResolvedValueOnce(response(page([{ ...pending, sealed_preview_version: 1, label: '' }])))
    .mockResolvedValueOnce(response(page([pending])))
  const wrapper = await open(review + '?type=task')
  expect(wrapper.text()).toContain('服务未确认新版任务盒读取能力')
  await click('重新读取')
  expect(wrapper.text()).not.toContain('处理案件')
  await click('重新读取')
  await click('处理案件')
  expect(wrapper.text()).toContain('旧卡在开盒前仅计入任务数')
  expect(wrapper.text()).not.toContain('立即看到任务类别')
})
