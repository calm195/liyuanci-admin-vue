import { it, expect, vi } from 'vitest'
import { createLearningClient, learningMessage, learningTransport } from './learning'
import { createEntriesClient } from './learning-entries'
import { parseResourceSummary, normalizeResourceInput } from './resources'
import fixtures from './resources.contract.spec.json'
const id = '10000000-0000-4000-8000-000000000001'
const teacher = '10000000-0000-4000-8000-000000000002'
const college = '10000000-0000-4000-8000-000000000003'
const course = '10000000-0000-4000-8000-000000000004'
const signal = () => new AbortController().signal
const response = (data: unknown) =>
  new Response(JSON.stringify({ code: 0, data }), { headers: { 'X-Learning-Version': '2.2' } })
const page = (items: unknown[]) => ({
  items,
  page: 1,
  page_size: 10,
  total: items.length,
  next_cursor: null,
})
const offering = {
  id,
  course_id: course,
  course_name: '数据结构',
  teacher_id: teacher,
  teacher_name: '林澄',
  college_id: college,
  college_name: '信息工程学院',
  enabled: true,
  version: 2,
  classroom_weeks: null,
  lab_weeks: 0,
  grading: null,
}
it('课程组合条件发送为教师稳定标识，空筛选略过', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(page([])))
  const client = createLearningClient('example', () => true, fetcher)
  await client.list(
    'courses',
    {
      q: '数据',
      type: 'general_elective',
      credits: 2,
      credit_category: 'humanities',
      teacher_id: teacher,
      college_id: '',
      page: 1,
      limit: 10,
    },
    signal(),
  )
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('X-Learning-Version')).toBe('2.2')
  const path = fetcher.mock.calls[0]?.[0]
  if (typeof path !== 'string') throw new Error('期望字符串路径')
  const url = new URL(path, 'http://localhost')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    q: '数据',
    type: 'general_elective',
    credits: '2',
    credit_category: 'humanities',
    teacher_id: teacher,
    page: '1',
    limit: '10',
  })
})
it('开课保留 null 与 0，拒绝不完整及不合计的计分', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(page([offering])))
    .mockResolvedValueOnce(
      response(page([{ ...offering, grading: { regular: 1, exam: 10, paper: 0, lab: 0 } }])),
    )
  const client = createLearningClient('example', () => true, fetcher)
  expect((await client.list('offerings', {}, signal())).items[0]).toMatchObject({
    lab_weeks: 0,
    grading: null,
    classroom_weeks: null,
  })
  await expect(client.list('offerings', {}, signal())).rejects.toThrow()
})
it('修改携带版本与固定幂等键，权限撤销拒绝读取', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response(offering))
  let allowed = true
  const client = createLearningClient('example', () => allowed, fetcher)
  await client.write('offerings', id, { expected_version: 1 }, 'stable', signal())
  expect(fetcher.mock.calls[0]?.[1]?.method).toBe('PUT')
  expect(new Headers(fetcher.mock.calls[0]?.[1]?.headers).get('Idempotency-Key')).toBe('stable')
  expect(fetcher.mock.calls[0]?.[1]?.body).toBe('{"expected_version":1}')
  allowed = false
  await expect(client.list('teachers', {}, signal())).rejects.toMatchObject({ status: 403 })
})
it('停用冲突暴露受校验的记录和总数，异常引用字段仍按明确失败处理', async () => {
  const response = (blocking_references: unknown) =>
    new Response(
      JSON.stringify({
        code: 409,
        error_code: 'STATE_CONFLICT',
        blocking_references,
      }),
      { status: 409 },
    )
  const references = { total: 2, items: [{ kind: 'offerings', id, name: '数据结构' }] }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(references))
    .mockResolvedValueOnce(
      response({ ...references, items: [{ kind: 'other', id, name: '无效' }] }),
    )
  const client = createLearningClient('example', () => true, fetcher)
  await expect(
    client.write('teachers', teacher, { enabled: false }, 'stable', signal()),
  ).rejects.toMatchObject({
    status: 409,
    code: 'STATE_CONFLICT',
    blockingReferences: references,
  })
  await expect(
    client.write('teachers', teacher, { enabled: false }, 'stable', signal()),
  ).rejects.toMatchObject({
    status: 409,
    code: 'STATE_CONFLICT',
    blockingReferences: null,
  })
})
it('专题映射和资格指南保留草稿与公开版本', async () => {
  const draft = {
    body: '新正文',
    audience: '学院',
    academic_year: '2026',
    source: '示例通知',
    updated_date: '2026-11-30',
    source_url: null,
  }
  const raw = {
    id,
    code: 'award_eligibility',
    name: '评优资格',
    group: 'award',
    entry_type: 'guide',
    category_ids: [college],
    sort_order: 1,
    enabled: true,
    version: 1,
    guide: { ...draft, body: '现行正文' },
    draft_guide: draft,
  }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(page([raw])))
    .mockResolvedValueOnce(response({ ...raw, guide: draft }))
  const client = createEntriesClient('example', () => true, fetcher)
  expect((await client.list({}, signal())).items[0]).toMatchObject({
    guide: { body: '现行正文' },
    draft_guide: { body: '新正文' },
  })
  await client.write(id, 'publish', { expected_version: 1 }, 'stable', signal())
  expect(fetcher.mock.calls[1]?.[0]).toBe('/api/v1/admin/learning/entries/' + id + '/publish')
})
it('资料摘要、草稿与更新保留开课归属，非课程不可只传开课', () => {
  const raw = fixtures.exchanges.find((item) => item.operation_id === 'adminResourcesList')?.body
    .data
  if (!raw || !('items' in raw) || !Array.isArray(raw.items)) throw new Error('缺少列表样例')
  const row = raw.items[0]
  if (!row || !('category' in row)) throw new Error('缺少分类样例')
  expect(
    parseResourceSummary({
      ...row,
      category: { ...row.category, is_course: true },
      course_id: course,
      offering_id: id,
      kind: 'final_exam',
      course_name: '数据结构',
      teacher_name: '林澄',
      college_name: '信息工程学院',
    }),
  ).toMatchObject({ course_id: course, offering_id: id, kind: 'final_exam' })
  const base = {
    title: '试卷',
    category_id: college,
    description: '',
    download_url: 'https://example.org/test.pdf',
  }
  expect(
    normalizeResourceInput({ ...base, course_id: course, offering_id: id, kind: 'final_exam' }),
  ).toMatchObject({ course_id: course, offering_id: id, kind: 'final_exam' })
  expect(() => normalizeResourceInput({ ...base, offering_id: id })).toThrow()
})

