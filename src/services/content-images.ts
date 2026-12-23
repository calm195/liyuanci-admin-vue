import { reviewRecord, reviewText } from './review-boundary'
import { ApiError } from './admin'
import { taskBoxHeaders } from './task-box-version'
import { isTaskBoxImage, validateImagePath } from './admin-path'

export interface ContentImage {
  id: string
  url: string
  position: number
  scan_state: string
  originalUrl?: string
}

/** 读取已授权的同源图片。调用方在使用结果前仍需检查当前会话和读取批次。 */
export async function readContentImage(url: string, token: string, signal: AbortSignal) {
  signal.throwIfAborted()
  validateImagePath(url)
  const response = await globalThis.fetch(url, {
    headers: { ...(isTaskBoxImage(url) ? taskBoxHeaders : {}), Authorization: `Bearer ${token}` },
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  signal.throwIfAborted()
  if (!response.ok) throw new ApiError(response.status)
  const blob = await response.blob()
  signal.throwIfAborted()
  if (!['image/png', 'image/jpeg'].includes(blob.type) || !blob.size || blob.size > 4 * 1024 * 1024)
    throw new Error('图片格式或大小异常')
  return blob
}

/** 图片仅接受服务端授权的同源路径或 HTTPS 地址。 */
export function parseContentImages(value: unknown): ContentImage[] {
  if (!Array.isArray(value) || value.length > 3) throw new Error('图片列表格式异常')
  return value.map((item) => {
    const row = reviewRecord(item)
    const url = reviewText(row['url'])
    if (!url.startsWith('/api/v1/') && !/^https:\/\/[^\s]+$/u.test(url))
      throw new Error('图片地址格式异常')
    const position = row['position']
    if (
      typeof position !== 'number' ||
      !Number.isSafeInteger(position) ||
      position < 0 ||
      position > 2
    )
      throw new Error('图片顺序格式异常')
    return {
      id: reviewText(row['id']),
      url,
      position,
      scan_state: reviewText(row['scan_state']),
    }
  })
}
