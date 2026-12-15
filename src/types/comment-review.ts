/** 只有处理、字段和凭据均已核对的候选才能进入展示与决定流程。 */
export type CommentReview =
  | { state: 'blocked' }
  | { state: 'absent' }
  | { state: 'masked' | 'unchanged'; nickname: string; token: string }