it('课程解析器校验版本、必有的可空学分与仅通选课的类别', async () => {
  const raw = {
    id,
    name: '艺术与生活',
    type: 'general_elective',
    enabled: true,
    version: 1,
    credits: null,
    credit_category: 'humanities',
  }
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(raw))
    .mockResolvedValueOnce(response({ ...raw, type: 'professional_elective' }))
    .mockResolvedValueOnce(response({ ...raw, credits: 1.5 }))
    .mockResolvedValueOnce(response({ ...raw, credit_category: undefined }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ code: 0, data: raw })))
  const client = createLearningClient('session', () => true, fetcher)
  expect(await client.detail('courses', id, signal())).toMatchObject({
    credits: null,
    credit_category: 'humanities',
  })
  for (let i = 0; i < 4; i++)
    await expect(client.detail('courses', id, signal())).rejects.toThrow('学习平台')
})

it('旧申请的访问时限冲突给出审核员可执行的恢复方式', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(
      JSON.stringify({
        code: 409,
        error_code: 'STATE_CONFLICT',
        details: { reason: 'applicant_visit_required' },
      }),
      { status: 409 },
    ),
  )
  const call = learningTransport('example', () => true, fetcher)
  const message = await call('applications/' + id + '/decision', signal(), {
    method: 'POST',
  }).catch(learningMessage)
  expect(message).toBe('请申请人重新打开小程序后再审核，或驳回申请并请其重新提交')
})
