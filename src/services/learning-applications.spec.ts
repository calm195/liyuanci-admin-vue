import { expect, it, vi } from 'vitest'
import { createLearningApplicationsClient, displayTeaching } from './learning-applications'

const id = '50000000-0000-4000-8000-000000000001'
const college = '50000000-0000-4000-8000-000000000002'
const teacher = '50000000-0000-4000-8000-000000000003'
const course = '50000000-0000-4000-8000-000000000004'
const offering = '50000000-0000-4000-8000-000000000005'
const signal = () => new AbortController().signal
const base = {
  id,
  type: 'offering',
  status: 'pending',
  version: 2,
  submitted_at: '2026-12-01T08:00:00Z',
  facts: {
    teacher_id: teacher,
    course_id: course,
    teacher_name: '林澄',
    course_name: '数据结构',
    course_type: 'professional_required',
    college_name: '信息工程学院',
    lab_weeks: 4,
  },
  review_token: '旧快照',
  allowed_actions: ['reject'],
  candidates: [],
  offering: { id: offering },
  combination_status: 'enabled',
  comparisons: [{ field: 'lab_weeks', submitted: 4, current: 0, state: 'conflict' }],
  blocking_reasons: ['实验周数已有不同登记'],
}
function response(value: unknown) {
  return new Response(JSON.stringify({ code: 0, data: value }), {
    headers: { 'X-Learning-Version': '2.2' },
  })
}
it('队列在服务端按状态、类型、姓名及页码查询，管理投影不回填学生选票', async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      response({ items: [{ ...base, vote_choice: 'strict' }], page: 2, page_size: 10, total: 12 }),
    )
  const client = createLearningApplicationsClient('session-example', () => true, transport)
  const list = await client.list(
    { status: 'all', type: 'offering', q: '数据', page: 2, limit: 10 },
    signal(),
  )
  expect(transport.mock.calls[0]?.[0]).toBe(
    '/api/v1/admin/learning/applications?status=all&type=offering&q=%E6%95%B0%E6%8D%AE&page=2&limit=10',
  )
  expect(list.items[0]?.facts.title).toBe('林澄 · 数据结构')
  expect(list.items[0]).not.toHaveProperty('vote_choice')
})
it('显示服务端的逐项比较、0 与未知，忽略额外私有字段', async () => {
  const client = createLearningApplicationsClient(
    'session-example',
    () => true,
    vi.fn<typeof fetch>().mockResolvedValue(response(base)),
  )
  const app = await client.detail(id, signal())
  const row = app.comparisons[0]
  if (!row) throw Error('缺少比较行')
  expect(displayTeaching(row.field, row.current)).toBe('无实验（0 周）')
  expect(displayTeaching('lab_weeks', null)).toBe('待补充')
  expect(app.actions).toEqual(['reject'])
  expect(app.blockers).toEqual(['实验周数已有不同登记'])
})
it('同名候选保留不可采用状态，决定校验申请 ID、终态及回执', async () => {
  const pending = {
    ...base,
    type: 'teacher',
    facts: { name: '林澄', college_id: college, college_name: '信息工程学院' },
    offering: null,
    comparisons: [],
    candidates: [
      { id: teacher, name: '林澄', college_name: '另一学院', enabled: true, can_adopt: false },
    ],
    allowed_actions: ['create', 'reject'],
  }
  const approved = {
    ...pending,
    status: 'approved',
    version: 3,
    result: { outcome: 'created', target_id: teacher, available: true, filled_fields: [] },
    allowed_actions: [],
  }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(pending))
    .mockResolvedValueOnce(response(approved))
    .mockResolvedValueOnce(response({ ...approved, id: college }))
    .mockResolvedValueOnce(response(pending))
  const client = createLearningApplicationsClient('session-example', () => true, fetcher)
  expect((await client.detail(id, signal())).candidates[0]?.canAdopt).toBe(false)
  const body = {
    action: 'create',
    expected_version: 2,
    review_token: '旧快照',
    confirm_distinct: true,
  } as const
  expect((await client.decide(id, body, 'decision-example', signal())).result?.targetId).toBe(
    teacher,
  )
  const sent = fetcher.mock.calls[1]?.[1]
  expect(new Headers(sent?.headers).get('Idempotency-Key')).toBe('decision-example')
  expect(sent?.body).toBe(JSON.stringify(body))
  await expect(client.decide(id, body, 'decision-example', signal())).rejects.toThrow()
  await expect(client.decide(id, body, 'decision-example', signal())).rejects.toThrow()
})
it('发布凭据为空时拒绝展示可通过动作，详情返回时岗位已撤销则丢弃数据', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(response({ ...base, allowed_actions: ['create'], review_token: '' }))
  const client = createLearningApplicationsClient('session-example', () => true, fetcher)
  await expect(client.detail(id, signal())).rejects.toThrow()
  let allowed = true
  const revoked = createLearningApplicationsClient(
    'session-example',
    () => allowed,
    () => {
      allowed = false
      return Promise.resolve(response(base))
    },
  )
  await expect(revoked.detail(id, signal())).rejects.toMatchObject({ status: 403 })
})

it('学分审核分开未修改、申请清空和已一致，正式档案变化后只允许服务端给出的动作', async () => {
  const facts = {
    course_id: course,
    course_name: '艺术与生活',
    course_type: 'general_elective',
    course_version: 2,
    base: { credits: 2, credit_category: 'humanities' },
    changes: { credit_category: null },
  }
  const rows = [
    { field: 'credits', base: 2, requested: false, submitted: null, current: 4, state: 'skipped' },
    {
      field: 'credit_category',
      base: 'humanities',
      requested: true,
      submitted: null,
      current: null,
      state: 'same',
    },
  ]
  const row = {
    ...base,
    type: 'course_credit',
    facts,
    offering: null,
    comparisons: rows,
    course: {
      id: course,
      name: '艺术与生活',
      type: 'general_elective',
      credits: 4,
      credit_category: null,
      version: 3,
      enabled: true,
    },
    allowed_actions: ['apply_credit', 'reject'],
  }
  const changed = { ...row, course: { ...row.course, type: 'professional_required' } }
  const client = createLearningApplicationsClient(
    'session',
    () => true,
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(row))
      .mockResolvedValueOnce(response({ ...changed, allowed_actions: ['reject'] }))
      .mockResolvedValueOnce(response(changed))
      .mockResolvedValueOnce(response({ ...row, comparisons: [rows[0], rows[0]] }))
      .mockResolvedValueOnce(
        response({
          ...row,
          status: 'approved',
          allowed_actions: [],
          result: { outcome: 'existing', target_id: course, available: true, applied_fields: [] },
        }),
      ),
  )
  const credit = await client.detail(id, signal())
  expect(credit.creditRows).toMatchObject([
    { field: 'credits', requested: false, current: 4 },
    { field: 'credit_category', requested: true, submitted: null, state: '已一致' },
  ])
  expect((await client.detail(id, signal())).actions).toEqual(['reject'])
  await expect(client.detail(id, signal())).rejects.toThrow()
  await expect(client.detail(id, signal())).rejects.toThrow()
  expect(
    (
      await client.decide(
        id,
        { action: 'apply_credit', expected_version: 2, review_token: '旧快照' },
        'test-key',
        signal(),
      )
    ).result,
  ).toMatchObject({ outcome: 'existing', applied: [], targetId: course })
})
