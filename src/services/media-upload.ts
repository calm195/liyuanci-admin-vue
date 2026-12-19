import { record } from '@/types/admin'
import { ApiError } from './admin'
import { InvalidOperationReceipt, OperationConnectionError } from './operation-result'
import { createSessionTransport } from './session-transport'

const uploadHost =
  /^https:\/\/[a-z0-9][a-z0-9-]{0,49}-[0-9]{5,20}\.cos\.[a-z]{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.myqcloud\.com\/?$/u

type Connection = { token: string; allowed: () => boolean; transport?: typeof fetch }
type Upload = { target: string; file: File; key: string; value?: string }
type Transport = ReturnType<typeof createSessionTransport>
type Intent = { url: string; fields: Record<string, unknown>; ticket: string }
type Pending = {
  token: string
  target: string
  value: string | undefined
  method: string
  ticket?: string
  uncertain: boolean
  busy: boolean
}

// 按原文件和命令记录确认方式。未决上传离开页面后仍可核实，会话与命令输入不能串用。
const pending = new WeakMap<File, Map<string, Pending>>()

/** 工作区销毁原命令时同时释放该文件对应的直传票据。 */
export function forgetMediaUpload(file: File, key: string) {
  pending.get(file)?.delete(key)
}

export function mediaStagingFailure(status: number, code: string | undefined) {
  return (
    (status === 404 && code === 'MEDIA_UPLOAD_STAGING_MISSING') ||
    (status === 503 &&
      (code === 'MEDIA_UPLOAD_DIRECT_UNAVAILABLE' || code === 'MEDIA_UPLOAD_TICKET_EXPIRED'))
  )
}

export async function readMediaUploadError(response: Response) {
  const body: unknown = await response.json().catch(() => undefined)
  const envelope =
    record(body) &&
    body['code'] === response.status &&
    typeof body['message'] === 'string' &&
    typeof body['request_id'] === 'string' &&
    !!body['request_id']
  const code = envelope && typeof body['error_code'] === 'string' ? body['error_code'] : undefined
  return new ApiError(response.status, code, envelope)
}

function timeout(cause: unknown) {
  return record(cause) && cause['name'] === 'TimeoutError'
}

async function reserve(
  { request, guard }: Transport,
  upload: Upload,
  method: string,
  signal: AbortSignal,
): Promise<Intent | null> {
  const media = ['image/png', 'image/jpeg'].includes(upload.file.type)
    ? upload.file.type
    : 'application/octet-stream'
  let response: Response
  try {
    response = await request(
      '/api/v1/admin/media-upload-intents',
      AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      {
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
      },
    )
  } catch (cause) {
    guard(signal)
    if (cause instanceof OperationConnectionError || timeout(cause)) return null
    throw cause
  }
  if (response.status === 404) return null
  if (response.status !== 200) {
    const error = await readMediaUploadError(response)
    guard(signal)
    if (
      [408, 502, 504].includes(error.status) ||
      (error.status === 503 && error.serverErrorCode === 'MEDIA_UPLOAD_DIRECT_UNAVAILABLE')
    )
      return null
    throw error
  }
  const result: unknown = await response.json()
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
  return { url, fields, ticket }
}

async function uploadToCOS(
  transport: typeof fetch,
  intent: Intent,
  file: File,
  guard: Transport['guard'],
  signal: AbortSignal,
) {
  const form = new FormData()
  for (const [name, value] of Object.entries(intent.fields)) {
    if (typeof value !== 'string' || name === 'file') throw new Error('文件上传表单不符合约定')
    form.append(name, value)
  }
  // COS 要求 file 在表单最后，业务会话只用于同源预约和确认。
  form.append('file', file)
  let response: Response
  try {
    response = await transport(intent.url, {
      method: 'POST',
      body: form,
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch (cause) {
    guard(signal)
    // 跨域或超时的响应可能丢失，先检查该对象的正式回执。
    if (cause instanceof TypeError || timeout(cause)) return true
    throw cause
  }
  guard(signal)
  if (response.status === 429) throw new ApiError(429)
  return [200, 204, 408, 409].includes(response.status) || response.status >= 500
}

function confirmInit(method: string, fallback: RequestInit, ticket: string): RequestInit {
  const headers = new Headers(fallback.headers)
  headers.set('X-Media-Upload-Ticket', ticket)
  return { method, headers }
}

function stagingRejection(cause: unknown): cause is ApiError {
  return (
    cause instanceof ApiError &&
    cause.hasServerEnvelope &&
    mediaStagingFailure(cause.status, cause.serverErrorCode)
  )
}

function knownRejection(cause: unknown) {
  return (
    cause instanceof ApiError &&
    ([401, 403].includes(cause.status) ||
      (cause.hasServerEnvelope &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408))
  )
}

/** 先预约并尝试直传。结果不明时保留原票据和幂等键，直接核实同一次业务提交。 */
export async function uploadMedia<T>(
  connection: Connection,
  upload: Upload,
  signal: AbortSignal,
  fallback: RequestInit,
  complete: (init: RequestInit) => Promise<T>,
): Promise<T> {
  const transport = connection.transport ?? fetch
  const session = createSessionTransport(connection.token, connection.allowed, transport)
  session.guard(signal)
  const method = fallback.method ?? 'POST'
  const requests = pending.get(upload.file) ?? new Map<string, Pending>()
  const previous = requests.get(upload.key)
  const attempt: Pending =
    previous?.token === connection.token
      ? previous
      : {
          token: connection.token,
          target: upload.target,
          method,
          value: upload.value,
          busy: false,
          uncertain: false,
        }
  if (
    attempt.target !== upload.target ||
    attempt.method !== method ||
    attempt.value !== upload.value
  )
    throw new ApiError(409, 'IDEMPOTENCY_CONFLICT')
  if (attempt.busy) throw new InvalidOperationReceipt('原上传仍在核实，请稍后重试')
  pending.set(upload.file, requests)
  requests.set(upload.key, attempt)
  attempt.busy = true
  const resumed = attempt.uncertain
  try {
    // 服务器曾接受上传请求时，只用原文件和原键重放服务器路径。
    if (!attempt.uncertain) {
      const intent = await reserve(session, upload, method, signal)
      if (intent && (await uploadToCOS(transport, intent, upload.file, session.guard, signal)))
        attempt.ticket = intent.ticket
    }

    if (attempt.ticket !== undefined) {
      try {
        const result = await confirm(attempt.ticket)
        requests.delete(upload.key)
        return result
      } catch (cause) {
        session.guard(signal)
        if (!stagingRejection(cause)) throw cause
        if (attempt.uncertain) {
          // 旧确认未知时只续签同一暂存键，避免重传或改走服务器创建新动作。
          if (cause.serverErrorCode !== 'MEDIA_UPLOAD_TICKET_EXPIRED' || !resumed)
            throw new InvalidOperationReceipt('尚未核实原上传，请继续使用原操作核实')
          const renewed = await reserve(session, upload, method, signal)
          if (!renewed) throw new InvalidOperationReceipt('暂时无法续签原上传，请稍后核实')
          attempt.ticket = renewed.ticket
          try {
            const result = await confirm(renewed.ticket)
            requests.delete(upload.key)
            return result
          } catch (failure) {
            if (stagingRejection(failure))
              throw new InvalidOperationReceipt('尚未核实原上传，请继续使用原操作核实')
            throw failure
          }
        }
        delete attempt.ticket
      }
    }

    session.guard(signal)
    attempt.uncertain = true
    const result = await complete(fallback)
    requests.delete(upload.key)
    return result
  } catch (cause) {
    if (
      attempt.uncertain &&
      cause instanceof ApiError &&
      ((cause.status === 429 && (resumed || attempt.ticket !== undefined)) ||
        (cause.status < 500 && !knownRejection(cause)))
    )
      throw new InvalidOperationReceipt(
        cause.status === 429 ? '核实原上传的请求过于频繁，请稍后重试' : '未收到原上传的有效回执',
      )
    if (
      !attempt.uncertain ||
      (cause instanceof ApiError &&
        knownRejection(cause) &&
        (!resumed || [401, 403].includes(cause.status)))
    )
      requests.delete(upload.key)
    throw cause
  } finally {
    attempt.busy = false
  }

  async function confirm(ticket: string) {
    const init = confirmInit(method, fallback, ticket)
    try {
      return await complete(init)
    } catch (cause) {
      // 结构化的暂存错误来自业务处理前。其余 5xx、连接错误和回执损坏均须原样重放。
      if (
        cause instanceof ApiError &&
        (cause.status === 429 || stagingRejection(cause) || knownRejection(cause))
      )
        throw cause
      const rechecking = attempt.uncertain
      attempt.uncertain = true
      session.guard(signal)
      if (rechecking) throw cause
      return complete(init)
    }
  }
}
