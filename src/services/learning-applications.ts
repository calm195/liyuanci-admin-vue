import { resourceId } from './resources'
import {
  enumCode,
  creditCategory,
  creditNumber,
  courseCredits,
  invalidLearning,
  learningBool,
  learningGrading,
  learningInt,
  learningObject,
  learningPage,
  learningQuery,
  learningText,
  learningTransport,
  learningWrite,
} from './learning'
import {
  courseTypes,
  creditCategories,
  gradingFields,
  type CreditCategory,
  type Grading,
  type Query,
} from '@/types/learning'

export const applicationTypes = {
  teacher: '新增教师',
  course: '新增课程',
  course_credit: '完善课程学分',
  offering: '任课关系',
}
export const applicationStatuses = { pending: '待审核', approved: '已通过', rejected: '已驳回' }
export const reviewActions = {
  create: '通过并发布',
  fill: '通过并补齐',
  apply_credit: '通过并更新学分',
  adopt: '采用已有条目',
  reject: '驳回申请',
  approve_text: '确认文本合规',
}
export const reviewOutcomes = {
  created: '新建并发布',
  updated: '已更新课程学分',
  filled: '已补齐教学信息',
  existing: '目录已有',
}
export const creditFields = { credits: '学分', credit_category: '通选课学分类别' } as const
const creditStates = {
  skipped: '本次未修改',
  same: '已一致',
  fill: '可补齐',
  change: '可更正',
  changed: '提交后有变更',
} as const
type CreditField = keyof typeof creditFields
type CreditValue = number | CreditCategory | null
function parseCredit(field: CreditField, value: unknown): CreditValue {
  return field === 'credits' ? creditNumber(value) : creditCategory(value)
}
export function displayCredit(value: CreditValue, empty = '待补充') {
  if (value === null) return empty
  return typeof value === 'number' ? value + '分' : creditCategories[value]
}
export const teachingFields = {
  grading: '计分占比',
  classroom_weeks: '课室周数',
  lab_weeks: '实验周数',
}
export const textReviewStates = { none: '', required: '待人工复核', approved: '文本已确认合规' }
export const combinationStates = { absent: '尚未建立', enabled: '已启用', disabled: '已停用' }
export const comparisonStates = {
  empty: '待补充',
  same: '已一致',
  fill: '可补齐',
  conflict: '值冲突',
  skipped: '本次未填',
}
export type ApplicationType = keyof typeof applicationTypes
export type ReviewAction = keyof typeof reviewActions
export type Field = keyof typeof teachingFields
type Value = Grading | number | null

