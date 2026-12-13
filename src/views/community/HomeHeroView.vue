<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BannerAssetPicker from '@/components/BannerAssetPicker.vue'
import BannerUploadSelection from '@/components/BannerUploadSelection.vue'
import BannerUploadFeedback from '@/components/BannerUploadFeedback.vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import HomeBannerPreview from '@/components/HomeBannerPreview.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { createEventOperationsClient, defaultHeroCrop } from '@/services/event-operations'
import type { BannerAsset, HeroInput, HomeHero } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'
import { newBannerUploadForm, sameBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'

const admin = useAdminStore()
const uploads = useBannerUploads()
const published = ref<HomeHero | null>(null)
const form = ref(newBannerUploadForm())
const defaults = {
  kicker: '鲤愿池 · 把善意交给彼此',
  title: '小小心愿，\n也值得被看见。',
  subtitle: '许愿有人应，悄悄话有人听。',
}
const draft = ref({ image: '', preview: '', ...defaults, crop: { ...defaultHeroCrop } })
const imageReady = ref('')
const previewKey = ref(0)
const fieldError = ref('')
const picking = ref(false)
const pickerDirty = ref(false)
watch(picking, (open) => {
  if (!open) pickerDirty.value = false
})
const copy = computed(() => ({
  kicker: normalizeCopy(draft.value.kicker),
  title: normalizeCopy(draft.value.title),
  subtitle: normalizeCopy(draft.value.subtitle),
}))
function normalizeCopy(value: string) {
  return value
    .replace(/\r\n?/gu, '\n')
    .replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, '')
}
function imageAvailability(ready: boolean, path: string) {
  if (path === draft.value.preview) imageReady.value = ready ? path : ''
}
watch(
  () => draft.value.preview,
  () => {
    imageReady.value = ''
  },
  { flush: 'sync' },
)
watch(copy, () => {
  fieldError.value = ''
})
const restoring = ref(false)
function preserveDraft() {
  if (
    admin.canOperateCommunity('banner_configuration') &&
    published.value &&
    uploads.ownsDraft('hero', form.value.id)
  )
    uploads.heroDraft = {
      form: { ...form.value },
      value: { ...draft.value, crop: { ...draft.value.crop } },
      version: published.value.version,
    }
}
onBeforeUnmount(preserveDraft)
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(
    () => {
      published.value = null
      restoring.value = false
      picking.value = false
      form.value = newBannerUploadForm()
      draft.value = { image: '', preview: '', ...defaults, crop: { ...defaultHeroCrop } }
      fieldError.value = ''
    },
    () => admin.canOperateCommunity('banner_configuration'),
  )
const client = createEventOperationsClient(token, allowed)
const disabled = computed(() => busy.value || awaiting.value || stale.value)
const waitingForUpload = computed(() => {
  const formOwner = uploads.attempts.get('hero')?.form ?? uploads.accepted.get(form.value.id)?.form
  return !!formOwner && sameBannerUploadForm(formOwner, form.value)
})
const canCrop = computed(
  () =>
    !disabled.value &&
    !waitingForUpload.value &&
    !!draft.value.preview &&
    imageReady.value === draft.value.preview,
)
const dirty = computed(() => {
  const current = published.value
  if (!current) return false
  const currentCopy = current.mode === 'default' ? defaults : current
  const { crop } = draft.value
  return (
    draft.value.image !== current.imageAssetId ||
    copy.value.kicker !== currentCopy.kicker ||
    copy.value.title !== currentCopy.title ||
    copy.value.subtitle !== currentCopy.subtitle ||
    crop.x !== current.crop.x ||
    crop.y !== current.crop.y ||
    crop.scale !== current.crop.scale
  )
})
const confirmDiscard = useUnsavedChanges(
  () => dirty.value || pickerDirty.value,
  '离开将放弃尚未发布的首图设置。',
  { busy: () => busy.value || awaiting.value },
)
async function openRestore() {
  if (await confirmDiscard()) restoring.value = true
}

