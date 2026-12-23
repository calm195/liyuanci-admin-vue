import { computed, ref, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { readShareImage } from '@/services/share-config'
import { useAdminStore } from '@/stores/admin'
import { art } from '@/utils/share-preview'
import type { ShareHero } from '@/types/share-config'
import { imageId } from '@/utils/share-config'

/** 离开当前素材、撤权或换号即撤销预览 URL，异步解码不能覆盖新图。 */
export function useShareImage(
  hero: () => ShareHero,
  revision: () => number | null,
  permitted: () => boolean,
) {
  const admin = useAdminStore()
  const owner = admin.session
  const url = ref(''),
    error = ref(false),
    loading = ref(false),
    attempt = ref(0)
  const allowed = () => !!owner && admin.session === owner && permitted()
  const source = computed(() => {
    const target = hero()
    return 'builtin' in target ? art[target.builtin] : url.value || art.pond
  })
  watch(
    [() => imageId(hero()), revision, allowed, attempt],
    async ([id, version, can], _, cleanup) => {
      url.value = ''
      error.value = false
      loading.value = false
      if (!owner || !can || !id) return
      const controller = new AbortController()
      const signal = controller.signal
      let temporary = ''
      cleanup(() => {
        controller.abort()
        if (temporary) URL.revokeObjectURL(temporary)
      })
      loading.value = true
      try {
        const blob = await readShareImage(id, version, owner.token, allowed, signal)
        if (signal.aborted || !allowed()) return
        temporary = URL.createObjectURL(blob)
        const preview = new Image()
        preview.src = temporary
        await preview.decode()
        if (!signal.aborted && allowed()) url.value = temporary
      } catch (cause) {
        if (signal.aborted || !allowed()) return
        error.value = true
        if (cause instanceof ApiError && cause.status === 401) admin.clear('登录已失效，请重新登录')
        if (cause instanceof ApiError && cause.status === 403) void admin.rejectAccess()
      } finally {
        if (!signal.aborted) loading.value = false
      }
    },
    { immediate: true, flush: 'sync' },
  )
  return { source, error, loading, retry: () => attempt.value++ }
}
