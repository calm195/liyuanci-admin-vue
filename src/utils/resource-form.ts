import type {
  AdminResourceCategory,
  CategoryInput,
  ResourceBinding,
  ResourceDetail,
  ResourceFile,
  ResourceInput,
} from '@/types/resources'
import { materialKinds } from '@/types/learning'
import { learningMerge, learningState, type LearningConflictChoices } from './learning-merge'

export type UploadCommand = { file: File; key: string }
type Source =
  | { kind: 'file'; file: ResourceFile | null; pending: UploadCommand | null }
  | { kind: 'link'; url: string; code: string | null }

function binding(categoryId: string, input: ResourceBinding) {
  return {
    category_id: categoryId,
    course_id: input.course_id ?? null,
    offering_id: input.offering_id ?? null,
    kind: input.kind ?? null,
  }
}

export interface ResourceDraft {
  title: string
  description: string
  binding: ReturnType<typeof binding>
  source: Source
}

export function resourceDraft(row: ResourceDetail): ResourceDraft {
  return {
    title: row.title,
    description: row.description,
    binding: binding(row.category.id, row),
    source: row.file
      ? { kind: 'file', file: row.file, pending: null }
      : { kind: 'link', url: row.download_url, code: row.extraction_code },
  }
}

export function localResourceDraft(
  form: ResourceInput,
  source: 'file' | 'link',
  file: ResourceFile | null,
  pending: UploadCommand | null,
): ResourceDraft {
  return {
    title: form.title,
    description: form.description,
    binding: binding(form.category_id, form),
    source:
      source === 'file'
        ? { kind: 'file', file, pending }
        : { kind: 'link', url: form.download_url ?? '', code: form.extraction_code || null },
  }
}

function sameSource(a: Source, b: Source) {
  if (a.kind === 'file' && b.kind === 'file')
    return a.file?.id === b.file?.id && a.pending?.key === b.pending?.key
  return a.kind === 'link' && b.kind === 'link' && a.url === b.url && a.code === b.code
}

function sourceName(source: Source) {
  if (source.kind === 'link')
    return [source.url, source.code && '提取码 ' + source.code].filter(Boolean).join(' · ')
  if (source.pending) return '待上传文件 ' + source.pending.file.name
  return source.file ? source.file.name + ' · ' + source.file.id : '待选择文件'
}

/** 下载来源与提取码、分类与开课归属分别整组选择，避免将两人的值拼成无效关联。 */
export function mergeResourceDraft(
  original: ResourceDetail,
  local: ResourceDraft,
  latest: ResourceDetail,
  choices: LearningConflictChoices,
  categories: AdminResourceCategory[],
) {
  const before = resourceDraft(original),
    after = resourceDraft(latest)
  const { pick, conflicts } = learningMerge(choices)
  function categoryName(id: string) {
    return categories.find((c) => c.id === id)?.name ?? id
  }
  function bindingName(value: ResourceDraft['binding']) {
    const course = [latest, original].find((row) => row.course_id === value.course_id)
    const offering = [latest, original].find((row) => row.offering_id === value.offering_id)
    return [
      categoryName(value.category_id),
      value.course_id && (course?.course_name || value.course_id),
      value.offering_id && (offering?.teacher_name || value.offering_id),
      value.kind && materialKinds[value.kind],
    ]
      .filter(Boolean)
      .join(' · ')
  }
  // 同一课程内的用途和适用范围可以独立修改。切换课程时整组核对，保留开课与课程的对应关系。
  function mergeBinding() {
    const a = before.binding,
      b = local.binding,
      c = after.binding
    if (
      a.course_id &&
      a.course_id === b.course_id &&
      b.course_id === c.course_id &&
      a.kind &&
      b.kind &&
      c.kind
    ) {
      return {
        category_id: pick(
          'category_id',
          '分类',
          a.category_id,
          b.category_id,
          c.category_id,
          categoryName,
        ),
        course_id: a.course_id,
        offering_id: pick(
          'offering_id',
          '适用开课',
          a.offering_id,
          b.offering_id,
          c.offering_id,
          (id) => id ?? '课程通用',
        ),
        kind: pick('kind', '资料用途', a.kind, b.kind, c.kind, (value) => materialKinds[value]),
      }
    }
    return pick(
      'binding',
      '分类和课程归属',
      a,
      b,
      c,
      bindingName,
      (left, right) =>
        left.category_id === right.category_id &&
        left.course_id === right.course_id &&
        left.offering_id === right.offering_id &&
        left.kind === right.kind,
    )
  }
  const draft: ResourceDraft = {
    title: pick('title', '标题', before.title, local.title, after.title),
    description: pick(
      'description',
      '简介',
      before.description,
      local.description,
      after.description,
    ),
    binding: mergeBinding(),
    source: pick(
      'source',
      '资料来源',
      before.source,
      local.source,
      after.source,
      sourceName,
      sameSource,
    ),
  }
  return { draft, conflicts }
}

export function categoryDraft(row: AdminResourceCategory): CategoryInput {
  return { name: row.name, sort_order: row.sort_order, enabled: row.enabled }
}

export function mergeCategoryDraft(
  original: AdminResourceCategory,
  local: CategoryInput,
  latest: AdminResourceCategory,
  choices: LearningConflictChoices,
) {
  const { pick, conflicts } = learningMerge(choices)
  const draft = {
    name: pick('name', '分类名称', original.name, local.name, latest.name),
    sort_order: pick(
      'sort_order',
      '排序',
      original.sort_order,
      local.sort_order,
      latest.sort_order,
    ),
    enabled: pick(
      'enabled',
      '状态',
      original.enabled,
      local.enabled,
      latest.enabled,
      learningState,
    ),
  }
  return { draft, conflicts }
}
