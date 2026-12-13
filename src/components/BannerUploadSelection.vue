<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BannerAssetImage from './BannerAssetImage.vue'
import { ApiError } from '@/services/admin'
import { createEventOperationsClient } from '@/services/event-operations'
import type { BannerAsset } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'
import { sameBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'
import type { BannerUploadForm } from '@/stores/bannerUploads'

const props = defineProps<{ form: BannerUploadForm; disabled?: boolean }>()
const emit = defineEmits<{ select: [asset: BannerAsset] }>()
const admin = useAdminStore()
const uploads = useBannerUploads()
const owner = admin.session
const allowed = () => admin.session === owner && admin.canOperateCommunity('banner_configuration')
const client = createEventOperationsClient(owner?.token ?? '', allowed)
const receipt = computed(() => uploads.accepted.get(props.form.id))
const staged = computed(() => {
  const result = receipt.value
  return allowed() && !props.disabled && result && sameBannerUploadForm(props.form, result.form)
    ? result
    : undefined
})
const receiptError = ref('')
let selectionRead: AbortController | undefined
watch(
  () => props.form.id,
  () => {
    receiptError.value = ''
  },
)
watch(
  [receipt, () => props.form.selection],
  ([result]) => {
    if (!result) return
    receiptError.value = ''
    if (!sameBannerUploadForm(props.form, result.form)) {
      receiptError.value = '新素材已上传。背景已另选，上传的图片未套用。'
      uploads.accepted.delete(result.form.id)
    }
  },
  { immediate: true },
)
watch(staged, () => selectionRead?.abort(), { flush: 'sync' })
onBeforeUnmount(() => selectionRead?.abort())

function rejectSelection(message: string) {
  const result = staged.value
  if (!result) return
  receiptError.value = message
  uploads.accepted.delete(result.form.id)
}
async function stagedPreview(ready: boolean, path: string) {
  const result = staged.value
  if (!result || !ready || path !== result.asset.previewUrl) return
  selectionRead?.abort()
  const operation = new AbortController()
  selectionRead = operation
  const current = () => allowed() && !operation.signal.aborted && staged.value === result
  try {
    const asset = await client.bannerAsset(result.asset.id, operation.signal)
    if (!current()) return
    if (
      asset.version !== result.asset.version ||
      asset.imageAssetId !== result.asset.imageAssetId
    ) {
      rejectSelection('上传已受理，素材已有变更，请重新选择。')
      return
    }
    uploads.accepted.delete(result.form.id)
    emit('select', asset)
  } catch (cause) {
    if (!current()) return
    if (cause instanceof ApiError && cause.status === 401) admin.clear('登录已失效，请重新登录')
    else if (cause instanceof ApiError && cause.status === 403) void admin.rejectAccess()
    else rejectSelection('暂时无法核对原素材，请从素材库重新选择。')
  }
}
function stagedFailed(path: string) {
  if (staged.value?.asset.previewUrl === path)
    rejectSelection('素材已上传，暂时无法预览。请从素材库重新选择。')
}
</script>

<template>
  <div v-if="staged" :key="staged.form.id + staged.asset.imageAssetId" hidden>
    <BannerAssetImage
      :path="staged.asset.previewUrl"
      @availability="stagedPreview"
      @failed="stagedFailed"
    />
  </div>
  <p v-if="receiptError" class="experience-inline-error" role="status">{{ receiptError }}</p>
</template>
