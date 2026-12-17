import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import { ElMessageBox } from 'element-plus'
import { confirmDiscardChanges } from './confirmDiscardChanges'
afterEach(() => ElMessageBox.close())
it('明确提供继续编辑与放弃修改，取消返回保留结果', async () => {
  const result = confirmDiscardChanges('示例输入尚未保存。')
  await flushPromises()
  const dialog = document.querySelector('[role="dialog"]')
  expect(dialog?.textContent).toContain('示例输入尚未保存')
  const buttons = [...(dialog?.querySelectorAll('button') ?? [])]
  const cancel = buttons.find((button) => button.textContent?.trim() === '继续编辑')
  expect(buttons.some((button) => button.textContent?.trim() === '放弃修改')).toBe(true)
  expect(cancel).toBeDefined()
  cancel?.click()
  expect(await result).toBe(false)
})
it('重复切换不覆盖首个动作，明确放弃只提交一次', async () => {
  const initial = confirmDiscardChanges('原始操作')
  await expect(confirmDiscardChanges('第二次操作')).resolves.toBe(false)
  await flushPromises()
  const dialog = Array.from(document.querySelectorAll('.discard-changes-dialog')).at(-1)
  expect(dialog?.textContent).toContain('原始操作')
  expect(dialog?.textContent).not.toContain('第二次操作')
  dialog?.querySelector<HTMLButtonElement>('.discard-confirm')?.click()
  await expect(initial).resolves.toBe(true)
})
it('锚点变化不关闭确认，继续编辑后其他表单能正常请求放弃', async () => {
  const first = confirmDiscardChanges('第一份草稿')
  await flushPromises()
  globalThis.dispatchEvent(new HashChangeEvent('hashchange'))
  await flushPromises()
  const active = [...document.querySelectorAll('.discard-changes-dialog')].at(-1)
  expect(active?.textContent).toContain('第一份草稿')
  active?.querySelector<HTMLButtonElement>('.discard-continue')?.click()
  await expect(first).resolves.toBe(false)
  const next = confirmDiscardChanges('第二份草稿')
  await flushPromises()
  const dialog = [...document.querySelectorAll('.discard-changes-dialog')].at(-1)
  expect(dialog?.textContent).toContain('第二份草稿')
  dialog?.querySelector<HTMLButtonElement>('.discard-confirm')?.click()
  await expect(next).resolves.toBe(true)
})
