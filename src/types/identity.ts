export interface IdentitySummary {
  id: string
  version: number
  status: string
}
export type IdentityListView = 'pending' | 'history'
export interface IdentityListFilters {
  name: string
  student_number: string
  decision: 'all' | 'approved' | 'rejected'
  sort_by: 'created_at' | 'reviewed_at'
  sort_order: 'asc' | 'desc'
}
export interface IdentityListItem {
  id: string
  name: string
  student_number: string
  status: 'pending' | 'approved' | 'rejected'
  reviewed_at: string | null
  created_at?: string
}
export interface IdentityHistory extends IdentitySummary {
  status: 'approved' | 'rejected'
  name: string
  student_number: string
  created_at: string
  reviewed_at: string | null
  reviewer_id: string | null
  reason: string | null
  revision_suggestion: string | null
}
export interface IdentityPage {
  items: IdentityListItem[]
  next_cursor: string | null
  page?: number
  page_size?: number
  total?: number
}
export interface IdentityCase extends IdentitySummary {
  name: string
  student_number: string
  asset_id: string
}
export type IdentityDecision =
  | { decision: 'approved'; expected_version: number }
  | {
      decision: 'rejected'
      expected_version: number
      reason: string
      revision_suggestion: string
    }
export interface IdentityReceipt {
  request_id: string
  version: number
  status: 'pending' | 'approved' | 'rejected'
  reason?: string
  revision_suggestion?: string
}
export interface IdentityReviewClient {
  list(
    cursor: string | null,
    signal: AbortSignal,
    view: IdentityListView,
    page?: number,
    filters?: IdentityListFilters,
  ): Promise<IdentityPage>
  detail(id: string, signal: AbortSignal): Promise<IdentityCase>
  history(id: string, signal: AbortSignal): Promise<IdentityHistory>
  card(id: string, signal: AbortSignal): Promise<Blob>
  decide(
    id: string,
    input: IdentityDecision,
    key: string,
    signal: AbortSignal,
  ): Promise<IdentityReceipt>
}
