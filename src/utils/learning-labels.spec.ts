import { expect, it } from 'vitest'
import { courseLabel, learningOptions, offeringTeacherLabel, teacherLabel } from './learning-labels'
import type { Course, Offering, Teacher } from '@/types/learning'

it('同名课程用类型与稳定标识区分，并保留原值', () => {
  const first: Course = {
    entity: 'courses',
    id: 'c1',
    name: '数据结构',
    type: 'professional_required',
    credits: 4,
    credit_category: null,
    version: 1,
    enabled: true,
  }
  const options = learningOptions(
    [first, { ...first, id: 'c2', type: 'general_elective' }, { ...first, id: 'c3' }],
    courseLabel,
  )
  expect(options.map(({ id, text }) => [id, text])).toEqual([
    ['c1', '数据结构 · 专业必修课 · c1'],
    ['c2', '数据结构 · 通选课'],
    ['c3', '数据结构 · 专业必修课 · c3'],
  ])
})

it('同院同名教师和指定开课使用可以交叉核对的教师标识', () => {
  const first: Teacher = {
    entity: 'teachers',
    id: 't1',
    name: '林澄',
    college_id: 'college',
    college_name: '学院',
    version: 1,
    enabled: true,
  }
  const second = { ...first, id: 't2' }
  const offerings = [first, second].map<Offering>((t, index) => ({
    entity: 'offerings',
    id: `o${index + 1}`,
    course_id: 'course',
    course_name: '课程',
    teacher_id: t.id,
    teacher_name: t.name,
    college_id: t.college_id,
    college_name: t.college_name,
    version: 1,
    enabled: true,
    grading: null,
    classroom_weeks: null,
    lab_weeks: null,
  }))
  expect(learningOptions([first, second], teacherLabel).map((o) => o.text)).toEqual([
    '林澄 · 学院 · t1',
    '林澄 · 学院 · t2',
  ])
  expect(
    learningOptions(offerings, offeringTeacherLabel, (o) => o.teacher_id).map(({ id, text }) => [
      id,
      text,
    ]),
  ).toEqual([
    ['o1', '林澄 · 学院 · t1'],
    ['o2', '林澄 · 学院 · t2'],
  ])
})
