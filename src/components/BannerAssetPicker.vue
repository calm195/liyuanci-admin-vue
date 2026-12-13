<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BannerUploadSelection from './BannerUploadSelection.vue'
import { confirmDiscardChanges } from './confirmDiscardChanges'
import BannerAssetImage from './BannerAssetImage.vue'
import CommunityFeedback from './CommunityFeedback.vue'
import BannerUploadFeedback from './BannerUploadFeedback.vue'
import { sameBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'
import type { BannerUploadForm, BannerUploadSource } from '@/stores/bannerUploads'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { bannerAssetFileError, createEventOperationsClient } from '@/services/event-operations'
import type { BannerAsset } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'

const props = defineProps<{
  source: BannerUploadSource
  form: BannerUploadForm
  selected: string
  previewPath?: string
  disabled?: boolean
  inlineUploadFeedback?: boolean
  selectUploadOnPage?: boolean
}>()
const emit = defineEmits<{
  select: [asset: BannerAsset]
  invalidateSelection: []
  draftChange: [dirty: boolean]
}>()
const admin = useAdminStore()
const assets = ref<BannerAsset[]>([])
const next = ref<string | null>(null)
const keyword = ref('')
const activeKeyword = ref('')
const searchCurrent = computed(() => keyword.value.trim() === activeKeyword.value)
const previewStates = ref(new Map<string, string>())
const uploads = useBannerUploads()
const pending = computed(() => uploads.attempts.has(props.source))
let active = true
const uploading = ref(false)
const title = ref('')
const file = ref<File | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const validation = ref('')
const dirty = computed(() => !!file.value || !!title.value.trim())
const pendingHere = computed(() => {
  const attempt = uploads.attempts.get(props.source)
  return !!attempt && sameBannerUploadForm(attempt.form, props.form)
})
watch(
  () => dirty.value && !pendingHere.value,
  (value) => emit('draftChange', value),
)
const { token, allowed, busy, error, awaiting, notice, feedback, read, retry } =
  useCommunityWorkspace(
    () => {
      assets.value = []
      next.value = null
      file.value = null
      uploading.value = false
      title.value = ''
      validation.value = ''
      previewStates.value.clear()
    },
    () => admin.canOperateCommunity('banner_configuration'),
  )
const client = createEventOperationsClient(token, allowed)
watch(() => props.form.id, resetUpload)
onBeforeUnmount(() => {
  active = false
})

function load(cursor: string | null = null, interactive = false) {
  if (busy.value || (cursor && !searchCurrent.value)) return
  const term = cursor ? activeKeyword.value : keyword.value.trim()
  if (!cursor) {
    assets.value = []
    next.value = null
    previewStates.value.clear()
  }
  return read(
    (signal) => client.bannerAssets(cursor, term, signal),
    (data) => {
      activeKeyword.value = term
      assets.value = cursor ? [...assets.value, ...data.items] : data.items
      next.value = data.next
    },
    interactive,
  )
}
function search() {
  return load(null, true)
}
function chooseFile(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return
  emit('invalidateSelection')
  const selected = event.target.files?.[0] ?? null
  validation.value = selected ? bannerAssetFileError(selected) : ''
  file.value = validation.value ? null : selected
}
function resetUpload() {
  uploading.value = false
  if (fileInput.value) fileInput.value.value = ''
  file.value = null
  title.value = ''
  validation.value = ''
}
function toggleUpload() {
  uploading.value = !uploading.value
}
async function choose(asset: BannerAsset) {
  function canChoose() {
    return (
      active &&
      allowed() &&
      !props.disabled &&
      !busy.value &&
      !awaiting.value &&
      searchCurrent.value &&
      assets.value.includes(asset) &&
      previewStates.value.get(asset.imageAssetId) === asset.previewUrl
    )
  }
  if (!canChoose()) return
  if (
    dirty.value &&
    !pendingHere.value &&
    !(await confirmDiscardChanges('更换图片会放弃尚未提交的素材。'))
  )
    return
  if (!canChoose()) return
  resetUpload()
  emit('invalidateSelection')
  emit('select', asset)
}
function markPreview(asset: BannerAsset, ready: boolean, path: string) {
  if (path !== asset.previewUrl || !assets.value.includes(asset)) return
  if (ready) previewStates.value.set(asset.imageAssetId, path)
  else previewStates.value.delete(asset.imageAssetId)
}
function applyUpload(asset: BannerAsset) {
  resetUpload()
  emit('invalidateSelection')
  emit('select', asset)
}
async function upload(verify = false) {
  const selected = file.value
  const name = title.value.trim()
  if (!verify && (!selected || !name || props.disabled || pending.value)) return
  const entry = verify
    ? await uploads.verify(props.source)
    : selected &&
      (await uploads.upload(props.source, {
        form: props.form,
        file: selected,
        title: name,
        replacement: null,
      }))
  if (!active || !allowed()) return
  const consumed = uploads.outcomes.get(props.source)?.consumedForm
  if (consumed && sameBannerUploadForm(consumed, props.form)) resetUpload()
  if (!entry) return
  // 上传已提交，回读或解码失败也不能用同一个文件再次创建素材。
  const accepted = uploads.accepted.get(props.form.id)
  if (accepted && sameBannerUploadForm(props.form, accepted.form)) resetUpload()
  await load()
}
onMounted(() => void load())
</script>

<template>
  <section v-if="allowed()" class="asset-picker" aria-label="已审轮播素材">
    <h3>已审素材</h3>
    <BannerUploadFeedback
      :source="source"
      :inline-only="inlineUploadFeedback"
      @verify="upload(true)"
    />
    <BannerUploadSelection
      v-if="!selectUploadOnPage"
      :form="form"
      :disabled="disabled"
      @select="applyUpload"
    />
    <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" @retry="retry" />
    <form class="experience-filters" @submit.prevent="search">
      <label>
        素材名称
        <input v-model="keyword" maxlength="120" :disabled="disabled || busy || awaiting" />
      </label>
      <button type="submit" :disabled="disabled || busy || awaiting">搜索素材</button>
      <button type="button" :disabled="disabled || busy || awaiting" @click="toggleUpload">
        {{ uploading ? '收起上传' : '上传新素材' }}
      </button>
    </form>
    <form v-show="uploading" class="experience-editor asset-upload" @submit.prevent="upload()">
      <label
        >新素材名称<input
          v-model="title"
          required
          maxlength="120"
          :disabled="disabled || busy || awaiting"
      /></label>
      <label
        >图片文件<input
          ref="fileInput"
          type="file"
          accept="image/jpeg,image/png"
          :disabled="disabled || busy || awaiting"
          @change="chooseFile"
      /></label>
      <p v-if="validation" class="experience-inline-error" role="alert">{{ validation }}</p>
      <button
        type="submit"
        :disabled="disabled || busy || awaiting || pending || !file || !title.trim()"
      >
        审核并选用
      </button>
    </form>
    <p v-if="!assets.length && !busy && !error" class="experience-empty">暂无可选素材。</p>
    <div v-else class="asset-options">
      <button
        v-for="row in assets"
        :key="row.id"
        type="button"
        class="asset-option"
        :aria-pressed="selected === row.imageAssetId"
        :disabled="
          disabled ||
          busy ||
          awaiting ||
          !searchCurrent ||
          previewStates.get(row.imageAssetId) !== row.previewUrl
        "
        @click="choose(row)"
      >
        <BannerAssetImage
          :path="row.previewUrl"
          @availability="(ready, path) => markPreview(row, ready, path)"
        />
        <span>{{ row.title }}</span>
      </button>
    </div>
    <p v-if="selected && previewPath && !assets.some((entry) => entry.imageAssetId === selected)">
      保留当前绑定的图片版本
    </p>
    <button
      v-if="next"
      type="button"
      :disabled="disabled || busy || awaiting || !searchCurrent"
      @click="load(next, true)"
    >
      加载更多素材
    </button>
  </section>
</template>

<style scoped>
.asset-picker {
  margin-block: 0 1rem;
}
.asset-options {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr));
  gap: 0.5rem;
  margin-block: 0.5rem;
}
button.asset-option {
  display: grid;
  align-content: start;
  gap: 0.25rem;
  overflow-wrap: anywhere;
}
button.asset-option[aria-pressed='true'] {
  border-color: var(--accent-color);
  background: var(--selected-background, var(--surface-muted));
  color: var(--accent-color);
}
.asset-option :deep(img) {
  width: 100%;
  aspect-ratio: 2;
  object-fit: cover;
  border-radius: 0.25rem;
}
.asset-upload {
  margin-block: 0.75rem;
}
</style>