function resetCrop() {
  draft.value.crop = { ...defaultHeroCrop }
}

let dragStart: {
  pointer: number
  x: number
  y: number
  cropX: number
  cropY: number
  overflowX: number
  overflowY: number
} | null = null
function startPan(event: PointerEvent) {
  const surface = event.currentTarget
  if (
    !canCrop.value ||
    event.button !== 0 ||
    !(surface instanceof HTMLElement) ||
    (event.target instanceof Element && event.target.closest('button'))
  )
    return
  const preview = surface.querySelector('figure')
  const image = preview?.querySelector('img')
  if (!preview || !image?.naturalWidth || !image.naturalHeight) return
  const { width, height } = preview.getBoundingClientRect()
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight)
  const zoom = scale * draft.value.crop.scale
  dragStart = {
    pointer: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    cropX: draft.value.crop.x,
    cropY: draft.value.crop.y,
    overflowX: image.naturalWidth * zoom - width,
    overflowY: image.naturalHeight * zoom - height,
  }
  surface.setPointerCapture?.(event.pointerId)
  event.preventDefault()
}
function constrainOffset(value: number) {
  return Math.round(Math.min(100, Math.max(0, value)))
}
function movePan(event: PointerEvent) {
  const start = dragStart
  if (!canCrop.value || !start || start.pointer !== event.pointerId) return
  if (start.overflowX >= 1)
    draft.value.crop.x = constrainOffset(
      start.cropX - ((event.clientX - start.x) * 100) / start.overflowX,
    )
  if (start.overflowY >= 1)
    draft.value.crop.y = constrainOffset(
      start.cropY - ((event.clientY - start.y) * 100) / start.overflowY,
    )
}
function stopPan(event: PointerEvent) {
  if (dragStart?.pointer === event.pointerId) dragStart = null
}

