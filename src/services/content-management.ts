import { taskBoxHeaders } from './task-box-version'
import { parseContentImages } from './content-images'
import { createContentRequest } from './content-request'
import { parseNumberedPage } from './numbered-page'
import { record } from '@/types/admin'

export type ContentKind = 'wishes' | 'whispers'
export type ContentVisibility = 'all' | 'hidden' | 'listed'

function invalid(): never {
  throw new Error('内容管理数据不符合契约，请联系管理员')
}

function object(value: unknown) {
  return record(value) ? value : invalid()
}

function text(value: unknown) {
  return typeof value === 'string' ? value : invalid()
}

function id(value: unknown) {
  const result = text(value)
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(result))
    return invalid()
  return result
}

function date(value: unknown) {
  const result = text(value)
  return Number.isFinite(Date.parse(result)) ? result : invalid()
}

function optionalDate(value: unknown) {
  return value === null ? null : date(value)
}

function boolean(value: unknown) {
  return typeof value === 'boolean' ? value : invalid()
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : invalid()
}

function optionalCount(value: unknown) {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return invalid()
  return value
}

function statistics(value: unknown, kind: ContentKind) {
  const stats = value === undefined ? {} : object(value)
  return {
    supportCount: kind === 'wishes' ? optionalCount(stats['support_count']) : undefined,
    hugCount: kind === 'whispers' ? optionalCount(stats['hug_count']) : undefined,
    applicationCount: kind === 'wishes' ? optionalCount(stats['application_count']) : undefined,
    commentCount: optionalCount(stats['comment_count']),
    viewCount: optionalCount(stats['view_count']),
  }
}
function summary(value: unknown, kind: ContentKind) {
  const row = object(value)
  const taskBoxEvent =
    kind === 'wishes' && row['task_box_event_id'] ? id(row['task_box_event_id']) : undefined
  if (
    kind === 'wishes' &&
    row['category'] !== undefined &&
    (row['category'] === 'task_box') !== !!taskBoxEvent
  )
    return invalid()
  return {
    id: id(row['id']),
    stats: statistics(row['stats'], kind),
    ...(taskBoxEvent ? { taskBoxEvent } : {}),
    title: text(row['title']),
    state: text(row['state']),
    createdAt: date(row['created_at']),
    publishedAt: optionalDate(row['published_at']),
    requester: text(row['requester']),
    helper: text(row['helper']),
    matchedAt: optionalDate(row['matched_at']),
    ...(row['hidden'] === undefined
      ? {}
      : {
          hidden: boolean(row['hidden']),
          visibilityRevision: optionalCount(row['visibility_revision']) ?? invalid(),
        }),
  }
}

function publication(value: unknown) {
  const row = object(value)
  return {
    body: text(row['body']),
    author: text(row['author'] ?? '').trim() || '匿名内容',
    notice: text(row['notice']),
    ...(row['topics'] === undefined ? {} : { topics: array(row['topics']).map(text) }),
    ...(row['images'] === undefined ? {} : { images: parseContentImages(row['images']) }),
    ...(row['id'] === undefined ? {} : { id: id(row['id']) }),
    ...(row['kind'] === undefined ? {} : { kind: text(row['kind']) }),
    ...(row['root_comment_id'] == null ? {} : { rootId: id(row['root_comment_id']) }),
    ...(row['reply_to_comment_id'] == null ? {} : { replyToId: id(row['reply_to_comment_id']) }),
  }
}

function detail(value: unknown, kind: ContentKind) {
  const row = object(value)
  const stats = statistics(row['stats'], kind)
  const commentsPage = optionalCount(row['comments_page'])
  const commentsTotal = optionalCount(row['comments_total'])
  if ((commentsPage === undefined) !== (commentsTotal === undefined)) return invalid()
  return {
    ...summary(row, kind),
    supportCount: stats.supportCount,
    hugCount: stats.hugCount,
    applicationCount: stats.applicationCount,
    commentCount: stats.commentCount,
    viewCount: stats.viewCount,
    expiresAt: row['expires_at'] == null ? null : date(row['expires_at']),
    original: row['original'] === null ? null : publication(row['original']),
    story: row['story'] === null ? null : publication(row['story']),
    comments: array(row['comments']).map(publication),
    commentsMore: boolean(row['comments_more']),
    ...(commentsPage !== undefined && commentsTotal !== undefined
      ? { commentsPage, commentsTotal }
      : {}),
    exportable: boolean(row['exportable']),
    ...(row['can_manage_visibility'] === undefined
      ? {}
      : {
          canManageVisibility: boolean(row['can_manage_visibility']),
          publicVisible: boolean(row['public_visible']),
          visibilityReason: text(row['visibility_reason'] ?? ''),
          visibilityHistory: array(row['visibility_history'] ?? []).map((entry) => {
            const action = object(entry)
            return {
              actorId: text(action['actor_id']),
              revision: optionalCount(action['revision']) ?? invalid(),
              hidden: boolean(action['hidden']),
              reason: text(action['reason']),
              at: date(action['at']),
            }
          }),
        }),
  }
}

