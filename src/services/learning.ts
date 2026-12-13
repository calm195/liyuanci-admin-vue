import { ApiError } from './admin'
import { resourceId } from './resources'
import { createSessionTransport } from './session-transport'
import { InvalidOperationReceipt } from './operation-result'
import { record } from '@/types/admin'
import { courseTypes, creditCategories } from '@/types/learning'
import type {
  Catalog,
  CatalogItems,
  CourseCredits,
  CourseType,
  Grading,
  LearningBlockingReference,
  LearningBlockingReferences,
  Page,
  Query,
} from '@/types/learning'

export function invalidLearning(): never {
  throw new InvalidOperationReceipt('学习平台数据不符合约定')
}
export function learningObject(value: unknown): Record<string, unknown> {
  return record(value) ? value : invalidLearning()
}
export function learningText(value: unknown): string {
  return typeof value === 'string' ? value : invalidLearning()
}
export function learningInt(value: unknown, min = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min
    ? value
    : invalidLearning()
}
export function learningBool(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalidLearning()
}
export function enumCode<T extends string>(value: unknown, labels: Record<T, string>): T {
  for (const key in labels) if (key === value) return key
  return invalidLearning()
}
export function creditNumber(raw: unknown) {
  if (raw === null) return null
  const value = learningInt(raw, 1)
  return value <= 2147483647 ? value : invalidLearning()
}
export function creditCategory(raw: unknown) {
  return raw === null ? null : enumCode(raw, creditCategories)
}
export function courseCredits(row: Record<string, unknown>, type: CourseType): CourseCredits {
  const category = creditCategory(row['credit_category'])
  if (category !== null && type !== 'general_elective') return invalidLearning()
  return { credits: creditNumber(row['credits']), credit_category: category }
}
function base(row: Record<string, unknown>) {
  return {
    id: resourceId(row['id']),
    enabled: learningBool(row['enabled']),
    version: learningInt(row['version'], 1),
  }
}
export function learningGrading(value: unknown): Grading | null {
  if (value === null) return null
  const row = learningObject(value)
  const result = {
    regular: learningInt(row['regular']),
    exam: learningInt(row['exam']),
    paper: learningInt(row['paper']),
    lab: learningInt(row['lab']),
  }
  if (Object.values(result).reduce((a, b) => a + b, 0) !== 100) return invalidLearning()
  return result
}
const parsers: { [K in Catalog]: (row: Record<string, unknown>) => CatalogItems[K] } = {
  colleges: (r) => ({ ...base(r), entity: 'colleges', name: learningText(r['name']) }),
  teachers: (r) => ({
    ...base(r),
    entity: 'teachers',
    name: learningText(r['name']),
    college_id: resourceId(r['college_id']),
    college_name: learningText(r['college_name']),
  }),
  courses: (r) => {
    const type = enumCode(r['type'], courseTypes)
    return {
      ...base(r),
      entity: 'courses',
      name: learningText(r['name']),
      type,
      ...courseCredits(r, type),
    }
  },
  offerings: (r) => ({
    ...base(r),
    entity: 'offerings',
    course_id: resourceId(r['course_id']),
    course_name: learningText(r['course_name']),
    teacher_id: resourceId(r['teacher_id']),
    teacher_name: learningText(r['teacher_name']),
    college_id: resourceId(r['college_id']),
    college_name: learningText(r['college_name']),
    classroom_weeks: r['classroom_weeks'] === null ? null : learningInt(r['classroom_weeks']),
    lab_weeks: r['lab_weeks'] === null ? null : learningInt(r['lab_weeks']),
    grading: learningGrading(r['grading']),
  }),
}
export class LearningApiError extends ApiError {
  constructor(
    status: number,
    public code: string,
    public blockingReferences: LearningBlockingReferences | null = null,
    public reason = '',
  ) {
    super(status)
  }
}
export function learningMessage(cause: unknown) {
  if (cause instanceof LearningApiError) {
    const reviewReasons: Record<string, string> = {
      review_changed: '审核时依据的目录或申请已变化',
      teaching_conflict: '申请值与已登记的教学信息冲突',
      action_unavailable: '当前申请或提交人的资格已发生变化',
      confirm_distinct: '请核对同名候选并确认属于不同对象',
      candidate_unavailable: '所选目录条目已不可采用',
      unsafe_text: '公开文本未通过内容安全检查，可核实后驳回申请',
      applicant_visit_required: '请申请人重新打开小程序后再审核，或驳回申请并请其重新提交',
      text_review_pending: '公开文本仍需内容安全复核，暂不能发布',
    }
    if (cause.reason && Object.hasOwn(reviewReasons, cause.reason))
      return reviewReasons[cause.reason] ?? '审核依据已变化'
    if (cause.blockingReferences) return '请先处理仍在使用此记录的关联项，再重新停用。'
    const labels: Record<string, string> = {
      VERSION_CONFLICT: '当前记录已被修改，请重新读取并核对后保存',
      STATE_CONFLICT: '记录状态、重复开课或现有引用与本次操作冲突，请核对关联记录',
      VALIDATION_FAILED: '字段或关联无效，请核对当前输入',
      IDEMPOTENCY_CONFLICT: '请求标识已用于其他内容，请重新读取核对',
      NOT_FOUND: '记录已不可用，请刷新列表',
      FORBIDDEN: '当前账号无维护权限',
    }
    return labels[cause.code] ?? '服务暂不可用，请重试'
  }
  return cause instanceof Error && cause.message.includes('学习平台')
    ? cause.message
    : '请求结果暂未确认，请重试'
}

