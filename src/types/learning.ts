export const courseTypes = {
  general_elective: '通选课',
  professional_required: '专业必修课',
  professional_elective: '专业选修课',
} as const
export const creditCategories = { humanities: '人文', science: '科学', arts: '艺术' } as const
export const materialKinds = {
  courseware: '课件',
  notes: '笔记',
  midterm_exam: '期中试卷',
  final_exam: '期末试卷',
  other: '其他',
} as const
export const gradingFields = {
  regular: '平时分',
  exam: '考试',
  paper: '论文',
  lab: '实验',
} as const
export type CourseType = keyof typeof courseTypes
export type CreditCategory = keyof typeof creditCategories
export interface CourseCredits {
  credits: number | null
  credit_category: CreditCategory | null
}
export type MaterialKind = keyof typeof materialKinds
export type Grading = Record<keyof typeof gradingFields, number>
interface Base {
  id: string
  enabled: boolean
  version: number
}
export interface College extends Base {
  entity: 'colleges'
  name: string
}
export interface Teacher extends Base {
  entity: 'teachers'
  name: string
  college_id: string
  college_name: string
}
export interface Course extends Base, CourseCredits {
  entity: 'courses'
  name: string
  type: CourseType
}
export interface Offering extends Base {
  entity: 'offerings'
  course_id: string
  course_name: string
  teacher_id: string
  teacher_name: string
  college_id: string
  college_name: string
  classroom_weeks: number | null
  lab_weeks: number | null
  grading: Grading | null
}
export interface CatalogItems {
  colleges: College
  teachers: Teacher
  courses: Course
  offerings: Offering
}
export type Catalog = keyof CatalogItems
export type CatalogItem = CatalogItems[Catalog]
export interface LearningBlockingReference {
  kind: 'teachers' | 'offerings' | 'resources'
  id: string
  name: string
}
export interface LearningBlockingReferences {
  total: number
  items: LearningBlockingReference[]
}
export type LearningSection = Exclude<Catalog, 'colleges'> | 'topics' | 'shortcuts' | 'applications'
export type Page<T> = { items: T[]; page: number; page_size: number; total: number }
export type Query = Record<string, string | number | boolean | undefined>
