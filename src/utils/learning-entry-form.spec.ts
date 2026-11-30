import { expect, it } from 'vitest'
import { blankGuide, type Entry } from '@/services/learning-entries'
import { entryForm, entryInput, mergeEntryForm } from './learning-entry-form'

const draft = {
  ...blankGuide(),
  academic_year: '2026',
  audience: '学院',
  body: '旧正文',
  source: '旧通知',
}
const entry: Entry = {
  id: 'entry',
  code: 'award_eligibility',
  name: '评优资格',
  group: 'award',
  entry_type: 'guide',
  category_ids: ['a', 'b'],
  sort_order: 1,
  enabled: true,
  version: 1,
  guide: null,
  draft_guide: draft,
}

it('入口允许显式保存空分类与清空草稿，启用和停用都可提交', () => {
  for (const enabled of [true, false]) {
    const form = { ...entryForm(entry), enabled, category_ids: [], draft: blankGuide() }
    expect(entryInput(entry, form)).toMatchObject({ enabled, category_ids: [], draft_guide: null })
  }
})

it('专题按分类集合和草稿字段合并，保留服务器独立修改和本地删项', () => {
  const latest: Entry = {
    ...entry,
    version: 2,
    category_ids: ['b', 'c', 'a'],
    sort_order: 2,
    enabled: false,
    draft_guide: { ...draft, audience: '全校' },
  }
  const form = {
    ...entryForm(entry),
    category_ids: ['a', 'd'],
    draft: { ...draft, source: '', body: '本地正文' },
  }
  const merge = mergeEntryForm(entry, form, latest, {})
  expect(merge.conflicts).toEqual([])
  expect(entryInput(latest, merge.form)).toMatchObject({
    sort_order: 2,
    enabled: false,
    category_ids: ['c', 'a', 'd'],
    draft_guide: { audience: '全校', body: '本地正文', source: '' },
  })
})

it('清空草稿与服务器同时编辑字段时，必须明确选择是否清空该字段', () => {
  const latest = { ...entry, version: 2, draft_guide: { ...draft, body: '新正文' } }
  const form = { ...entryForm(entry), draft: blankGuide() }
  const conflict = mergeEntryForm(entry, form, latest, {})
  expect(conflict.conflicts).toEqual([
    { key: 'draft.body', label: '资格说明', local: '', remote: '新正文' },
  ])
  expect(entryInput(latest, conflict.form)).toMatchObject({ draft_guide: { body: '新正文' } })
  const accepted = mergeEntryForm(entry, form, latest, { 'draft.body': 'local' })
  expect(entryInput(latest, accepted.form).draft_guide).toBeNull()
})
