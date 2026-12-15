import { commentFields, parseCommentReview } from './comment-review'
import { parseContentImages } from './content-images'
import { parseWordlistEvidence } from './wordlists'
import { reviewPage, reviewRecord, reviewText, reviewVersion } from './review-boundary'
import { businessOutcomes } from '@/types/moderation'
import type { ModerationCase, ModerationOutcome, ModerationSummary } from '@/types/moderation'

export function parseModerationSummary(value: unknown): ModerationSummary {
  const data = reviewRecord(value)
  const result: ModerationSummary = {
    id: reviewText(data['id']),
    version: reviewVersion(data['version']),
    status: reviewText(data['status']),
  }
  if (data['kind'] !== undefined) result.kind = reviewText(data['kind'])
  if (data['content_version'] !== undefined)
    result.content_version = reviewVersion(data['content_version'])
  return result
}
export function parseModerationCase(value: unknown): ModerationCase {
  const data = reviewRecord(value)
  const result: ModerationCase = {
    id: reviewText(data['id']),
    version: reviewVersion(data['version']),
    status: reviewText(data['status']),
    content_version: reviewVersion(data['content_version']),
    body: reviewText(data['body']),
  }
  if (data['kind'] !== undefined) result.kind = reviewText(data['kind'])
  if (result.kind === 'wish_comment') result.commentReview = parseCommentReview(data)
  else if (commentFields.some((key) => key in data) || 'profile_nickname' in data)
    throw new Error('署名与案件类型不匹配')
  if (data['images'] !== undefined) result.images = parseContentImages(data['images'])
  if (data['wordlist_evidence'] !== undefined)
    result.wordlist_evidence = parseWordlistEvidence(data['wordlist_evidence'])
  if (data['title'] !== undefined) result.title = reviewText(data['title'])
  if (data['reward_text'] !== undefined) result.reward_text = reviewText(data['reward_text'])
  if (data['school_related'] !== undefined) {
    if (typeof data['school_related'] !== 'boolean') throw new Error('涉校标记格式异常')
    result.school_related = data['school_related']
  }
  return result
}
export function parseModerationOutcome(value: unknown): ModerationOutcome {
  const data = reviewRecord(value)
  const decision = data['content_decision']
  const outcome = businessOutcomes.find((item) => item === data['business_outcome'])
  if ((decision !== 'approved' && decision !== 'rejected') || !outcome)
    throw new Error('审核结果格式异常')
  return {
    content_decision: decision,
    business_outcome: outcome,
    version: reviewVersion(data['version']),
  }
}
export const parseModerationPage = (value: unknown) => reviewPage(value, parseModerationSummary)
