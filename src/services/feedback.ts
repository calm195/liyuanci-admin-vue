import { ApiError } from './admin'
import { parseNumberedPage } from './numbered-page'
import { createSessionTransport } from './session-transport'
import { record } from '@/types/admin'

export type FeedbackStatus = 'pending' | 'resolved'
export interface FeedbackSummary {
  id: string
  status: FeedbackStatus
  version: number
  summary: string
  created_at: string
  resolved_at: string | null
  resolved_by: string | null
}
export interface FeedbackDetail extends FeedbackSummary {
  body: string
  reply: string | null
}

function invalid(): never {
  throw new Error('反馈响应不符合约定')
}
function text(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) return invalid()
  return value
}
function timestamp(value: unknown) {
  const result = text(value)
  if (!Number.isFinite(Date.parse(result))) return invalid()
  return result
}
function summary(value: unknown): FeedbackSummary {
  if (!record(value)) return invalid()
  const status = value['status']
  const version = value['version']
  if (
    (status !== 'pending' && status !== 'resolved') ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    return invalid()
  if (status === 'pending' && (value['resolved_at'] != null || value['resolved_by'] != null))
    return invalid()
  return {
    id: text(value['id']),
    status,
    version,
    summary: text(value['summary']),
    created_at: timestamp(value['created_at']),
    resolved_at: status === 'resolved' ? timestamp(value['resolved_at']) : null,
    resolved_by: status === 'resolved' ? text(value['resolved_by']) : null,
  }
}

export function createFeedbackClient(token: string, allowed: () => boolean) {
  const { request, guard } = createSessionTransport(token, allowed, fetch)
  const base = '/api/v1/admin/feedback'
  async function data(url: string, signal: AbortSignal, init?: RequestInit) {
    const response = await request(url, signal, init)
    if (response.status !== 200) throw new ApiError(response.status)
    const value: unknown = await response.json()
    guard(signal)
    if (
      !record(value) ||
      value['code'] !== 0 ||
      typeof value['message'] !== 'string' ||
      typeof value['request_id'] !== 'string'
    )
      return invalid()
    return value['data']
  }
  async function detail(
    id: string,
    signal: AbortSignal,
    init?: RequestInit,
  ): Promise<FeedbackDetail> {
    const suffix = init ? '/resolve' : ''
    const value = await data(`${base}/${encodeURIComponent(id)}${suffix}`, signal, init)
    if (!record(value)) return invalid()
    const item = summary(value)
    if (item.id !== id || (init && item.status !== 'resolved')) return invalid()
    if (item.status === 'pending' && value['reply'] != null) return invalid()
    return {
      ...item,
      body: text(value['body']),
      reply: item.status === 'resolved' ? text(value['reply']) : null,
    }
  }
  return {
    async list(status: FeedbackStatus, page: number, limit: number, signal: AbortSignal) {
      const query = new URLSearchParams({ status, page: String(page), limit: String(limit) })
      const value = await data(`${base}?${query}`, signal)
      if (!record(value) || !Array.isArray(value['items'])) return invalid()
      const items = value['items'].map((item: unknown) => summary(item))
      if (
        items.some((item) => item.status !== status) ||
        new Set(items.map((item) => item.id)).size !== items.length
      )
        return invalid()
      const paging = parseNumberedPage({ ...value, page_size: value['limit'] }, items.length, null)
      if (paging.page === undefined || paging.page_size !== limit || paging.total === undefined)
        return invalid()
      return { items, page: paging.page, total: paging.total }
    },
    detail,
    resolve(id: string, reply: string, version: number, key: string, signal: AbortSignal) {
      return detail(id, signal, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
        body: JSON.stringify({ reply, expected_version: version }),
      })
    },
  }
}
