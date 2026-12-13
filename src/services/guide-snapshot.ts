import {
  bool,
  count,
  listOf,
  nonempty,
  object,
  oneOf,
  segment,
  text,
  version,
} from './community-boundary'
import { InvalidOperationReceipt } from './operation-result'

export const categoryNames: Readonly<Record<string, string>> = {
  life: '生活',
  competition: '比赛',
  innovation: '大创',
  food: '美食',
  travel: '旅游',
  other: '其他',
}
const categories = ['life', 'competition', 'innovation', 'food', 'travel', 'other'] as const
const imageIdPattern =
  /^(?!00000000-0000-0000-0000-000000000000$)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

type Span = { text: string; bold: boolean }
export type GuideBlock =
  | { type: 'blank' }
  | { type: 'paragraph' | 'quote'; spans: Span[] }
  | { type: 'heading'; level: 2 | 3; spans: Span[] }
  | { type: 'list_item'; ordered: false; spans: Span[] }
  | { type: 'list_item'; ordered: true; number: number; spans: Span[] }
  | { type: 'image'; imageId: string; caption: string }

type Scope = { type: 'review'; attemptId: string } | { type: 'governance'; guideId: string }
export type GuideImageVariant = 'preview' | 'original'

function invalid(): never {
  throw new InvalidOperationReceipt('攻略版本内容与契约不一致')
}
function imageId(value: unknown) {
  const id = text(value)
  return imageIdPattern.test(id) ? id : invalid()
}
function line(value: unknown) {
  const content = text(value)
  return /[^\P{Cc}\t]|[\u2028\u2029\uD800-\uDFFF]/u.test(content) ? invalid() : content
}
function spans(value: unknown) {
  let previous: boolean | undefined
  return listOf(value, (item) => {
    const row = object(item)
    const content = line(row['text'])
    const bold = bool(row['bold'])
    if (!content || bold === previous) return invalid()
    previous = bold
    return { text: content, bold }
  })
}
function bodyBlocks(value: unknown, imageIds: string[]): GuideBlock[] {
  let number = 0
  let references = 0
  const blocks = listOf<GuideBlock>(value, (item) => {
    const row = object(item)
    const type = row['type']
    if (type !== 'list_item' || row['ordered'] !== true) number = 0
    switch (type) {
      case 'blank':
        return { type }
      case 'paragraph':
      case 'quote':
        return { type, spans: spans(row['spans']) }
      case 'heading': {
        const level = row['level']
        if (level !== 2 && level !== 3) return invalid()
        return { type, level, spans: spans(row['spans']) }
      }
      case 'list_item':
        if (!bool(row['ordered'])) return { type, ordered: false, spans: spans(row['spans']) }
        if (row['number'] !== ++number) return invalid()
        return { type, ordered: true, number, spans: spans(row['spans']) }
      case 'image': {
        const id = imageId(row['image_id'])
        const caption = line(row['caption'])
        if (!imageIds.includes(id) || [...caption].length > 120 || ++references > 30)
          return invalid()
        return { type, imageId: id, caption }
      }
      default:
        return invalid()
    }
  })
  return blocks.length <= 500 ? blocks : invalid()
}

function imagePath(scope: Scope, id: string, variant: GuideImageVariant | 'thumbnail') {
  if (scope.type === 'governance')
    return `/api/v1/admin/guide-governance/${scope.guideId}/images/${id}/${variant}`
  return `/api/v1/guide-images/${id}/${variant}?attempt_id=${scope.attemptId}`
}
function image(value: unknown, scope: Scope, imageIds: string[]) {
  const row = object(value)
  const id = imageId(row['id'])
  const position = imageIds.indexOf(id)
  const preview = imagePath(scope, id, 'preview')
  const original = imagePath(scope, id, 'original')
  if (position < 0 || row['preview_url'] !== preview || row['original_url'] !== original)
    return invalid()
  if (scope.type === 'governance') {
    if (count(row['position']) !== position) return invalid()
  } else if (row['thumbnail_url'] !== imagePath(scope, id, 'thumbnail')) {
    return invalid()
  }
  const available = scope.type === 'governance' || nonempty(row['status']) === 'ready'
  return { id, position, preview, original, available }
}

/** 正文只接受规范块，授权资源按清单和本栏完整路径逐项对应。 */
export function guideSnapshot(value: unknown, governanceId?: string) {
  const row = object(value)
  const revision = version(row[governanceId === undefined ? 'revision' : 'public_revision'])
  const scope: Scope =
    governanceId === undefined
      ? { type: 'review', attemptId: segment(nonempty(row['attempt_id'])) }
      : { type: 'governance', guideId: segment(governanceId) }
  const imageIds = listOf(row['image_ids'], imageId)
  if (new Set(imageIds).size !== imageIds.length || imageIds.length > 10) return invalid()
  const resources = listOf(row['images'], (entry) => entry)
  if (resources.length > 10) return invalid()
  let validImages = true
  const images = new Map<string, ReturnType<typeof image>>()
  const rejected = new Set<string>()
  for (const resource of resources) {
    try {
      const entry = image(resource, scope, imageIds)
      if (images.has(entry.id)) return invalid()
      images.set(entry.id, entry)
    } catch {
      validImages = false
      if (
        resource &&
        typeof resource === 'object' &&
        'id' in resource &&
        typeof resource.id === 'string'
      )
        rejected.add(resource.id)
    }
  }
  for (const id of rejected) images.delete(id)
  let blocks: GuideBlock[] | null
  try {
    blocks = bodyBlocks(row['body_blocks'], imageIds)
  } catch {
    blocks = null
  }
  return {
    revision,
    scope,
    title: nonempty(row['title']),
    category: oneOf(row['category'], categories),
    blocks,
    imageIds,
    images: imageIds.flatMap((id) => {
      const entry = images.get(id)
      return entry ? [entry] : []
    }),
    validImages,
  }
}

export type GuideSnapshot = ReturnType<typeof guideSnapshot>
