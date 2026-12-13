import { computed, onBeforeUnmount, shallowReactive, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { readContentImage } from '@/services/content-images'
import type { GuideImageVariant, GuideSnapshot } from '@/services/guide-snapshot'
import { useAdminStore } from '@/stores/admin'

export type GuideImageState =
  { state: 'loading' | 'decoding' | 'failed' | 'missing' } | { state: 'ready'; url: string }

/** 每栏独立读取和解码，重复出现的同一资源共用本栏当前批次的结果。 */
export function useGuideSnapshotImages(
  snapshot: () => GuideSnapshot | null,
  missing: (id: string) => boolean,
  allowed: () => boolean,
  onMissing: (id: string) => void,
) {
  const admin = useAdminStore()
  const preview = shallowReactive(new Map<string, GuideImageState>())
  const original = shallowReactive(new Map<string, GuideImageState>())
  const urls = new Set<string>()
  let controller = new AbortController()

  function release(url: string) {
    if (urls.delete(url)) URL.revokeObjectURL(url)
  }
  function clear() {
    controller.abort()
    controller = new AbortController()
    for (const url of urls) release(url)
    preview.clear()
    original.clear()
  }

  async function load(id: string, variant: GuideImageVariant) {
    const current = controller
    const owner = admin.session
    const source = snapshot()
    const states = variant === 'preview' ? preview : original
    const previous = states.get(id)?.state
    if (!owner || !source || !allowed() || (previous && previous !== 'failed')) return
    const entry = source.images.find((image) => image.id === id)
    if (!entry?.available || missing(id)) {
      states.set(id, { state: 'missing' })
      return
    }
    const active = () =>
      controller === current && admin.session === owner && snapshot() === source && allowed()
    states.set(id, { state: 'loading' })
    let url = ''
    try {
      const blob = await readContentImage(entry[variant], owner.token, current.signal)
      if (!active()) return
      url = URL.createObjectURL(blob)
      urls.add(url)
      states.set(id, { state: 'decoding' })
      const image = new Image()
      image.src = url
      await image.decode()
      if (active()) states.set(id, { state: 'ready', url })
    } catch (cause) {
      if (url) release(url)
      if (!active()) return
      states.set(id, { state: 'failed' })
      if (cause instanceof ApiError) {
        if (cause.status === 401) admin.clear('会话已失效，请重新登录')
        else if (cause.status === 403) void admin.rejectAccess()
        else if (cause.status === 404) onMissing(id)
      }
    }
  }

  watch(
    [snapshot, allowed],
    ([source, permitted]) => {
      clear()
      if (!permitted || !source || source.blocks === null) return
      for (const id of source.imageIds) void load(id, 'preview')
    },
    { immediate: true, flush: 'sync' },
  )
  onBeforeUnmount(clear)

  const complete = computed(() => {
    const source = snapshot()
    return (
      allowed() &&
      source !== null &&
      source.blocks !== null &&
      source.validImages &&
      source.imageIds.every((id) => preview.get(id)?.state === 'ready')
    )
  })
  return { preview, original, load, complete }
}
