import { ApiError } from './admin'
import { validateAdminPath } from './admin-path'
import { OperationConnectionError } from './operation-result'

/** 统一后台 Bearer 的传输边界；具体状态码、响应头和正文仍由所属协议校验。 */
export function createSessionTransport(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch,
) {
  function guard(signal: AbortSignal) {
    signal.throwIfAborted()
    if (!token.trim()) throw new ApiError(401)
    if (!allowed()) throw new ApiError(403)
  }
  async function request(url: string, signal: AbortSignal, init: RequestInit = {}) {
    guard(signal)
    validateAdminPath(url, true)
    const headers = new Headers(init.headers)
    headers.set('Authorization', `Bearer ${token}`)
    let response: Response
    try {
      response = await transport(url, {
        ...init,
        headers,
        signal,
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
      })
    } catch (cause) {
      signal.throwIfAborted()
      if (cause instanceof TypeError) throw new OperationConnectionError(cause)
      throw cause
    }
    guard(signal)
    return response
  }
  // 调用方读取 json、text 或 blob 后仍须 guard，覆盖读取正文期间的撤权和取消。
  return { guard, request }
}
