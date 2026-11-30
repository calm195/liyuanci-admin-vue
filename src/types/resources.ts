import type { MaterialKind } from './learning'
import type { Role } from './admin'
export const resourceRoles: readonly Role[] = ['review_operator', 'super_admin']
export const resourceStatuses = ['draft', 'published', 'offline'] as const
export type ResourceStatus = (typeof resourceStatuses)[number]
export interface ResourceCategory {
  is_course?: boolean
  id: string
  name: string
}

export interface AdminResourceCategory extends ResourceCategory {
  sort_order: number
  enabled: boolean
  version: number
  created_at: string
  updated_at: string
}
export interface FeedbackSummary {
  content_version: number
  valid: number
  link_invalid: number
  outdated: number
  incomplete: number
  total: number
}
export interface ResourceBinding {
  course_id?: string | null
  offering_id?: string | null
  kind?: MaterialKind | null
}
export interface ResourceBase extends ResourceBinding {
  course_name?: string | null
  teacher_name?: string | null
  college_name?: string | null
  id: string
  title: string
  category: ResourceCategory
  version: number
  content_version: number
  status: ResourceStatus
  created_at: string
  updated_at: string
  published_at: string | null
  visibility_blocked: boolean
  feedback_summary: FeedbackSummary
  allowed_actions: ('update' | 'publish' | 'offline')[]
}
export interface ResourceSummary extends ResourceBase {
  description_excerpt: string
}
export interface ResourceFile {
  id: string
  name: string
  content_type: string
  size: number
}
export interface ResourceDetail extends ResourceBase {
  description: string
  download_url: string
  extraction_code: string | null
  file?: ResourceFile | null
}
export interface ResourceInput extends ResourceBinding {
  title: string
  category_id: string
  description: string
  download_url?: string
  extraction_code?: string | null
  file_id?: string
}
export interface CategoryInput {
  name: string
  sort_order: number
  enabled: boolean
}
export interface ResourceFilters {
  q: string
  category_id: string
  status: '' | ResourceStatus
  limit: number
}
export interface ResourcePage<T> {
  items: T[]
  next_cursor: string | null
  page?: number
  page_size?: number
  total?: number
}
export interface ResourcesClient {
  upload(file: File, key: string, signal: AbortSignal): Promise<ResourceFile>
  list(
    filters: ResourceFilters,
    cursor: string | null,
    signal: AbortSignal,
    page?: number,
  ): Promise<ResourcePage<ResourceSummary>>
  detail(id: string, signal: AbortSignal): Promise<ResourceDetail>
  create(input: ResourceInput, key: string, signal: AbortSignal): Promise<ResourceDetail>
  update(
    id: string,
    input: ResourceInput & { expected_version: number },
    key: string,
    signal: AbortSignal,
  ): Promise<ResourceDetail>
  publish(id: string, version: number, key: string, signal: AbortSignal): Promise<ResourceDetail>
  offline(
    id: string,
    version: number,
    reason: string,
    key: string,
    signal: AbortSignal,
  ): Promise<ResourceDetail>
  categories(
    enabled: boolean | null,
    cursor: string | null,
    signal: AbortSignal,
    limit?: number,
    page?: number,
  ): Promise<ResourcePage<AdminResourceCategory>>
  category(id: string, signal: AbortSignal): Promise<AdminResourceCategory>
  createCategory(
    input: Pick<CategoryInput, 'name' | 'sort_order'>,
    key: string,
    signal: AbortSignal,
  ): Promise<AdminResourceCategory>
  updateCategory(
    id: string,
    input: CategoryInput & { expected_version: number },
    key: string,
    signal: AbortSignal,
  ): Promise<AdminResourceCategory>
}
