import type { CommentReview } from '@/types/comment-review'
import type { ContentImage } from '@/services/content-images'
import type { WordlistEvidence } from './wordlists'

export interface ModerationSummary {
  event_name?: string
  created_at?: string
  review_stage?: 'processing' | 'media_pending' | 'delayed'
  id: string
  version: number
  status: string
  task_box_event_id?: string
  kind?: string
  content_version?: number
}
export interface ModerationCase {
  task_box_event_id?: string
  kind?: string
  commentReview?: CommentReview
  images?: ContentImage[]
  title?: string
  reward_text?: string
  id: string
  version: number
  content_version: number
  body: string
  status: string
  school_related?: boolean
  wordlist_evidence?: WordlistEvidence
}
export interface CursorPage<T> {
  items: T[]
  next_cursor: string | null
  page?: number
  page_size?: number
  total?: number
  delayed_total?: number
}
export type ReviewDecision = (
  | { candidate_token: string; expected_content_version: number }
  | { candidate_token?: never; expected_content_version?: never }
) &
  (
    | { decision: 'approved'; expected_version: number }
    | {
        decision: 'rejected'
        expected_version: number
        reason: string
        revision_suggestion: string
      }
  )
export const businessOutcomes = [
  'published',
  'delivered',
  'cancelled',
  'privacy_review_required',
  'pending_review',
  'ready',
  'expired',
  'active',
  'accepted',
  'matching',
  'realized',
  'fulfilled',
  'withdrawn',
  'draft',
  'rejected',
  'pending_scan',
] as const
export type BusinessOutcome = (typeof businessOutcomes)[number]
export interface ModerationOutcome {
  content_decision: 'approved' | 'rejected'
  business_outcome: BusinessOutcome
  version: number
}
export interface ModerationFilters {
  status: 'human_required' | 'processing' | 'processed' | 'all' | 'approved' | 'rejected'
  kind:
    | ''
    | 'wish'
    | 'application'
    | 'message'
    | 'story'
    | 'wish_comment'
    | 'task_box_wish'
    | 'task_box_comment'
}

export interface ReviewPosition {
  status: ModerationFilters['status']
  page: number
  size: number
}

export interface ModerationClient {
  pendingCount(kind: 'task_box_wish' | 'task_box_comment', signal: AbortSignal): Promise<number>
  list(
    cursor: string | null,
    signal: AbortSignal,
    filters?: ModerationFilters,
    page?: number,
  ): Promise<CursorPage<ModerationSummary>>
  detail(id: string, signal: AbortSignal): Promise<ModerationCase>
  decide(
    id: string,
    input: ReviewDecision,
    key: string,
    signal: AbortSignal,
  ): Promise<ModerationOutcome>
}