function apply(current: HomeHero, keepDraft = false) {
  published.value = current
  if (keepDraft) return
  form.value = newBannerUploadForm()
  restoring.value = false
  picking.value = false
  const { kicker, title, subtitle } = current.mode === 'custom' ? current : defaults
  draft.value = {
    image: current.imageAssetId,
    preview: current.previewUrl,
    kicker,
    title,
    subtitle,
    crop: { ...current.crop },
  }
}
function load(keepDraft = false) {
  preserveDraft()
  return read(
    (signal) => client.homeHero(signal),
    (current) => {
      if (published.value && current.version < published.value.version) return
      const saved = uploads.heroDraft
      apply(current, keepDraft)
      if (keepDraft) {
        uploads.heroDraft = null
        notice.tone = 'warning'
        notice.message = '当前首图已更新，已保留本次编辑。请核对后再发布。'
        notice.revision++
        return
      }
      if (saved?.version === current.version) {
        form.value = { ...saved.form }
        draft.value = { ...saved.value, crop: { ...saved.value.crop } }
      } else if (saved) uploads.accepted.delete(saved.form.id)
      uploads.heroDraft = null
    },
  )
}
function select(asset: BannerAsset) {
  if (draft.value.image !== asset.imageAssetId) resetCrop()
  if (draft.value.preview === asset.previewUrl && imageReady.value !== asset.previewUrl)
    previewKey.value++
  draft.value.image = asset.imageAssetId
  draft.value.preview = asset.previewUrl
  picking.value = false
}
async function save(mode: 'default' | 'custom') {
  const current = published.value
  if (!current || disabled.value) return
  const image = draft.value.image
  const { kicker, title, subtitle } = copy.value
  if (mode === 'custom') {
    for (const [text, limit, label] of [
      [kicker, 80, '引导文案'],
      [title, 120, '主标题'],
      [subtitle, 160, '副标题'],
    ] as const) {
      if (!text || [...text].length > limit) {
        fieldError.value = `${label}须填写 1–${limit} 个字符。`
        return
      }
      if (/\p{Cc}/u.test(text.replaceAll('\n', '')) || /\p{Surrogate}/u.test(text)) {
        fieldError.value = `${label}包含不可用字符，请修改后保存。`
        return
      }
    }
    if (!canCrop.value) return
  }
  fieldError.value = ''
  const value: HeroInput =
    mode === 'default'
      ? { mode }
      : {
          mode,
          image_asset_id: image,
          kicker,
          title,
          subtitle,
          crop: { ...draft.value.crop },
        }
  if (
    value.mode === 'custom' &&
    (!value.image_asset_id || !value.kicker || !value.title || !value.subtitle)
  )
    return
  await write(
    (key, signal) => client.saveHomeHero(value, current, key, signal),
    async (result) => {
      uploads.accepted.delete(form.value.id)
      apply(result)
      await load()
    },
    (result) => {
      if (result.version !== current.version + 1 || result.mode !== mode)
        return `原操作已受理，之后已有更新。当前为${result.mode === 'default' ? '默认首图' : '自定义首图'}第 ${result.version} 版。`
      return mode === 'default' ? '固定首图已恢复默认' : '固定首图已发布'
    },
  )
  if (stale.value && allowed()) await load(true)
}
async function retryCommand() {
  await retry()
  if (stale.value && allowed()) await load(true)
}
useAutomaticRefresh(
  () => load(),
  () =>
    allowed() &&
    !busy.value &&
    !awaiting.value &&
    !dirty.value &&
    !picking.value &&
    !waitingForUpload.value &&
    !restoring.value,
)
onMounted(() => void load())
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="固定首图">
    <WorkspaceHeading title="固定首图" description="首图位于小程序首页第一位，点击不跳转。">
      <button
        v-if="published?.mode === 'custom'"
        type="button"
        :disabled="disabled"
        @click="openRestore"
      >
        恢复默认
      </button>
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!restoring || picking"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retryCommand"
    />
    <BannerUploadFeedback v-if="!picking" source="hero" @verify="uploads.verify('hero')" />
    <BannerUploadSelection v-if="published" :form="form" :disabled="disabled" @select="select" />
    <button
      v-if="error && !busy && !awaiting && (stale || !published)"
      type="button"
      @click="load(!!published)"
    >
      重试读取首图
    </button>
    <p v-if="published">
      当前生效：{{ published.mode === 'custom' ? '自定义首图' : '默认首图' }} · 第
      {{ published.version }} 版
    </p>
    <section v-if="published" class="experience-panel hero-workspace">
      <div>
        <form class="experience-editor" novalidate @submit.prevent="save('custom')">
          <label>引导文案<input v-model="draft.kicker" required :disabled="disabled" /></label>
          <label
            >主标题<textarea v-model="draft.title" rows="2" required :disabled="disabled" />
          </label>
          <label>副标题<input v-model="draft.subtitle" required :disabled="disabled" /></label>
          <p v-if="fieldError" role="alert" class="experience-inline-error">{{ fieldError }}</p>
          <button type="submit" class="business-primary" :disabled="!canCrop || !dirty">
            保存并发布
          </button>
        </form>
      </div>
      <section aria-label="首图预览">
        <h3>小程序裁切预览</h3>
        <div
          class="hero-crop-surface"
          :class="{ 'hero-crop-draggable': canCrop }"
          @pointerdown="startPan"
          @pointermove="movePan"
          @pointerup="stopPan"
          @pointercancel="stopPan"
          @lostpointercapture="stopPan"
        >
          <HomeBannerPreview
            :key="previewKey"
            fixed
            :private-image="draft.preview"
            :custom-copy="copy"
            :crop="draft.crop"
            @availability="imageAvailability"
          />
          <button
            type="button"
            class="hero-background-action"
            :disabled="disabled"
            @click="picking = true"
          >
            更换背景图
          </button>
        </div>
        <div class="hero-crop-controls">
          <div class="hero-crop-heading">
            <h4>背景裁切</h4>
            <button type="button" :disabled="!canCrop" @click="resetCrop">重置裁切</button>
          </div>
          <label>
            <span
              >缩放 <output>{{ Math.round(draft.crop.scale * 100) }}%</output></span
            >
            <input
              v-model.number="draft.crop.scale"
              type="range"
              min="1"
              max="3"
              step="0.01"
              :disabled="!canCrop"
            />
          </label>
          <label>
            <span
              >水平位置 <output>{{ draft.crop.x }}%</output></span
            >
            <input
              v-model.number="draft.crop.x"
              type="range"
              min="0"
              max="100"
              step="1"
              :disabled="!canCrop"
            />
          </label>
          <label>
            <span
              >垂直位置 <output>{{ draft.crop.y }}%</output></span
            >
            <input
              v-model.number="draft.crop.y"
              type="range"
              min="0"
              max="100"
              step="1"
              :disabled="!canCrop"
            />
          </label>
        </div>
        <p v-if="waitingForUpload" class="experience-muted">
          图片正在审核或等待核实，请确认本次背景图后再发布。
        </p>
        <p v-else-if="draft.preview && imageReady !== draft.preview" class="experience-muted">
          请等待所选图片加载。预览不可用时请改选图片或恢复默认。
        </p>
        <p v-if="!draft.image" class="experience-muted">请选择一张已审素材后发布。</p>
      </section>
    </section>
    <WorkspaceDrawer
      title="更换背景图"
      :open="picking"
      presentation="dialog"
      centered
      :guard-route="false"
      :dirty="pickerDirty"
      @close="picking = false"
    >
      <BannerAssetPicker
        source="hero"
        select-upload-on-page
        :form="form"
        :selected="draft.image"
        :preview-path="draft.preview"
        :disabled="disabled"
        @draft-change="pickerDirty = $event"
        @invalidate-selection="form.selection++"
        @select="select"
      />
    </WorkspaceDrawer>
    <WorkspaceDrawer
      title="恢复默认首图"
      :open="restoring"
      presentation="dialog"
      centered
      :busy="busy || awaiting"
      @close="restoring = false"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retryCommand"
      />
      <HomeBannerPreview fixed />
      <p>恢复后，小程序会展示当前版本自带的首图和文案。</p>
      <button v-if="stale && error && !busy" type="button" @click="load(true)">重试读取首图</button>
      <template #footer>
        <button
          type="button"
          class="business-primary"
          :disabled="disabled"
          @click="save('default')"
        >
          确认恢复默认
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.hero-workspace {
  display: grid;
  grid-template-columns: minmax(15rem, 1fr) minmax(18rem, 1fr);
  align-items: start;
  gap: clamp(1.25rem, 4vw, 3rem);
}
.hero-workspace form {
  margin: 0;
}
.hero-workspace h3,
.hero-workspace h4 {
  margin: 0;
}
.hero-crop-surface {
  position: relative;
  width: min(100%, 390px);
  margin-top: 0.75rem;
  user-select: none;
}
.hero-crop-draggable {
  cursor: grab;
  touch-action: none;
}
.hero-crop-draggable:active {
  cursor: grabbing;
}
.hero-background-action {
  position: absolute;
  right: 0.75rem;
  bottom: 0.75rem;
  background: var(--surface);
}
.hero-crop-controls {
  display: grid;
  gap: 0.75rem;
  max-width: 390px;
  margin-top: 1rem;
}
.hero-crop-heading,
.hero-crop-controls label span {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.5rem;
}
.hero-crop-controls label {
  display: grid;
  gap: 0.375rem;
}
.hero-crop-controls output {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.hero-crop-controls input {
  width: 100%;
  margin: 0;
  accent-color: var(--el-color-primary);
}
@media (max-width: 900px) {
  .hero-workspace {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
