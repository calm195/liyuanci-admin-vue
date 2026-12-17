import { createContentRequest } from './content-request'
import {
  enumCode,
  invalidLearning,
  learningInt,
  learningObject,
  learningPage,
  learningText,
  learningWrite,
} from './learning'
import { resourceId } from './resources'

export const commentStates = {
  pending: '待复核',
  published: '已公开',
  rejected: '未通过',
  withdrawn: '已撤回',
  removed: '已下架',
}
const reportStates = { open: '待处置', closed: '已结案' }
export const caseDecisions = {
  approved: '通过并公开',
  rejected: '驳回评论',
  dismissed: '无违规结案',
  offline: '下架并结案',
}
export type QueueKind = 'comments' | 'comment-reports'
export const commentSources = { course: '课程短评', offering: '授课体验' }
export type CommentSource = keyof typeof commentSources
export type SourceFilter = 'all' | CommentSource
export interface CaseRef {
  source: CommentSource
  id: string
}
export type CaseDecision = keyof typeof caseDecisions
export type DecisionInput =
  | { decision: 'approved' | 'rejected'; expected_version: number; reason?: string }
  | {
      decision: 'dismissed' | 'offline'
      expected_version: number
      content_version: number
      reason?: string
    }

function parseAudit(raw: unknown) {
  if (!Array.isArray(raw)) return invalidLearning()
  return raw.map((value) => {
    const row = learningObject(value)
    return {
      action: learningText(row['action']),
      reason: learningText(row['reason'] ?? ''),
      operator: learningText(row['operator_id'] ?? ''),
      at: learningText(row['created_at']),
    }
  })
}

function parseComment(raw: unknown) {
  const row = learningObject(raw)
  // 两个来源的评论、举报编号可能相同，严格按目标字段分流，拒绝含糊的对象。
  const source: CommentSource = 'course_id' in row ? 'course' : 'offering'
  if (
    source === 'course' &&
    ('offering_id' in row || 'teacher_name' in row || 'college_name' in row)
  )
    return invalidLearning()
  return {
    id: resourceId(row['id']),
    source,
    targetId: resourceId(source === 'course' ? row['course_id'] : row['offering_id']),
    course: learningText(row['course_name']),
    teacher: source === 'course' ? '' : learningText(row['teacher_name']),
    college: source === 'course' ? '' : learningText(row['college_name']),
    body: learningText(row['body']),
    status: enumCode(row['status'], commentStates),
    reason: learningText(row['reason'] ?? ''),
    version: learningInt(row['version'], 1),
    at: learningText(row['created_at']),
    publishedAt: row['published_at'] == null ? '' : learningText(row['published_at']),
    audit: parseAudit(row['audit'] ?? []),
  }
}

function parseCase(kind: QueueKind, raw: unknown) {
  const row = learningObject(raw)
  const comment = parseComment(kind === 'comments' ? row : row['comment'])
  const report =
    kind === 'comments'
      ? null
      : {
          status: enumCode(row['status'], reportStates),
          type: learningText(row['type_label'] || row['type_code']),
          description: learningText(row['description'] ?? ''),
          decision: learningText(row['decision'] ?? ''),
          reason: learningText(row['reason'] ?? ''),
        }
  return {
    id: resourceId(row['id']),
    version: learningInt(row['version'], 1),
    at: learningText(row['created_at']),
    source: comment.source,
    state: report ? reportStates[report.status] : commentStates[comment.status],
    reviewable: report ? report.status === 'open' : comment.status === 'pending',
    comment,
    report,
    // 关联案件可能随同一条评论一起结案，此时正文审计仍能还原实际处理人和时间。
    audit:
      report && Array.isArray(row['audit']) && row['audit'].length
        ? parseAudit(row['audit'])
        : comment.audit,
  }
}

export type LearningCommentCase = ReturnType<typeof parseCase>
export function createCommentGovernanceClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const request = createContentRequest(token, allowed, transport)
  async function detail(
    kind: QueueKind,
    target: CaseRef,
    signal: AbortSignal,
    init?: { body: DecisionInput; key: string },
  ) {
    const result = parseCase(
      kind,
      await request(
        'learning/' +
          (target.source === 'course' ? 'course-' : '') +
          kind +
          '/' +
          resourceId(target.id) +
          (init ? '/decision' : ''),
        signal,
        init ? learningWrite('POST', { ...init.body }, init.key) : {},
      ),
    )
    if (result.id !== target.id || result.source !== target.source) return invalidLearning()
    return result
  }
  return {
    async list(
      kind: QueueKind,
      source: SourceFilter,
      all: boolean,
      page: number,
      size: number,
      signal: AbortSignal,
      keyword = '',
    ) {
      const search = keyword.trim()
      if (Array.from(search).length > 50) throw new Error('关键词最多 50 个字符')
      // 可能包含评论原文，关键字仅随列表请求头发送，避免进入网址、浏览器历史及访问日志。
      const headers = new Headers()
      if (search) headers.set('X-Learning-Comment-Search', encodeURIComponent(search))
      const query = new URLSearchParams({
        status: all ? 'all' : kind === 'comments' ? 'pending' : 'open',
        page: String(page),
        limit: String(size),
      })
      // 全部对象由服务端统一排序和分页。授课体验保留原接口及旧链接。
      const prefix = source === 'offering' ? 'learning/' : 'learning/course-'
      if (source !== 'offering') query.set('source', source)
      const seen = new Set<string>()
      return learningPage(
        await request(prefix + kind + '?' + query.toString(), signal, { headers }),
        (row) => {
          const item = parseCase(kind, row)
          const key = item.source + ':' + item.id
          if ((source !== 'all' && item.source !== source) || seen.has(key))
            return invalidLearning()
          seen.add(key)
          return item
        },
      )
    },
    detail,
    async decide(
      kind: QueueKind,
      target: CaseRef,
      body: DecisionInput,
      key: string,
      signal: AbortSignal,
    ) {
      const result = await detail(kind, target, signal, { body, key })
      // 同键重试返回该对象的最新投影，已通过的评论可能又被作者撤回。
      if (result.version <= body.expected_version) return invalidLearning()
      return result
    },
  }
}
