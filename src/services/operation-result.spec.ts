import { expect, it } from 'vitest'
import { ApiError } from './admin'
import {
  describeUnconfirmedOperation,
  InvalidOperationReceipt,
  OperationConnectionError,
} from './operation-result'

it.each([
  [new DOMException('本机路径不要外露', 'TimeoutError'), '回复超时'],
  [new OperationConnectionError(new TypeError('本机路径不要外露')), '连接异常'],
  [new ApiError(429), '请求过于频繁'],
  [new ApiError(503), '服务暂时不可用'],
  [new InvalidOperationReceipt('本机路径不要外露'), '完整回执'],
  [new Error('本机路径不要外露'), '有效回复'],
])('区分待核实原因且不显示内部错误：%s', (cause, expected) => {
  const message = describeUnconfirmedOperation(cause, '审核报名')
  expect(message).toContain('审核报名')
  expect(message).toContain(expected)
  expect(message).toContain('核实')
  expect(message).not.toContain('本机路径')
})
