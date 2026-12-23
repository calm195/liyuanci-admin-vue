import { taskBoxHeaders } from './task-box-version'
import { commentHeaders, candidateToken, checkDecisionReceipt } from './comment-review'
import { createContentRequest } from './content-request'
import { parseModerationCase, parseModerationOutcome, parseModerationPage } from './moderation'
import {
  parseBuiltinEntries,
  wordlistDraftPayload,
  parseWordlist,
  parseWordlistDetail,
  parseWordlistPage,
  parseWordlistPreview,
} from './wordlists'
import { reviewRecord, reviewVersion } from './review-boundary'
import { ApiError } from './admin'
import type { ModerationClient, ModerationFilters } from '@/types/moderation'
import type { WordlistClient } from '@/types/wordlists'

function resource(collection: string, id: string): string {
  if (!id.trim() || id === '.' || id === '..') throw new Error('资源标识不能为空或相对路径')
  return `${collection}/${encodeURIComponent(id)}`
}
function query(cursor: string | null, pageSize: () => number): string {
  const params = new URLSearchParams({ limit: String(pageSize()) })
  if (cursor !== null) params.set('cursor', cursor)
  return params.toString()
}
function command(
  input: unknown,
  key: string,
  withCandidate = false,
  moderation = false,
): RequestInit {
  if (!key.trim() || key.length > 128 || /[\r\n]/u.test(key)) throw new Error('缺少有效操作标识')
  return {
    method: 'POST',
    headers: {
      ...(withCandidate ? commentHeaders : {}),
      ...(moderation ? taskBoxHeaders : {}),
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
    },
    body: JSON.stringify(input),
  }
}
/** 审核意见使用后端约定的 UTF-8 字节预算，避免中文超限后才被服务端拒绝。 */
export function validModerationFeedback(value: string): boolean {
  return !!value.trim() && new TextEncoder().encode(value).byteLength <= 2000
}

/** 游标与已应用筛选一起提交，列表优先级和分页均由服务端决定。 */
export function moderationQuery(
  cursor: string | null,
  pageSize: () => number,
  filters?: ModerationFilters,
  page?: number,
): string {
  const params = new URLSearchParams(query(cursor, pageSize))
  params.set('status', filters?.status ?? 'human_required')
  if (filters?.kind) params.set('kind', filters.kind)
  if (page !== undefined && cursor === null) params.set('page', String(page))
  return params.toString()
}

