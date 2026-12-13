import { ApiError } from './admin'

export class InvalidOperationReceipt extends Error {
  constructor(message = '收到的操作回执不完整') {
    super(message)
  }
}

export class OperationConnectionError extends Error {
  constructor(cause: unknown) {
    super('请求连接未完成', { cause })
  }
}

/** 只说明已知原因。发送后的异常仍需核实原操作。 */
export function describeUnconfirmedOperation(cause: unknown, action: string): string {
  if (
    (typeof cause === 'object' &&
      cause !== null &&
      'name' in cause &&
      cause.name === 'TimeoutError') ||
    (cause instanceof ApiError && [408, 504].includes(cause.status))
  )
    return `等待「${action}」的回复超时，操作可能已生效。请先核实本次操作。`
  if (cause instanceof OperationConnectionError)
    return `「${action}」时连接异常，操作可能已生效。连接恢复后请核实本次操作。`
  if (cause instanceof ApiError) {
    if (cause.status === 429) return `请求过于频繁，暂时无法核实「${action}」。请稍后再次核实。`
    if (cause.status >= 500)
      return `服务暂时不可用，无法确认「${action}」是否生效。请稍后核实本次操作。`
  }
  if (cause instanceof InvalidOperationReceipt || cause instanceof SyntaxError)
    return `未收到「${action}」的完整回执。请核实本次操作。`
  return `未收到「${action}」的有效回复。请核实本次操作。`
}
