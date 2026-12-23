import { onBeforeUnmount, onMounted, watch } from 'vue'

/** 只在可见页面后台更新，跳过编辑、分页和已有在途操作。 */
export function useAutomaticRefresh(
  task: () => unknown,
  enabled: () => boolean,
  failed?: () => boolean,
) {
  let awaiting = false
  let timer: ReturnType<typeof setInterval> | undefined
  async function refresh() {
    if (
      awaiting ||
      globalThis.navigator.onLine === false ||
      globalThis.document.visibilityState === 'hidden' ||
      !enabled()
    )
      return
    awaiting = true
    try {
      await task()
    } catch {
      // 工作区负责展示读取错误，后台回调不能产生未处理的拒绝。
    } finally {
      awaiting = false
      if (failed && !failed()) clearRetries()
    }
  }
  // 工作区将错误暂时清空再发起读请求。连续失败沿用同一轮退避，
  // 两次补读后仅保留常规轮询，避免在网络不可用时反复重置短定时器。
  const retries: ReturnType<typeof setTimeout>[] = []
  function clearRetries() {
    for (const retry of retries) clearTimeout(retry)
    retries.length = 0
  }
  if (failed)
    watch(failed, (error) => {
      if (error && !retries.length) {
        for (const delay of [3000, 12000])
          retries.push(
            setTimeout(() => {
              if (failed()) void refresh()
            }, delay),
          )
      }
    })
  function onFocus() {
    void refresh()
  }
  onMounted(() => {
    globalThis.addEventListener('focus', onFocus)
    globalThis.addEventListener('online', onFocus)
    globalThis.document.addEventListener('visibilitychange', onFocus)
    timer = setInterval(() => void refresh(), 30000)
  })
  onBeforeUnmount(() => {
    clearRetries()
    clearInterval(timer)
    globalThis.removeEventListener('focus', onFocus)
    globalThis.removeEventListener('online', onFocus)
    globalThis.document.removeEventListener('visibilitychange', onFocus)
  })
}
