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
  if (data['task_box_event_id'] != null && data['task_box_event_id'] !== '')
    result.task_box_event_id = reviewText(data['task_box_event_id'])
  if (data['kind'] !== undefined) result.kind = reviewText(data['kind'])
  if (data['content_version'] !== undefined)
    result.content_version = reviewVersion(data['content_version'])
  if (data['created_at']) result.created_at = reviewText(data['created_at'])
  if (data['event_name']) result.event_name = reviewText(data['event_name'])
  const stage = data['review_stage']
  if (stage) {
    if (stage !== 'processing' && stage !== 'media_pending' && stage !== 'delayed')
      throw new Error('处理阶段无效')
    result.review_stage = stage
  }
  return result
}
export function parseModerationCase(value: unknown): ModerationCase {
  const data = reviewRecord(value)
  // 进度记录即使从旧书签直达，也不可投影为可调阅案件。
  if (
    data['review_stage'] ||
    ['pending', 'processing', 'media_pending', 'delayed'].includes(reviewText(data['status']))
  )
    throw new Error('系统处理中，暂不可调阅')
  const result: ModerationCase = {
    id: reviewText(data['id']),
    version: reviewVersion(data['version']),
    status: reviewText(data['status']),
    content_version: reviewVersion(data['content_version']),
    body: reviewText(data['body']),
  }
  if (data['task_box_event_id'] != null && data['task_box_event_id'] !== '')
    result.task_box_event_id = reviewText(data['task_box_event_id'])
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
export function parseModerationPage(value: unknown) {
  const page = reviewPage(value, parseModerationSummary)
  const delayed = reviewRecord(value)['delayed_total']
  if (delayed !== undefined && delayed !== null) {
    if (
      typeof delayed !== 'number' ||
      !Number.isSafeInteger(delayed) ||
      delayed < 0 ||
      page.total === undefined ||
      delayed > page.total
    )
      throw new Error('处理延迟统计异常')
    page.delayed_total = delayed
  }
  return page
}