function array<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) return invalidLearning()
  return value.map(parse)
}
function valueOf(field: Field, value: unknown): Value {
  if (value == null) return null
  return field === 'grading' ? learningGrading(value) : learningInt(value)
}
export function displayTeaching(field: Field, value: Value, empty = '待补充') {
  if (value === null) return empty
  if (typeof value === 'number')
    return field === 'lab_weeks' && value === 0 ? '无实验（0 周）' : `${value} 周`
  return Object.entries(gradingFields)
    .map(([key, label]) => {
      const grade = enumCode(key, gradingFields)
      return `${label} ${value[grade]}%`
    })
    .join(' · ')
}
function facts(kind: ApplicationType, raw: unknown) {
  const row = learningObject(raw)
  if (kind === 'teacher')
    return {
      title: learningText(row['name']),
      context: learningText(row['college_name']),
      collegeId: resourceId(row['college_id']),
    }
  if (kind === 'course') {
    const type = enumCode(row['type'], courseTypes)
    return {
      title: learningText(row['name']),
      context: courseTypes[type],
      courseType: type,
      // 旧申请没有记录学分事实；回看时只显示当时提交的字段。
      submittedCredits: Object.hasOwn(row, 'credits') ? creditNumber(row['credits']) : undefined,
      submittedCategory: Object.hasOwn(row, 'credit_category')
        ? creditCategory(row['credit_category'])
        : undefined,
    }
  }
  if (kind === 'course_credit') {
    const type = enumCode(row['course_type'], courseTypes)
    const changes = learningObject(row['changes'])
    const keys = Object.keys(changes).map((key) => enumCode(key, creditFields))
    if (!keys.length || (type !== 'general_elective' && keys.includes('credit_category')))
      return invalidLearning()
    const proposed: Partial<Record<CreditField, CreditValue>> = {}
    for (const key of keys) proposed[key] = parseCredit(key, changes[key])
    return {
      title: learningText(row['course_name']),
      context: courseTypes[type],
      courseType: type,
      courseId: resourceId(row['course_id']),
      courseVersion: learningInt(row['course_version'], 1),
      base: courseCredits(learningObject(row['base']), type),
      proposed,
    }
  }
  const teacher = learningText(row['teacher_name']),
    course = learningText(row['course_name'])
  return {
    title: `${teacher} · ${course}`,
    context: `${learningText(row['college_name'])} · ${courseTypes[enumCode(row['course_type'], courseTypes)]}`,
    teacherId: resourceId(row['teacher_id']),
    courseId: resourceId(row['course_id']),
    grading: valueOf('grading', row['grading']),
    classroom_weeks: valueOf('classroom_weeks', row['classroom_weeks']),
    lab_weeks: valueOf('lab_weeks', row['lab_weeks']),
  }
}
function resultOf(value: unknown, type: ApplicationType) {
  if (value == null) return null
  const row = learningObject(value)
  return {
    outcome: enumCode(row['outcome'], reviewOutcomes),
    targetId: resourceId(row['target_id']),
    available: learningBool(row['available']),
    applied:
      type === 'course_credit'
        ? array(row['applied_fields'], (f) => enumCode(f, creditFields))
        : [],
    filled: array(row['filled_fields'] ?? [], (value) => enumCode(value, teachingFields)),
  }
}
function summary(row: Record<string, unknown>) {
  const type = enumCode(row['type'], applicationTypes)
  return {
    id: resourceId(row['id']),
    type,
    status: enumCode(row['status'], applicationStatuses),
    version: learningInt(row['version'], 1),
    facts: facts(type, row['facts']),
    submittedAt: learningText(row['submitted_at']),
    note: learningText(row['note'] ?? ''),
    resubmitsId: row['resubmits_id'] == null ? null : resourceId(row['resubmits_id']),
    decidedAt: row['decided_at'] == null ? null : learningText(row['decided_at']),
    reason: learningText(row['rejection_reason'] ?? ''),
    result: resultOf(row['result'], type),
  }
}
function detailOf(raw: unknown, id: string) {
  const row = learningObject(raw),
    app = summary(row)
  if (app.id !== id) return invalidLearning()
  const actions = array(row['allowed_actions'] ?? [], (value) => enumCode(value, reviewActions))
  const textReview = enumCode(row['text_review_state'] ?? 'none', textReviewStates)
  if (actions.includes('approve_text') && textReview !== 'required') return invalidLearning()
  if (
    textReview === 'required' &&
    actions.some((action) => action !== 'approve_text' && action !== 'reject')
  )
    return invalidLearning()
  const token = learningText(row['review_token'] ?? '')
  if (actions.some((action) => action !== 'reject') && !token) return invalidLearning()
  const offering = row['offering'] == null ? null : learningObject(row['offering'])
  const candidates = array(row['candidates'] ?? [], (value) => {
    const item = learningObject(value)
    return {
      id: resourceId(item['id']),
      name: learningText(item['name']),
      enabled: learningBool(item['enabled']),
      context:
        app.type === 'teacher'
          ? learningText(item['college_name'])
          : courseTypes[enumCode(item['type'], courseTypes)],
      credits:
        app.type === 'course' ? courseCredits(item, enumCode(item['type'], courseTypes)) : null,
      canAdopt: learningBool(item['can_adopt']),
    }
  })
  const comparisons = array(app.type === 'offering' ? (row['comparisons'] ?? []) : [], (value) => {
    const item = learningObject(value),
      field = enumCode(item['field'], teachingFields)
    return {
      field,
      submitted: valueOf(field, item['submitted']),
      current: valueOf(field, item['current']),
      state: enumCode(item['state'], comparisonStates),
    }
  })
  const course = row['course'] == null ? null : learningObject(row['course'])
  const currentCourse = course
    ? {
        id: resourceId(course['id']),
        name: learningText(course['name']),
        type: enumCode(course['type'], courseTypes),
        enabled: learningBool(course['enabled']),
        version: learningInt(course['version'], 1),
      }
    : null
  const creditRows = array(
    app.type === 'course_credit' ? (row['comparisons'] ?? []) : [],
    (value) => {
      const item = learningObject(value)
      const field = enumCode(item['field'], creditFields)
      const requested = learningBool(item['requested'])
      const submitted = parseCredit(field, item['submitted'])
      if (
        requested !== Object.hasOwn(app.facts.proposed ?? {}, field) ||
        (requested ? app.facts.proposed?.[field] !== submitted : submitted !== null)
      )
        return invalidLearning()
      return {
        field,
        requested,
        submitted,
        base: parseCredit(field, item['base']),
        current: parseCredit(field, item['current']),
        state: creditStates[enumCode(item['state'], creditStates)],
      }
    },
  )
  if (app.type === 'course_credit') {
    if (currentCourse && currentCourse.id !== app.facts.courseId) return invalidLearning()
    if (new Set(creditRows.map((r) => r.field)).size !== creditRows.length) return invalidLearning()
    if (
      actions.includes('apply_credit') &&
      (!currentCourse?.enabled ||
        creditRows.length !== 2 ||
        (currentCourse.type !== 'general_elective' &&
          Object.hasOwn(app.facts.proposed ?? {}, 'credit_category')))
    )
      return invalidLearning()
    if (app.result && app.result.targetId !== app.facts.courseId) return invalidLearning()
  } else if (actions.includes('apply_credit')) return invalidLearning()
  return {
    ...app,
    actions,
    textReview,
    token,
    candidates,
    comparisons,
    creditRows,
    currentCourse,
    offeringId: offering ? resourceId(offering['id']) : null,
    combination:
      app.type === 'offering' && row['combination_status']
        ? enumCode(row['combination_status'], combinationStates)
        : null,
    blockers: array(row['blocking_reasons'] ?? [], learningText),
  }
}
export type ReviewSummary = ReturnType<typeof summary>
export type ReviewDetail = ReturnType<typeof detailOf>
export type Decision =
  | { action: 'reject'; expected_version: number; reason: string }
  | { action: 'approve_text'; expected_version: number; review_token: string }
  | {
      action: 'create' | 'fill' | 'apply_credit'
      expected_version: number
      review_token: string
      confirm_distinct?: true
    }
  | { action: 'adopt'; expected_version: number; review_token: string; target_id: string }
export function createLearningApplicationsClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const request = learningTransport(token, allowed, transport)
  const path = (id: string) => 'applications/' + resourceId(id)
  return {
    async list(query: Query, signal: AbortSignal) {
      return learningPage(await request('applications?' + learningQuery(query), signal), summary)
    },
    async detail(id: string, signal: AbortSignal) {
      return detailOf(await request(path(id), signal), id)
    },
    async decide(id: string, body: Decision, key: string, signal: AbortSignal) {
      const result = detailOf(
        await request(path(id) + '/decision', signal, learningWrite('POST', { ...body }, key)),
        id,
      )
      if (body.action === 'approve_text') {
        if (result.textReview !== 'approved' || result.version <= body.expected_version)
          return invalidLearning()
        return result
      }
      if (result.status !== (body.action === 'reject' ? 'rejected' : 'approved'))
        return invalidLearning()
      return result
    },
  }
}
