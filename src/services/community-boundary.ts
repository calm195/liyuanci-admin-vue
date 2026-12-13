import { validateImagePath } from './admin-path'
import { InvalidOperationReceipt } from './operation-result'
import { reviewRecord, reviewText, reviewVersion } from './review-boundary'

export { reviewRecord as object, reviewText as nonempty, reviewVersion as version }

function invalid(): never {
  throw new InvalidOperationReceipt('社区运营响应格式不符合契约')
}

export function text(value: unknown) {
  return typeof value === 'string' ? value : invalid()
}

export function bool(value: unknown) {
  return typeof value === 'boolean' ? value : invalid()
}

export function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : invalid()
}

export function dateTime(value: unknown) {
  const date = reviewText(value)
  return Number.isFinite(Date.parse(date)) ? date : invalid()
}

export function oneOf<T extends string>(value: unknown, values: readonly T[]) {
  return values.find((item) => item === value) ?? invalid()
}

export function mediaUrl(value: unknown) {
  const url = reviewText(value)
  if (url.startsWith('/api/v1/')) validateImagePath(url)
  else if (!/^https:\/\/[^\s]+$/u.test(url)) return invalid()
  return url
}

export function listOf<T>(value: unknown, parse: (item: unknown) => T) {
  return Array.isArray(value) ? value.map(parse) : invalid()
}

export function pageOf<T>(value: unknown, parse: (item: unknown) => T) {
  const row = reviewRecord(value)
  return {
    items: listOf(row['items'], parse),
    next: row['next_cursor'] == null ? null : reviewText(row['next_cursor']),
  }
}

export function segment(value: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(value)) throw new Error('资源标识不符合契约')
  return value
}

export function pagePath(
  path: string,
  cursor: string | null,
  filters: Record<string, string> = {},
) {
  const query = new URLSearchParams({ ...filters, limit: '20' })
  if (cursor !== null) query.set('cursor', cursor)
  return `${path}?${query}`
}

export function command(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body: object,
  key: string,
): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(body),
  }
}
