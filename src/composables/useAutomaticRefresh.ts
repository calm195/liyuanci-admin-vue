import { onBeforeUnmount, onMounted } from 'vue'

/** 只在可见页面后台更新，跳过编辑、分页和已有在途操作。 */
export function useAutomaticRefresh(task: () => unknown, enabled: () => boolean) {
  let awaiting = false
  let timer: ReturnType<typeof setInterval> | undefined
  async function refresh() {
    if (awaiting || globalThis.document.visibilityState === 'hidden' || !enabled()) return
    awaiting = true
    try {
      await task()
    } catch {
      // 工作区负责展示读取错误，后台回调不能产生未处理的拒绝。
    } finally {
      awaiting = false
    }
  }
  function onFocus() {
    void refresh()
  }
  onMounted(() => {
    globalThis.addEventListener('focus', onFocus)
    timer = setInterval(() => void refresh(), 30000)
  })
  onBeforeUnmount(() => {
    clearInterval(timer)
    globalThis.removeEventListener('focus', onFocus)
  })
}
