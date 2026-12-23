import { createSessionTransport } from './session-transport'
import { ApiError } from './admin'
import { InvalidOperationReceipt } from './operation-result'
import { record } from '@/types/admin'

/** 内容管理和治理请求共用当前后台会话及标准封装，取消或撤权后丢弃响应。 */
export function createContentRequest(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch,
  checkSuccess?: (response: Response) => void,
) {
  const { guard, request: send } = createSessionTransport(token, allowed, transport)
  return async (path: string, signal: AbortSignal, init: RequestInit = {}, status = 200) => {
    const response = await send(`/api/v1/admin/${path}`, signal, init)
    if (response.status !== status) {
      let body: unknown
      if (response.headers.get('Content-Type')?.includes('application/json'))
        body = await response.json().catch(() => undefined)
      guard(signal)
      const code =
        record(body) && typeof body['error_code'] === 'string' ? body['error_code'] : undefined
      const hasServerEnvelope =
        record(body) &&
        body['code'] === response.status &&
        typeof body['message'] === 'string' &&
        typeof body['request_id'] === 'string' &&
        !!body['request_id']
      const field =
        record(body) &&
        typeof body['field'] === 'string' &&
        /^[a-z0-9._]{1,64}$/u.test(body['field'])
          ? body['field']
          : undefined
      throw new ApiError(response.status, code, hasServerEnvelope, field)
    }
    checkSuccess?.(response)
    const value: unknown = await response.json()
    guard(signal)
    if (
      !record(value) ||
      value['code'] !== 0 ||
      typeof value['message'] !== 'string' ||
      typeof value['request_id'] !== 'string' ||
      !('data' in value)
    )
      throw new InvalidOperationReceipt('内容管理响应封装不符合契约')
    return value['data']
  }
}
