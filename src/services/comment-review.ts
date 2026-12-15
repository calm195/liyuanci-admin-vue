import type { CommentReview } from '@/types/comment-review'
import { InvalidOperationReceipt } from './operation-result'

export const commentHeaders = { 'X-Comment-Experience-Version': '1' }
export const commentFields = [
  'requires_nickname_review',
  'processing_status',
  'nickname_result',
  'candidate_token',
]
export function candidateToken(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('署名核对凭据缺失')
  return value
}

/** 缺失与明确无昵称不同。失败不保留任何候选信息，也不影响独立危机处置。 */
export function parseCommentReview(data: Record<string, unknown>): CommentReview {
  const requires = data['requires_nickname_review']
  const result = data['nickname_result']
  const nickname = data['profile_nickname']
  const token = data['candidate_token']
  if (data['processing_status'] === 'ready') {
    if (requires === false && result === 'absent' && nickname === undefined && token === undefined)
      return { state: 'absent' }
    if (
      requires === true &&
      (result === 'masked' || result === 'unchanged') &&
      typeof nickname === 'string' &&
      nickname.trim() &&
      [...nickname].length <= 40 &&
      !/[\uD800-\uDFFF]/u.test(nickname) &&
      typeof token === 'string' &&
      token.trim()
    )
      return { state: result, nickname, token }
  }
  return { state: 'blocked' }
}

export function checkDecisionReceipt(
  command: { decision: string; expected_version: number; candidate_token?: string },
  outcome: { content_decision: string; version: number },
) {
  if (
    command.decision !== outcome.content_decision ||
    (command.candidate_token !== undefined && outcome.version <= command.expected_version)
  )
    throw new InvalidOperationReceipt('回执与审核决定不一致')
}
