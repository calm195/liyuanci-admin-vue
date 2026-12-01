import {
  creditCategories,
  type CourseCredits,
  courseTypes,
  type Course,
  type Offering,
  type Teacher,
} from '@/types/learning'

export const courseLabel = (course: Course) => `${course.name} · ${courseTypes[course.type]}`

export function teacherLabel(teacher: Teacher) {
  return `${teacher.name} · ${teacher.college_name}`
}

export function offeringTeacherLabel(offering: Offering) {
  return `${offering.teacher_name} · ${offering.college_name}`
}

/** 重名时用目录详情可核对的完整标识区分选项。 */
export function learningOptions<T extends { id: string; enabled: boolean }>(
  rows: T[],
  label: (row: T) => string,
  reference: (row: T) => string = (row) => row.id,
) {
  const counts = new Map<string, number>()
  const options = rows.map((row) => {
    const text = label(row)
    counts.set(text, (counts.get(text) ?? 0) + 1)
    return { id: row.id, text, reference: reference(row), enabled: row.enabled }
  })
  return options.map((option) => ({
    ...option,
    text: counts.get(option.text) === 1 ? option.text : `${option.text} · ${option.reference}`,
  }))
}

export function creditLabel(course: CourseCredits) {
  const category = course.credit_category ? creditCategories[course.credit_category] : ''
  if (course.credits === null) return category ? category + ' · 学分待补充' : '学分待补充'
  return category + course.credits + '分'
}
