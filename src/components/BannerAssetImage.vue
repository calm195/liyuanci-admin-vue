<script setup lang="ts">
import { ref, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { createBannerImageReader } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'

const props = defineProps<{ path: string; alt?: string }>()
const emit = defineEmits<{ availability: [ready: boolean, path: string]; failed: [path: string] }>()
const admin = useAdminStore()
const source = ref('')
const failed = ref(false)
const owner = admin.session
const allowed = () => admin.session === owner && admin.canOperateCommunity('banner_configuration')

watch(
  () => [props.path, allowed()] as const,
  async ([path, permitted], _, cleanup) => {
    emit('availability', false, path)
    source.value = ''
    failed.value = false
    if (!path || !owner || !permitted) return
    const operation = new AbortController()
    let url = ''
    cleanup(() => {
      operation.abort()
      if (url) URL.revokeObjectURL(url)
    })
    try {
      const blob = await createBannerImageReader(owner.token, allowed)(path, operation.signal)
      if (operation.signal.aborted || !allowed()) return
      url = URL.createObjectURL(blob)
      source.value = url
    } catch (error) {
      if (operation.signal.aborted || !allowed()) return
      failed.value = true
      emit('failed', path)
      if (error instanceof ApiError && error.status === 401) admin.clear('登录已失效，请重新登录')
      if (error instanceof ApiError && error.status === 403) void admin.rejectAccess()
    }
  },
  { immediate: true, flush: 'sync' },
)
function decoded(event: Event, ready: boolean) {
  const image = event.currentTarget
  if (
    !(image instanceof HTMLImageElement) ||
    image.getAttribute('src') !== source.value ||
    !allowed()
  )
    return
  if (!ready) {
    failed.value = true
    emit('failed', props.path)
  }
  emit('availability', ready, props.path)
}
</script>

<template>
  <img
    v-if="source && !failed"
    :key="source"
    :src="source"
    :alt="alt ?? ''"
    referrerpolicy="no-referrer"
    @load="decoded($event, true)"
    @error="decoded($event, false)"
  />
  <span v-else-if="failed" class="experience-muted">预览不可用</span>
</template>