function blockingReferences(raw: unknown): LearningBlockingReferences | null {
  if (raw === undefined) return null
  const row = learningObject(raw)
  const total = learningInt(row['total'], 1)
  if (!Array.isArray(row['items'])) return invalidLearning()
  const items = row['items'].map<LearningBlockingReference>((value) => {
    const item = learningObject(value)
    const kind = item['kind']
    if (kind !== 'teachers' && kind !== 'offerings' && kind !== 'resources')
      return invalidLearning()
    return { kind, id: resourceId(item['id']), name: learningText(item['name']) }
  })
  if (items.length === 0 || items.length > total) return invalidLearning()
  return { total, items }
}
export function learningQuery(query: Query) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== '') params.set(key, String(value))
  return params.toString()
}
export function learningPage<T>(raw: unknown, parse: (r: Record<string, unknown>) => T): Page<T> {
  const row = learningObject(raw)
  if (!Array.isArray(row['items'])) return invalidLearning()
  const page = learningInt(row['page'], 1),
    page_size = learningInt(row['page_size'], 1),
    total = learningInt(row['total'])
  const items = row['items'].map((v) => parse(learningObject(v)))
  if (items.length > page_size || items.length > total) return invalidLearning()
  return { items, page, page_size, total }
}
export function learningTransport(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const session = createSessionTransport(token, allowed, transport)
  return async (path: string, signal: AbortSignal, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.set('X-Learning-Version', '2.2')
    const response = await session.request('/api/v1/admin/learning/' + path, signal, {
      ...init,
      headers,
    })
    if (response.status === 401 || response.status === 403)
      throw new LearningApiError(
        response.status,
        response.status === 401 ? 'UNAUTHENTICATED' : 'FORBIDDEN',
      )
    const value: unknown = await response.json().catch(() => undefined)
    session.guard(signal)
    if (!response.ok) {
      const payload = record(value) ? value : {}
      const code = typeof payload['error_code'] === 'string' ? payload['error_code'] : ''
      let references: LearningBlockingReferences | null = null
      if (response.status === 409 && code === 'STATE_CONFLICT') {
        try {
          references = blockingReferences(payload['blocking_references'])
        } catch {
          // 结构错误时保留明确的拒绝结果，运营仍可编辑后重试。
        }
      }
      const details = payload['details']
      const reason =
        record(details) && typeof details['reason'] === 'string' ? details['reason'] : ''
      throw new LearningApiError(response.status, code, references, reason)
    }
    const payload = learningObject(value)
    if (response.headers.get('X-Learning-Version') !== '2.2')
      throw new InvalidOperationReceipt('学习平台响应版本不符合约定')
    if (payload['code'] !== 0) return invalidLearning()
    return payload['data']
  }
}
export function learningWrite(
  method: 'PUT' | 'POST',
  body: Record<string, unknown>,
  key: string,
): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  }
}
export function createLearningClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const request = learningTransport(token, allowed, transport)
  async function list<K extends Catalog>(
    kind: K,
    query: Query,
    signal: AbortSignal,
  ): Promise<Page<CatalogItems[K]>> {
    return learningPage(await request(kind + '?' + learningQuery(query), signal), parsers[kind])
  }
  async function all<K extends Catalog>(kind: K, query: Query, signal: AbortSignal) {
    const items: CatalogItems[K][] = []
    for (let page = 1; ; page++) {
      const result = await list(kind, { ...query, page, limit: 50 }, signal)
      items.push(...result.items)
      if (page * result.page_size >= result.total || !result.items.length) return items
    }
  }
  async function detail<K extends Catalog>(kind: K, id: string, signal: AbortSignal) {
    const result = parsers[kind](learningObject(await request(kind + '/' + resourceId(id), signal)))
    if (result.id !== id) return invalidLearning()
    return result
  }
  async function write<K extends Catalog>(
    kind: K,
    id: string | null,
    input: Record<string, unknown>,
    key: string,
    signal: AbortSignal,
  ) {
    const raw = await request(
      id ? kind + '/' + resourceId(id) : kind,
      signal,
      learningWrite(id ? 'PUT' : 'POST', input, key),
    )
    const result = parsers[kind](learningObject(raw))
    if (id && id !== result.id) return invalidLearning()
    return result
  }
  return { list, all, detail, write }
}