export function createModerationTransport(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
  pageSize: () => number = () => 10,
): ModerationClient {
  const request = createContentRequest(token, allowed, transport)
  return {
    async pendingCount(kind, signal) {
      const filters = { kind, status: 'human_required' } as const
      try {
        const query = new URLSearchParams({ ...filters, count_only: '1' })
        const data = reviewRecord(
          await request('moderation-tasks?' + query.toString(), signal, {
            headers: taskBoxHeaders,
          }),
        )
        const total = data['total']
        const items = data['items']
        if (
          !Number.isSafeInteger(total) ||
          typeof total !== 'number' ||
          total < 0 ||
          !Array.isArray(items) ||
          items.length ||
          data['next_cursor'] !== null
        )
          throw new Error('任务盒审核待办统计异常')
        return total
      } catch (cause) {
        // 旧版拒绝新参数时，仅回退到同一审核对象、同一待办状态的最小页。
        if (!(cause instanceof ApiError) || cause.status !== 400 || signal.aborted) throw cause
        const fallback = createModerationTransport(token, allowed, transport, () => 1)
        const page = await fallback.list(null, signal, filters)
        if (page.total === undefined) throw new Error('任务盒审核待办统计缺失', { cause })
        return page.total
      }
    },
    async list(cursor, signal, filters, page = 1) {
      const result = parseModerationPage(
        await request(
          `moderation-tasks?${moderationQuery(cursor, pageSize, filters, page)}`,
          signal,
          { headers: taskBoxHeaders },
        ),
      )
      if (filters?.kind === 'task_box_wish' || filters?.kind === 'task_box_comment') {
        const expected = filters.kind === 'task_box_wish' ? 'wish' : 'wish_comment'
        if (result.items.some((row) => !row.task_box_event_id || row.kind !== expected))
          throw new Error('任务盒审核分类与期次不匹配')
      } else if (result.items.some((row) => row.task_box_event_id))
        throw new Error('普通审核不可包含任务盒案件')
      if (
        filters?.status === 'processing' &&
        result.items.some(
          (row) =>
            !row.review_stage || !row.created_at || !['pending', 'delayed'].includes(row.status),
        )
      )
        throw new Error('处理进度格式异常')
      return result
    },
    async detail(id, signal) {
      const value = parseModerationCase(
        await request(resource('moderation-tasks', id), signal, {
          headers: { ...commentHeaders, ...taskBoxHeaders },
        }),
      )
      if (value.id !== id) throw new Error('审核案件响应不匹配')
      return value
    },
    async decide(id, input, key, signal) {
      reviewVersion(input.expected_version)
      if (
        input.decision === 'rejected' &&
        (!validModerationFeedback(input.reason) ||
          !validModerationFeedback(input.revision_suggestion))
      )
        throw new Error('驳回原因和修改建议均不能为空，且每项不得超过 2000 字节')
      const body =
        input.decision === 'approved'
          ? { decision: input.decision, expected_version: input.expected_version }
          : {
              decision: input.decision,
              expected_version: input.expected_version,
              reason: input.reason,
              revision_suggestion: input.revision_suggestion,
            }
      const proof =
        input.candidate_token === undefined
          ? undefined
          : {
              candidate_token: candidateToken(input.candidate_token),
              expected_content_version: reviewVersion(input.expected_content_version),
            }
      const result = parseModerationOutcome(
        await request(
          `${resource('moderation-tasks', id)}/decision`,
          signal,
          command({ ...body, ...proof }, key, !!proof, true),
        ),
      )
      checkDecisionReceipt(input, result)
      return result
    },
  }
}

export function createWordlistTransport(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
  pageSize: () => number = () => 10,
): WordlistClient {
  const request = createContentRequest(token, allowed, transport)
  return {
    async list(cursor, signal) {
      return parseWordlistPage(await request(`wordlists?${query(cursor, pageSize)}`, signal))
    },
    async detail(id, signal) {
      const value = parseWordlistDetail(await request(resource('wordlists', id), signal))
      if (value.id !== id) throw new Error('词库详情响应不匹配')
      return value
    },
    async builtinEntries(id, query, signal) {
      return parseBuiltinEntries(
        await request(`${resource('wordlists', id)}/entries?${query}`, signal),
      )
    },
    async createBuiltin(input, key, signal) {
      reviewVersion(input.expected_version)
      const value = parseWordlist(
        await request('wordlists/builtin/versions', signal, command(input, key), 201),
      )
      if (value.kind !== 'builtin' || value.status !== 'draft')
        throw new Error('内置词库草稿响应不匹配')
      return value
    },
    async restore(id, expectedHeadVersion, key, signal) {
      const value = parseWordlist(
        await request(
          `${resource('wordlists', id)}/restore`,
          signal,
          command({ expected_head_version: reviewVersion(expectedHeadVersion) }, key),
          201,
        ),
      )
      if (value.id === id || value.status !== 'draft') throw new Error('恢复草稿响应不匹配')
      return value
    },
    async preview(id, text, signal) {
      return parseWordlistPreview(
        await request(`${resource('wordlists', id)}/preview`, signal, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        }),
      )
    },
    async create(input, key, signal) {
      const body = wordlistDraftPayload(input)
      const value = parseWordlist(
        await request('wordlists/versions', signal, command(body, key), 201),
      )
      if (value.kind !== input.kind) throw new Error('词库创建响应分类不匹配')
      return value
    },
    async publish(id, input, key, signal) {
      reviewVersion(input.expected_version)
      reviewVersion(input.expected_head_version)
      const value = parseWordlist(
        await request(
          `${resource('wordlists', id)}/publish`,
          signal,
          command(
            {
              expected_version: input.expected_version,
              expected_head_version: input.expected_head_version,
            },
            key,
          ),
        ),
      )
      if (value.id !== id) throw new Error('词库发布响应不匹配')
      return value
    },
  }
}
