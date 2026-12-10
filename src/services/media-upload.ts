import { record } from '@/types/admin'
import { ApiError } from './admin'
import { createSessionTransport } from './session-transport'

const uploadHost =
  /^https:\/\/[a-z0-9][a-z0-9-]{0,49}-[0-9]{5,20}\.cos\.[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.myqcloud\.com\/?$/u

// 等待 COS 返回后交付原业务路由需要的请求选项，回执由调用者按原契约解析。
export async function directMediaRequest(
  connection: { token: string; allowed: () => boolean; transport?: typeof fetch },
  upload: { target: string; file: File; key: string; value?: string },
  signal: AbortSignal,
  fallback: RequestInit,
): Promise<RequestInit> {
  if (import.meta.env['VITE_MEDIA_DIRECT_UPLOAD'] !== 'true') return fallback
  const transport = connection.transport ?? fetch
  const { guard, request } = createSessionTransport(connection.token, connection.allowed, transport)
  const method = fallback.method ?? 'POST'
  const media = ['image/png', 'image/jpeg'].includes(upload.file.type)
    ? upload.file.type
    : 'application/octet-stream'
  const intent = await request('/api/v1/admin/media-upload-intents', signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': upload.key },
    body: JSON.stringify({
      target: upload.target,
      method,
      name: upload.file.name,
      size: upload.file.size,
      media,
      value: upload.value,
    }),
  })
  if (intent.status === 404) return fallback
  if (intent.status !== 200) throw new ApiError(intent.status)
  const result: unknown = await intent.json()
  guard(signal)
  if (!record(result) || result['code'] !== 0 || !record(result['data']))
    throw new Error('文件上传授权不符合约定')
  const { url, fields, ticket } = result['data']
  if (
    typeof url !== 'string' ||
    !uploadHost.test(url) ||
    !record(fields) ||
    typeof ticket !== 'string' ||
    !ticket
  )
    throw new Error('文件上传授权不符合约定')
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value !== 'string' || name === 'file') throw new Error('文件上传表单不符合约定')
    form.append(name, value)
  }
  // COS 要求 file 放在签名字段之后。跨域请求使用表单授权，且不附带业务会话。
  form.append('file', upload.file)
  const staged = await transport(url, {
    method: 'POST',
    body: form,
    signal,
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
  guard(signal)
  if (![200, 204, 409].includes(staged.status)) throw new Error('文件暂未上传成功，请重试')
  const headers = new Headers(fallback.headers)
  headers.set('X-Media-Upload-Ticket', ticket)
  return { method, headers }
}
