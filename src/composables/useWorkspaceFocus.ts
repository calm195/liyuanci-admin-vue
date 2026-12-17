import { onBeforeUnmount, onMounted } from 'vue'

let lastField: WeakRef<HTMLElement> | undefined

/** 站内确认可能由工具栏按钮或侧栏触发，继续编辑时优先回到原表单，保留选区和滚动位置。 */
export function editFocusTarget() {
  const active = document.activeElement
  const field = lastField?.deref()
  const dialog = active?.closest('[role="dialog"]')
  if (field?.isConnected && !field.matches(':disabled') && (!dialog || dialog.contains(field)))
    return field
  return active instanceof HTMLElement ? active : undefined
}

/** 弹窗渲染在工作区外，输入方式要在同一文档内统一判断。 */
export function useWorkspaceFocus() {
  function pointer() {
    document.documentElement.dataset['inputMode'] = 'pointer'
  }
  function keyboard(event: KeyboardEvent) {
    // 自定义原生下拉也会冒泡 Esc，先由浏览器收起选项，避免连带关闭外层抽屉。
    if (
      event.key === 'Escape' &&
      event.target instanceof Element &&
      (event.target instanceof HTMLOptionElement ||
        (event.target instanceof HTMLSelectElement &&
          globalThis.CSS?.supports('selector(:open)') &&
          event.target.matches(':open')))
    ) {
      event.stopPropagation()
      return
    }
    if (
      event.key === 'Tab' ||
      event.key.startsWith('Arrow') ||
      event.key === 'Home' ||
      event.key === 'End'
    )
      document.documentElement.dataset['inputMode'] = 'keyboard'
  }
  function remember(event: FocusEvent) {
    const target = event.target
    if (
      target instanceof HTMLElement &&
      target.matches('input, textarea, select, [contenteditable="true"]')
    )
      lastField = new WeakRef(target)
  }
  onMounted(() => {
    document.addEventListener('pointerdown', pointer, true)
    document.addEventListener('keydown', keyboard, true)
    document.addEventListener('focusin', remember, true)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', pointer, true)
    document.removeEventListener('keydown', keyboard, true)
    document.removeEventListener('focusin', remember, true)
    delete document.documentElement.dataset['inputMode']
    lastField = undefined
  })
}
