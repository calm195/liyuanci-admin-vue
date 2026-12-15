import type { CommentReview } from '@/types/comment-review'

export function reviewReady(review: CommentReview | undefined) {
  return review !== undefined && review.state !== 'blocked'
}
export function reviewProof(review: CommentReview | undefined, version: number) {
  if (review && 'token' in review)
    return { candidate_token: review.token, expected_content_version: version }
  return {}
}
