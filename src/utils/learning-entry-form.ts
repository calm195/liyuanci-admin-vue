import { blankGuide, type Entry, type Guide } from '@/services/learning-entries'
import {
  learningMerge,
  learningState,
  mergeLearningCategories,
  type LearningConflictChoices,
} from './learning-merge'

export function entryForm(entry?: Entry) {
  return {
    name: entry?.name ?? '',
    sort_order: entry?.sort_order ?? 0,
    enabled: entry?.enabled ?? true,
    category_ids: [...(entry?.category_ids ?? [])],
    draft: { ...(entry?.draft_guide ?? blankGuide()) },
  }
}

type EntryForm = ReturnType<typeof entryForm>

function normalizeGuide(draft: Guide): Guide {
  return {
    academic_year: draft.academic_year.trim(),
    audience: draft.audience.trim(),
    source: draft.source.trim(),
    body: draft.body.trim(),
    updated_date: draft.updated_date,
    source_url: draft.source_url?.trim() || null,
  }
}

export function entryInput(row: Entry, form: EntryForm) {
  const name = form.name.trim()
  if (
    !name ||
    !Number.isSafeInteger(form.sort_order) ||
    form.sort_order < 0 ||
    form.sort_order > 9999
  )
    throw new Error('请填写入口名称和 0–9999 的整数排序')

  const draft = normalizeGuide(form.draft)
  return {
    name,
    sort_order: form.sort_order,
    enabled: form.enabled,
    category_ids: [...form.category_ids],
    draft_guide: row.entry_type === 'guide' && Object.values(draft).some(Boolean) ? draft : null,
  }
}

export function mergeEntryForm(
  original: Entry,
  local: EntryForm,
  remote: Entry,
  choices: LearningConflictChoices,
) {
  const initial = entryForm(original)
  const latest = entryForm(remote)
  const { pick, conflicts } = learningMerge(choices)
  const proposed = normalizeGuide(local.draft)
  const draft = <K extends keyof Guide>(key: K, label: string) =>
    pick(`draft.${key}`, label, initial.draft[key], proposed[key], latest.draft[key])
  const form = {
    name: pick('name', '入口名称', initial.name, local.name.trim(), latest.name),
    sort_order: pick('sort_order', '排序', initial.sort_order, local.sort_order, latest.sort_order),
    enabled: pick('enabled', '状态', initial.enabled, local.enabled, latest.enabled, learningState),
    category_ids: mergeLearningCategories(
      initial.category_ids,
      local.category_ids,
      latest.category_ids,
    ),
    draft:
      remote.entry_type === 'guide'
        ? {
            academic_year: draft('academic_year', '适用学年'),
            audience: draft('audience', '适用范围'),
            source: draft('source', '依据来源'),
            body: draft('body', '资格说明'),
            updated_date: draft('updated_date', '依据更新日期'),
            source_url: draft('source_url', '正式通知地址'),
          }
        : blankGuide(),
  }
  return { form, conflicts }
}
