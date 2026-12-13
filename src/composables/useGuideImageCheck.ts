import { computed, ref, watch } from 'vue'

/** 图片不可读时先验证整个对象，确认同版后按原位置标记该图。 */
export function useGuideImageCheck(reload: () => void, canReload: () => boolean) {
  const phase = ref<'idle' | 'queued' | 'loading' | 'failed'>('idle')
  const blocked = computed(() => phase.value !== 'idle')
  const unavailable = new Map<string, Set<string>>()

  function missing(scope: string, id: string) {
    return unavailable.get(scope)?.has(id) === true
  }
  function mark(scope: string, id: string) {
    const images = unavailable.get(scope) ?? new Set<string>()
    images.add(id)
    unavailable.set(scope, images)
    phase.value = 'queued'
  }
  function request(retryImages = false) {
    if (retryImages) unavailable.clear()
    phase.value = 'queued'
  }
  function resolved() {
    phase.value = 'idle'
  }
  function failed() {
    phase.value = 'failed'
  }
  function reset() {
    unavailable.clear()
    resolved()
  }
  watch(
    () => phase.value === 'queued' && canReload(),
    (ready) => {
      if (!ready) return
      phase.value = 'loading'
      reload()
    },
    { flush: 'post' },
  )
  return { phase, blocked, missing, mark, request, resolved, failed, reset }
}
