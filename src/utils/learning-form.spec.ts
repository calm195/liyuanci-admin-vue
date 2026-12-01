import { expect, it } from 'vitest'
import { catalogForm, catalogInput, mergeCatalogForm } from './learning-form'
import type { Course, Offering } from '@/types/learning'
it('保存整组未知计分并区分未知周数和零周', () => {
  const form = catalogForm(null, '', 'course')
  Object.assign(form, { teacher_id: 'teacher', lab_weeks: '0' })
  expect(catalogInput('offerings', form)).not.toHaveProperty('style')
  expect(catalogInput('offerings', form)).toMatchObject({
    grading: null,
    classroom_weeks: null,
    lab_weeks: 0,
  })
})
it('已知计分四项合计100，负数周、漏填和总分错误均定位', () => {
  const form = catalogForm(null)
  Object.assign(form, {
    course_id: 'course',
    teacher_id: 'teacher',
    known: true,
    regular: '30',
    exam: '50',
    paper: '0',
    lab: '20',
    classroom_weeks: '12',
    lab_weeks: '4',
  })
  expect(catalogInput('offerings', form)['grading']).toEqual({
    regular: 30,
    exam: 50,
    paper: 0,
    lab: 20,
  })
  form.exam = '40'
  expect(() => catalogInput('offerings', form)).toThrow('100%')
  form.exam = ''
  expect(() => catalogInput('offerings', form)).toThrow('考试')
  form.classroom_weeks = '-1'
  expect(() => catalogInput('offerings', form)).toThrow('课室周数')
})
it('教师持有学院标识，同名不影响各自归属', () => {
  const form = catalogForm(null, 'college-a')
  form.name = '同姓名'
  expect(catalogInput('teachers', form)).toEqual({
    name: '同姓名',
    enabled: true,
    college_id: 'college-a',
  })
  form.college_id = ''
  expect(() => catalogInput('teachers', form)).toThrow('所属学院')
})

const offering: Offering = {
  entity: 'offerings',
  id: 'offering',
  course_id: 'course',
  course_name: '选修课',
  teacher_id: 'teacher',
  teacher_name: '老师',
  college_id: 'college',
  college_name: '学院',
  version: 1,
  enabled: true,
  classroom_weeks: 4,
  lab_weeks: null,
  grading: null,
}
const collegeName = (id: string) => id

it('开课冲突合并保留独立修改，第二次冲突从此前已核对版本重新比对', () => {
  const latest: Offering = { ...offering, classroom_weeks: 6, version: 2 }
  const local = { ...catalogForm(offering), lab_weeks: '3' }
  const first = mergeCatalogForm(offering, local, latest, {}, collegeName)
  expect(first.conflicts).toEqual([])
  expect(catalogInput('offerings', first.form)).toMatchObject({
    classroom_weeks: 6,
    lab_weeks: 3,
  })
  const newer: Offering = { ...latest, lab_weeks: 2, version: 3 }
  const conflict = mergeCatalogForm(latest, first.form, newer, {}, collegeName)
  expect(conflict.conflicts).toEqual([
    { key: 'lab_weeks', label: '实验周数', local: '3 周', remote: '2 周' },
  ])
  const chosen = mergeCatalogForm(latest, first.form, newer, { lab_weeks: 'local' }, collegeName)
  expect(catalogInput('offerings', chosen.form)).toMatchObject({
    classroom_weeks: 6,
    lab_weeks: 3,
  })
})

it('开课冲突将计分占比作为整组核对，保留未知周数与零周的区别', () => {
  const local = {
    ...catalogForm(offering),
    known: true,
    regular: '30',
    exam: '70',
    paper: '0',
    lab: '0',
  }
  const latest: Offering = {
    ...offering,
    grading: { regular: 50, exam: 50, paper: 0, lab: 0 },
    lab_weeks: 0,
  }
  const merge = mergeCatalogForm(offering, local, latest, { grading: 'remote' }, collegeName)
  expect(merge.conflicts).toEqual([
    {
      key: 'grading',
      label: '计分占比',
      local: '30% / 70% / 0% / 0%',
      remote: '50% / 50% / 0% / 0%',
    },
  ])
  expect(catalogInput('offerings', merge.form)).toMatchObject({
    grading: latest.grading,
    lab_weeks: 0,
  })
})

const course: Course = {
  entity: 'courses',
  id: 'course',
  name: '艺术与生活',
  type: 'general_elective',
  credits: 2,
  credit_category: 'humanities',
  enabled: true,
  version: 1,
}
it('课程学分和通选类别独立允许空值，只允许正整数，转为专业时清除类别', () => {
  const f = catalogForm(course)
  for (const credits of ['0', '-1', '1.5', '2147483648'])
    expect(() => catalogInput('courses', { ...f, credits })).toThrow('正整数')
  expect(catalogInput('courses', { ...f, credits: '' })).toMatchObject({
    credits: null,
    credit_category: 'humanities',
  })
  expect(catalogInput('courses', { ...f, type: 'professional_required' })).toMatchObject({
    credits: 2,
    credit_category: null,
  })
})
it('课程并发修改合并独立学分，修改大类和类别发生冲突时须核对二者', () => {
  const local = { ...catalogForm(course), credits: '3', credit_category: 'arts' as const }
  const remote: Course = {
    ...course,
    type: 'professional_required',
    credit_category: null,
    version: 2,
  }
  const merged = mergeCatalogForm(course, local, remote, {}, collegeName)
  expect(merged.conflicts).toMatchObject([{ key: 'type' }])
  expect(catalogInput('courses', merged.form)).toMatchObject({
    type: 'professional_required',
    credits: 3,
    credit_category: null,
  })
  expect(
    catalogInput(
      'courses',
      mergeCatalogForm(course, local, remote, { type: 'local' }, collegeName).form,
    ),
  ).toMatchObject({ type: 'general_elective', credits: 3, credit_category: 'arts' })
})
