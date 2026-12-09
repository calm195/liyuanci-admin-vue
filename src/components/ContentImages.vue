<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import type { ContentImage } from '@/services/content-images'
import { validateImagePath } from '@/services/admin-path'
const props = defineProps<{ images: ContentImage[]; thumbnail?: 'thumbnail' }>()
const emit = defineEmits<{ ready: [value: boolean] }>()
const admin = useAdminStore()
const session = admin.session
const initialForbidden = admin.forbidden
const previews = ref<{ id: string; url: string; position: number; state: string }[]>([])
const error = ref('')
const revision = ref(0)
const original = ref(false)
let generation = 0
let controller: AbortController | undefined
let urls: string[] = []
const authorization = () => [admin.session, admin.can('review_operator'), admin.forbidden] as const
function clear() {
  generation++
  controller?.abort()
  for (const url of urls) URL.revokeObjectURL(url)
  urls = []
  previews.value = []
  error.value = ''
}
watch(
  () => [props.images, ...authorization()],
  () => {
    original.value = false
  },
  { flush: 'sync' },
)
watch(
  () => [props.images, ...authorization(), revision.value, original.value] as const,
  async ([images, owner, allowed, forbidden]) => {
    clear()
    emit('ready', false)
    if (!owner?.token || owner !== session || !allowed || forbidden !== initialForbidden) return
    const token = owner.token
    const current = generation
    const abort = new AbortController()
    controller = abort
    try {
      for (const image of images) {
        let url = image.url
        if (url.startsWith('/api/v1/')) {
          validateImagePath(url)
          // 审核列表先读取有相同权限约束的展示图，需要核对细节时再取原图。
          if (!original.value) {
            const variant =
              props.thumbnail ??
              (url.startsWith('/api/v1/admin/wish-images/') ? 'preview' : undefined)
            if (variant) url += `${url.includes('?') ? '&' : '?'}variant=${variant}`
          }
          const response = await globalThis.fetch(url, {
            headers: { Authorization: `Bearer ${token}` },
            signal: abort.signal,
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
          })
          if (current !== generation) return
          if (!response.ok) {
            // 图片端点同样参与撤权，不能让前几张已读取的敏感预览继续留在页面。
            if (response.status === 401 || response.status === 403) {
              clear()
              if (admin.session === owner && admin.forbidden === forbidden) {
                if (response.status === 401) admin.clear('登录已失效，请重新登录')
                else admin.forbidden++
              }
            }
            throw new Error('图片读取失败，请刷新案件权限后重试')
          }
          const blob = await response.blob()
          if (
            !['image/png', 'image/jpeg'].includes(blob.type) ||
            !blob.size ||
            blob.size > 4 * 1024 * 1024
          )
            throw new Error('图片格式或大小异常')
          if (current !== generation) return
          url = URL.createObjectURL(blob)
          urls.push(url)
        }
        if (current !== generation) return
        previews.value.push({
          id: image.id,
          url,
          position: image.position,
          state: image.scan_state,
        })
      }
      if (current === generation) emit('ready', true)
    } catch (cause) {
      if (current === generation && !abort.signal.aborted) {
        // 404也可能表示内容屏障，失败后不能继续保留先前已加载的同组图片。
        for (const url of urls) URL.revokeObjectURL(url)
        urls = []
        previews.value = []
        error.value = cause instanceof Error ? cause.message : '图片读取失败'
      }
    }
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(clear)
</script>
<template>
  <section aria-label="内容图片" :class="{ 'original-images': thumbnail && original }">
    <figure v-for="image in previews" :key="image.id">
      <img :src="image.url" :alt="`图片 ${image.position + 1}`" referrerpolicy="no-referrer" />
      <figcaption>
        图片 {{ image.position + 1 }} ·
        {{ thumbnail && image.state === 'approved' ? '媒体检测通过' : image.state }}
      </figcaption>
    </figure>
    <p v-if="error" role="alert">{{ error }}</p>
    <button v-if="previews.length && !original" type="button" @click="original = true">
      查看原图
    </button>
    <button v-if="thumbnail && original" type="button" @click="original = false">返回缩略图</button>
    <button v-if="error" type="button" @click="revision++">重试图片</button>
  </section>
</template>
<style scoped>
img {
  display: block;
  max-width: 100%;
  max-height: 320px;
  object-fit: contain;
}
figure {
  margin: 12px 0;
}
.original-images img {
  max-height: none;
}
</style>
