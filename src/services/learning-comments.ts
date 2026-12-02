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
  return {
    id: resourceId(row['id']),
    offering: resourceId(row['offering_id']),
    course: learningText(row['course_name']),
    teacher: learningText(row['teacher_name']),
    college: learningText(row['college_name']),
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
    id: string,
    signal: AbortSignal,
    init?: { body: DecisionInput; key: string },
  ) {
    const result = parseCase(
      kind,
      await request(
        'learning/' + kind + '/' + resourceId(id) + (init ? '/decision' : ''),
        signal,
        init ? learningWrite('POST', { ...init.body }, init.key) : {},
      ),
    )
    if (result.id !== id) return invalidLearning()
    return result
  }
  return {
    async list(kind: QueueKind, all: boolean, page: number, size: number, signal: AbortSignal) {
      const query = new URLSearchParams({
        status: all ? 'all' : kind === 'comments' ? 'pending' : 'open',
        page: String(page),
        limit: String(size),
      })
      return learningPage(
        await request('learning/' + kind + '?' + query.toString(), signal),
        (row) => parseCase(kind, row),
      )
    },
    detail,
    async decide(
      kind: QueueKind,
      id: string,
      body: DecisionInput,
      key: string,
      signal: AbortSignal,
    ) {
      const result = await detail(kind, id, signal, { body, key })
      // 同键重试返回该对象的最新投影，已通过的评论可能又被作者撤回。
      if (result.version <= body.expected_version) return invalidLearning()
      return result
    },
  }
}
