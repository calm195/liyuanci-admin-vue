<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { onBeforeUnmount, ref, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { isTaskBoxImage } from '@/services/admin-path'
import { ApiError } from '@/services/admin'
import { readContentImage } from '@/services/content-images'
import type { ContentImage } from '@/services/content-images'
const props = defineProps<{
  images: ContentImage[]
  thumbnail?: 'thumbnail'
  guideGovernance?: boolean
  taskBoxHistory?: boolean
  requireDecode?: boolean
}>()
const emit = defineEmits<{ ready: [value: boolean]; revoked: [] }>()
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
const loaded = new Set<string>()
// 二进制即使有图片类型也可能无法解码。任务盒必须等本批全部图片实际显示后才可通过。
function imageState(url: string, ok: boolean) {
  if (
    (!props.requireDecode && !props.images.some((image) => isTaskBoxImage(image.url))) ||
    !previews.value.some((image) => image.url === url)
  )
    return
  if (!ok) {
    clear()
    emit('ready', false)
    error.value = '图片无法显示，请等待数据更新。'
    return
  }
  loaded.add(url)
  if (loaded.size === props.images.length) emit('ready', true)
}
const authorization = () =>
  [
    admin.session,
    props.taskBoxHistory
      ? admin.canOperateCommunity('task_box_history') &&
        props.images.every(
          (image) =>
            isTaskBoxImage(image.url) && (!image.originalUrl || isTaskBoxImage(image.originalUrl)),
        )
      : admin.can(props.guideGovernance ? 'crisis_operator' : 'review_operator'),
    admin.forbidden,
  ] as const
function clear() {
  generation++
  controller?.abort()
  loaded.clear()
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
        let url = original.value ? (image.originalUrl ?? image.url) : image.url
        if (url.startsWith('/api/v1/')) {
          // 审核列表先读取有相同权限约束的展示图，需要核对细节时再取原图。
          if (!original.value && !image.originalUrl) {
            const variant =
              props.thumbnail ??
              (url.startsWith('/api/v1/admin/wish-images/') ? 'preview' : undefined)
            if (variant) url += `${url.includes('?') ? '&' : '?'}variant=${variant}`
          }
          const blob = await readContentImage(url, token, abort.signal)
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
      if (
        current === generation &&
        !props.requireDecode &&
        !images.some((image) => isTaskBoxImage(image.url))
      )
        emit('ready', true)
    } catch (cause) {
      if (current === generation && !abort.signal.aborted) {
        if (cause instanceof ApiError && [401, 403].includes(cause.status)) {
          clear()
          if (admin.session === owner && admin.forbidden === forbidden) {
            if (cause.status === 401) admin.clear('登录已失效，请重新登录')
            else admin.forbidden++
          }
          return
        }
        if (
          cause instanceof ApiError &&
          (([404, 410].includes(cause.status) && (props.taskBoxHistory || props.requireDecode)) ||
            // 反馈缩略图暂不可用时仍允许核对文字，明确失效才关闭整个案件。
            (cause.status === 410 && props.images.some((image) => isTaskBoxImage(image.url))))
        ) {
          clear()
          emit('revoked')
          return
        }
        // 404也可能表示内容屏障，失败后不能继续保留先前已加载的同组图片。
        for (const url of urls) URL.revokeObjectURL(url)
        urls = []
        previews.value = []
        error.value =
          cause instanceof ApiError
            ? '图片读取失败，等待案件权限重新核对'
            : cause instanceof Error
              ? cause.message
              : '图片读取失败'
      }
    }
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(clear)
</script>
<template>
  <section aria-label="内容图片" :class="{ 'original-images': thumbnail && original }">
    <figure v-for="image in previews" :key="image.id + ':' + image.url">
      <img
        :src="image.url"
        :alt="`图片 ${image.position + 1}`"
        referrerpolicy="no-referrer"
        @load="imageState(image.url, true)"
        @error="imageState(image.url, false)"
      />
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
    <AutomaticRead v-if="error" @read="revision++" />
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
