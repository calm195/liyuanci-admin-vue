import {
  courseTypes,
  gradingFields,
  teachingStyles,
  type Catalog,
  type CatalogItem,
  type CourseType,
  type TeachingStyle,
} from '@/types/learning'
import { learningMerge, learningState, type LearningConflictChoices } from './learning-merge'
export const catalogNames = {
  colleges: '学院',
  teachers: '教师',
  courses: '课程',
  offerings: '开课',
} as const
export function catalogForm(row: CatalogItem | null, defaultCollege = '', defaultCourse = '') {
  const offering = row?.entity === 'offerings' ? row : null
  return {
    name: row && 'name' in row ? row.name : '',
    enabled: row?.enabled ?? true,
    college_id: row?.entity === 'teachers' ? row.college_id : defaultCollege,
    course_id: offering?.course_id ?? defaultCourse,
    teacher_id: offering?.teacher_id ?? '',
    type: row?.entity === 'courses' ? row.type : ('general_elective' as CourseType),
    style: offering?.style ?? ('' as TeachingStyle | ''),
    classroom_weeks: String(offering?.classroom_weeks ?? ''),
    lab_weeks: String(offering?.lab_weeks ?? ''),
    known: offering?.grading != null,
    regular: String(offering?.grading?.regular ?? ''),
    exam: String(offering?.grading?.exam ?? ''),
    paper: String(offering?.grading?.paper ?? ''),
    lab: String(offering?.grading?.lab ?? ''),
  }
}
type Form = ReturnType<typeof catalogForm>
function integer(raw: string, label: string, max?: number) {
  if (
    !/^\d+$/u.test(raw) ||
    !Number.isSafeInteger(Number(raw)) ||
    (max !== undefined && Number(raw) > max)
  )
    throw new Error(label + (max === undefined ? '须为非负整数' : '须为 0–100 的整数'))
  return Number(raw)
}
export function catalogInput(kind: Catalog, form: Form): Record<string, unknown> {
  if (kind !== 'offerings') {
    const name = form.name.trim()
    if (!name) throw new Error('请填写' + catalogNames[kind] + '名称')
    const body: Record<string, unknown> = { name, enabled: form.enabled }
    if (kind === 'teachers') {
      if (!form.college_id) throw new Error('请选择所属学院')
      body['college_id'] = form.college_id
    }
    if (kind === 'courses') body['type'] = form.type
    return body
  }
  if (!form.course_id || !form.teacher_id) throw new Error('请选择课程及开课教师')
  const body: Record<string, unknown> = {
    course_id: form.course_id,
    teacher_id: form.teacher_id,
    enabled: form.enabled,
    style: form.style || null,
    classroom_weeks: form.classroom_weeks === '' ? null : integer(form.classroom_weeks, '课室周数'),
    lab_weeks: form.lab_weeks === '' ? null : integer(form.lab_weeks, '实验周数'),
    grading: null,
  }
  if (form.known) {
    const scores = {
      regular: integer(form.regular, gradingFields.regular, 100),
      exam: integer(form.exam, gradingFields.exam, 100),
      paper: integer(form.paper, gradingFields.paper, 100),
      lab: integer(form.lab, gradingFields.lab, 100),
    }
    if (Object.values(scores).reduce((sum, n) => sum + n, 0) !== 100)
      throw new Error('四项计分占比合计须为 100%')
    body['grading'] = scores
  }
  return body
}

function gradingForm(form: Form) {
  const { regular, exam, paper, lab } = form
  return form.known
    ? { regular: Number(regular), exam: Number(exam), paper: Number(paper), lab: Number(lab) }
    : null
}

/** 计分占比按整组核对，独立合并分项可能破坏百分比总和。 */
export function mergeCatalogForm(
  original: CatalogItem,
  local: Form,
  remote: CatalogItem,
  choices: LearningConflictChoices,
  collegeName: (id: string) => string,
) {
  const initial = catalogForm(original)
  const latest = catalogForm(remote)
  const merge = learningMerge(choices)
  const pick = <K extends keyof Form>(
    key: K,
    label: string,
    display?: (value: Form[K]) => string,
  ) => merge.pick(key, label, initial[key], local[key], latest[key], display)
  const result = { ...latest, enabled: pick('enabled', '状态', learningState) }
  if (remote.entity === 'offerings') {
    result.style = pick('style', '登记风格', (value) => (value ? teachingStyles[value] : '待补充'))
    const week = (value: string) => (value ? `${Number(value)} 周` : '待补充')
    const mergeWeek = (key: 'classroom_weeks' | 'lab_weeks', title: string) =>
      merge.pick(
        key,
        title,
        initial[key],
        local[key],
        latest[key],
        week,
        (a, b) => week(a) === week(b),
      )
    result.classroom_weeks = mergeWeek('classroom_weeks', '课室周数')
    result.lab_weeks = mergeWeek('lab_weeks', '实验周数')
    const grading = merge.pick(
      'grading',
      '计分占比',
      gradingForm(initial),
      gradingForm(local),
      gradingForm(latest),
      (value) =>
        value
          ? Object.values(value)
              .map((n) => `${n}%`)
              .join(' / ')
          : '待补充',
      (a, b) => JSON.stringify(a) === JSON.stringify(b),
    )
    Object.assign(result, {
      known: grading !== null,
      regular: String(grading?.regular ?? ''),
      exam: String(grading?.exam ?? ''),
      paper: String(grading?.paper ?? ''),
      lab: String(grading?.lab ?? ''),
    })
  } else {
    result.name = merge.pick('name', '名称', initial.name, local.name.trim(), latest.name)
    if (remote.entity === 'teachers')
      result.college_id = pick('college_id', '所属学院', collegeName)
    if (remote.entity === 'courses')
      result.type = pick('type', '课程类型', (value) => courseTypes[value])
  }
  return { form: result, conflicts: merge.conflicts }
}
