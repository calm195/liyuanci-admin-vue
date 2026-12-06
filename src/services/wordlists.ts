import { reviewPage, reviewRecord, reviewText, reviewVersion } from './review-boundary'
import { wordlistKinds, wordlistStatuses } from '@/types/wordlists'
import type {
  BuiltinEntries,
  MatchDisposition,
  WordlistMatch,
  WordlistRule,
  WordlistPreview,
  WordlistEvidence,
  Wordlist,
  WordlistDetail,
  WordlistHead,
  WordlistInput,
  WordlistPage,
} from '@/types/wordlists'

function parseKind(value: unknown) {
  if (value === 'builtin') return value
  const kind = wordlistKinds.find((item) => item === value)
  if (!kind) throw new Error('词库分类格式异常')
  return kind
}
function nullableId(value: unknown) {
  return value === null ? null : reviewText(value)
}
export function parseWordlist(value: unknown): Wordlist {
  const data = reviewRecord(value)
  const status = wordlistStatuses.find((item) => item === data['status'])
  if (!status) throw new Error('词库状态格式异常')
  return {
    id: reviewText(data['id']),
    version: reviewVersion(data['version']),
    kind: parseKind(data['kind']),
    status,
    base_effective_id: nullableId(data['base_effective_id']),
    ...(data['upstream_version'] === undefined
      ? {}
      : { upstream_version: reviewText(data['upstream_version']) }),
    ...(data['upstream_digest'] === undefined
      ? {}
      : { upstream_digest: reviewText(data['upstream_digest']) }),
  }
}
export function parseDisabledEntries(value: unknown, entries: readonly string[]): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('停用词条格式异常')
  const disabled = value.map(reviewText)
  const words = new Set(entries)
  if (new Set(disabled).size !== disabled.length || disabled.some((entry) => !words.has(entry)))
    throw new Error('停用词条必须是完整快照内不重复的词条')
  return disabled
}
/** 规则必须引用完整词条快照，防止配置与实际审核内容分离。 */
export function parseWordlistRules(value: unknown, entries: readonly string[]): WordlistRule[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('词条规则格式异常')
  const seen = new Set<string>()
  return value.map((item) => {
    const row = reviewRecord(item)
    const entry = reviewText(row['entry'])
    if (!entries.includes(entry) || seen.has(entry)) throw new Error('规则词条缺失或重复')
    seen.add(entry)
    const mode = row['match_mode']
    const action = row['action']
    if (
      (mode !== 'contains' && mode !== 'word') ||
      (action !== 'hint' && action !== 'review') ||
      !Array.isArray(row['aliases'])
    )
      throw new Error('匹配方式或处置格式异常')
    if (typeof row['category'] !== 'string') throw new Error('词条分类格式异常')
    return {
      entry,
      category: row['category'],
      aliases: row['aliases'].map(reviewText),
      match_mode: mode,
      action,
    }
  })
}
export class WordlistDraftInputError extends Error {}

/** 发送前校验草稿，保留输入错误与提交后响应异常的区别。 */
export function wordlistDraftPayload(input: WordlistInput): WordlistInput {
  try {
    const version = reviewVersion(input.expected_version)
    if (!wordlistKinds.includes(input.kind) || !Array.isArray(input.entries))
      throw new Error('词库分类或完整快照格式异常')
    const entries = input.entries.map(reviewText)
    const disabled = parseDisabledEntries(input.disabled_entries, entries)
    if (
      new Set(entries).size !== entries.length ||
      entries.some((entry) => [...entry].length > 1000)
    )
      throw new Error('词条不能重复，且每条不得超过 1000 个字符')
    return {
      kind: input.kind,
      entries,
      ...(input.rules === undefined ? {} : { rules: parseWordlistRules(input.rules, entries) }),
      ...(disabled.length ? { disabled_entries: disabled } : {}),
      expected_version: version,
    }
  } catch (cause) {
    throw new WordlistDraftInputError(cause instanceof Error ? cause.message : '词库草稿格式异常')
  }
}
export function parseWordlistDetail(value: unknown): WordlistDetail {
  const data = reviewRecord(value)
  if (!Array.isArray(data['entries'])) throw new Error('词条快照格式异常')
  const entries = data['entries'].map(reviewText)
  const disabled = parseDisabledEntries(data['disabled_entries'], entries)
  return {
    ...parseWordlist(value),
    entries,
    ...(data['rules'] === undefined ? {} : { rules: parseWordlistRules(data['rules'], entries) }),
    ...(disabled.length ? { disabled_entries: disabled } : {}),
  }
}
export function parseWordlistPage(value: unknown): WordlistPage {
  const data = reviewRecord(value)
  if (!Array.isArray(data['heads'])) throw new Error('词库基准格式异常')
  const heads = data['heads'].map((value): WordlistHead => {
    const head = reviewRecord(value)
    return {
      kind: parseKind(head['kind']),
      version: reviewVersion(head['version']),
      effective_id: nullableId(head['effective_id']),
    }
  })
  const kinds = new Set(heads.map((head) => head.kind))
  if (kinds.size !== heads.length || wordlistKinds.some((kind) => !kinds.has(kind)))
    throw new Error('词库基准分类重复或缺失')
  return { ...reviewPage(value, parseWordlist), heads }
}