export type ContentSummary = ReturnType<typeof summary>
export type ContentDetail = ReturnType<typeof detail>

export interface ContentFilters {
  keyword: string
  state: string
  requester: string
  helper: string
  from: string
  until: string
  visibility?: ContentVisibility
}

function listQuery(filters: ContentFilters, cursor: string | null) {
  const query = new URLSearchParams({ include: 'stats' })
  for (const key of ['keyword', 'state', 'requester', 'helper'] as const) {
    const value = filters[key].trim()
    if (value) query.set(key, value)
  }
  // 筛选时间按页面显示的北京时间，将结束日期转换为次日零点的排他边界。
  if (filters.from) query.set('from', `${filters.from}T00:00:00+08:00`)
  if (filters.until) {
    const end = new Date(`${filters.until}T00:00:00+08:00`)
    end.setUTCDate(end.getUTCDate() + 1)
    query.set('until', end.toISOString())
  }
  if (cursor !== null) query.set('cursor', cursor)
  if (filters.visibility && filters.visibility !== 'all')
    query.set('visibility', filters.visibility)
  return query.toString()
}

/** 内容管理复用带当前会话校验的后台传输，只接受服务端白名单投影。 */
export function createContentManagementClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const send = createContentRequest(token, allowed, transport)
  function request(path: string, signal: AbortSignal, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (path.startsWith('content/wishes'))
      Object.entries(taskBoxHeaders).forEach(([k, v]) => headers.set(k, v))
    return send(path, signal, { ...init, headers })
  }
  return {
    async list(
      kind: ContentKind,
      filters: ContentFilters,
      cursor: string | null,
      signal: AbortSignal,
      page?: number,
    ) {
      const query = new URLSearchParams(listQuery(filters, cursor))
      if (page !== undefined) query.set('page', String(page))
      const data = object(await request(`content/${kind}?${query}`, signal))
      const items = array(data['items']).map((item) => summary(item, kind))
      const next = data['next_cursor'] === null ? null : text(data['next_cursor'])
      return { items, next, ...parseNumberedPage(data, items.length, next, 20) }
    },
    async detail(kind: ContentKind, target: string, page: number, signal: AbortSignal) {
      const query = `?include=stats${page > 0 ? `&comments_page=${page}` : ''}`
      const result = detail(await request(`content/${kind}/${id(target)}${query}`, signal), kind)
      if (result.id !== target) return invalid()
      return result
    },
    async export(kind: ContentKind, target: string, signal: AbortSignal) {
      const data = object(
        await request(`content/${kind}/${id(target)}/export`, signal, { method: 'POST' }),
      )
      const markdown = text(data['markdown'])
      return markdown.startsWith('# ') ? markdown : invalid()
    },
    async setVisibility(
      kind: ContentKind,
      target: string,
      input: { hidden: boolean; expected_revision: number; reason: string },
      key: string,
      signal: AbortSignal,
    ) {
      const data = object(
        await request(`content/${kind}/${id(target)}/visibility`, signal, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
          body: JSON.stringify(input),
        }),
      )
      const hidden = boolean(data['hidden'])
      const revision = optionalCount(data['visibility_revision'])
      if (
        hidden !== input.hidden ||
        revision !== input.expected_revision + 1 ||
        data['visibility_reason'] !== input.reason ||
        (data['id'] !== undefined && data['id'] !== target)
      )
        return invalid()
      return { hidden, revision }
    },
  }
}

function storySummary(value: unknown) {
  const row = object(value)
  const version = optionalCount(row['story_version'])
  if (!version) return invalid()
  return {
    id: id(row['wish_id']),
    version,
    publishedAt: date(row['published_at']),
    title: text(row['wish_title']),
    excerpt: text(row['excerpt']),
  }
}
export type StorySummary = ReturnType<typeof storySummary>
/** 只从当前公开投影取原文与故事，搜索词不写入 URL。 */
export function createStoriesClient(
  token: string,
  allowed: () => boolean,
  transport = globalThis.fetch,
) {
  const request = createContentRequest(token, allowed, transport)
  return {
    async search(keyword: string, page: number, signal: AbortSignal) {
      const row = object(
        await request('content/stories/search', signal, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keyword, page, limit: 10 }),
        }),
      )
      const total = optionalCount(row['total']) ?? invalid()
      const items = array(row['items']).map(storySummary)
      if (
        row['page'] !== page ||
        row['page_size'] !== 10 ||
        items.length > Math.min(total, 10) ||
        new Set(items.map((i) => i.id)).size !== items.length
      )
        return invalid()
      return { items, total, page }
    },
    async detail(item: StorySummary, signal: AbortSignal) {
      const row = object(
        await request(
          `content/stories/${id(item.id)}?expected_story_version=${item.version}`,
          signal,
        ),
      )
      const info = storySummary(row)
      if (info.id !== item.id || info.version !== item.version) return invalid()
      return { ...info, story: publication(row['story']), original: publication(row['original']) }
    },
  }
}
