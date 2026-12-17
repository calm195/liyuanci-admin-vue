import { describe, expect, it } from 'vitest'
import { parseReportTypes } from './report-types'

const report = { code: 'issue', label: '举报原因', published: false }
function read(fields: Record<string, unknown>) {
  return parseReportTypes({ code: 0, data: { version: 2, items: [{ ...report, ...fields }] } })
    .items
}
describe('举报类型的运营范围与排序', () => {
  it('旧响应默认通用，保留服务端返回的课程原因、顺序及停用状态', () => {
    expect(read({ scope: 'learning_course_comment', sort_order: 1 })).toEqual([
      { ...report, scope: 'learning_course_comment', sort_order: 1 },
    ])
    expect(read({})).toEqual([{ ...report, scope: 'general', sort_order: 0 }])
    expect(read({ scope: 'learning_offering_comment', sort_order: 4 })).toEqual([
      { ...report, scope: 'learning_offering_comment', sort_order: 4 },
    ])
  })
  it('拒绝不能解释的范围或排序', () => {
    expect(() => read({ scope: 'other' })).toThrow()
    expect(() => read({ sort_order: '1' })).toThrow()
  })
})