function parseDisposition(value: unknown): MatchDisposition {
  if (value !== 'review' && value !== 'hint') throw new Error('词条处置格式异常')
  return value
}

function count(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new Error('计数或位置格式异常')
  return value
}

export function parseMatches(value: unknown): WordlistMatch[] {
  if (!Array.isArray(value)) throw new Error('词库命中结果格式异常')
  return value.map((item) => {
    const data = reviewRecord(item)
    const source = data['source']
    const kind = parseKind(data['kind'])
    const field = data['field']
    if (
      field !== undefined &&
      field !== 'body' &&
      field !== 'title' &&
      field !== 'reward_text' &&
      field !== 'nickname' &&
      field !== 'topic'
    )
      throw new Error('命中字段格式异常')
    const start = count(data['start'])
    const end = count(data['end'])
    const number = data['topic_number'] === undefined ? undefined : count(data['topic_number'])
    if (field === 'topic' ? !number : number !== undefined) throw new Error('话题命中序号格式异常')
    if (source !== 'builtin' && source !== 'custom') throw new Error('词库来源格式异常')
    if (end <= start || (source === 'builtin') !== (kind === 'builtin'))
      throw new Error('词库命中区间或分类格式异常')
    return {
      source,
      kind,
      start,
      end,
      ...(field ? { field } : {}),
      ...(number !== undefined ? { topic_number: number } : {}),
      word: reviewText(data['word']),
      disposition: parseDisposition(data['disposition']),
      ...(data['label'] ? { label: reviewText(data['label']) } : {}),
    }
  })
}
export function parseWordlistEvidence(value: unknown): WordlistEvidence {
  const data = reviewRecord(value)
  const truncated = data['truncated']
  const manual = data['wechat_manual_review']
  if (truncated !== undefined && typeof truncated !== 'boolean')
    throw new Error('命中详情完整性格式异常')
  if (manual !== undefined && typeof manual !== 'boolean') throw new Error('微信复核标记格式异常')
  const matches = parseMatches(data['matches'])
  let topicVersion: WordlistEvidence['topic_version']
  if (data['topic_version'] !== undefined) {
    const snapshot = reviewRecord(data['topic_version'])
    const topics: unknown = snapshot['topics']
    const titles: unknown = snapshot['title_topics'] ?? []
    if (!Array.isArray(topics) || !Array.isArray(titles)) throw new Error('审核话题格式异常')
    topicVersion = { topics: topics.map(reviewText), title_topics: titles.map(reviewText) }
  }
  for (const match of matches) {
    if (match.field !== 'topic') continue
    const topic = topicVersion?.topics[(match.topic_number ?? 0) - 1]
    if (topic === undefined || match.end > topic.length) throw new Error('话题命中位置超出原文')
  }
  return {
    engine_version: reviewText(data['engine_version']),
    crisis_version: reviewText(data['crisis_version']),
    school_version: reviewText(data['school_version']),
    ordinary_version: reviewText(data['ordinary_version']),
    matches,
    ...(topicVersion ? { topic_version: topicVersion } : {}),
    ...(manual !== undefined ? { wechat_manual_review: manual } : {}),
    ...(data['builtin_version'] ? { builtin_version: reviewText(data['builtin_version']) } : {}),
    ...(truncated !== undefined ? { truncated } : {}),
  }
}

export function parseWordlistPreview(value: unknown): WordlistPreview {
  const data = reviewRecord(value)
  function result(value: unknown) {
    const data = reviewRecord(value)
    const truncated = data['truncated']
    if (
      !Array.isArray(data['routes']) ||
      (truncated !== undefined && typeof truncated !== 'boolean')
    )
      throw new Error('试跑流转格式异常')
    return {
      matches: parseMatches(data['matches']),
      routes: data['routes'].map(reviewText),
      ...(truncated !== undefined ? { truncated } : {}),
    }
  }
  return { effective: result(data['effective']), draft: result(data['draft']) }
}

export function parseBuiltinEntries(value: unknown): BuiltinEntries {
  const data = reviewRecord(value)
  if (!Array.isArray(data['items']) || !Array.isArray(data['labels']))
    throw new Error('内置词库分页格式异常')
  return {
    total: count(data['total']),
    upstream_version: reviewText(data['upstream_version']),
    labels: data['labels'].map(reviewText),
    items: data['items'].map((item) => {
      const data = reviewRecord(item)
      const enabled = data['enabled']
      if (typeof enabled !== 'boolean') throw new Error('词条启停状态格式异常')
      return {
        id: reviewText(data['id']),
        word: reviewText(data['word']),
        label: reviewText(data['label']),
        enabled,
        disposition: parseDisposition(data['disposition']),
      }
    }),
  }
}
