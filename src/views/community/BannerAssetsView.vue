<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import BannerAssetImage from '@/components/BannerAssetImage.vue'
import BannerUploadFeedback from '@/components/BannerUploadFeedback.vue'
import { newBannerUploadForm, sameBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import HomeBannerPreview from '@/components/HomeBannerPreview.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { bannerAssetFileError, createEventOperationsClient } from '@/services/event-operations'
import type { BannerAsset, BannerAssetDetail } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'

const admin = useAdminStore()
const uploads = useBannerUploads()
const pending = computed(() => uploads.attempts.has('library'))
const form = ref(newBannerUploadForm())
const pendingHere = computed(() => uploads.attempts.get('library')?.form.id === form.value.id)
const fileInput = ref<HTMLInputElement | null>(null)
const rows = ref<BannerAsset[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const keyword = ref('')
let activeKeyword = ''
const mode = ref<'create' | 'detail' | null>(null)
const selected = ref<BannerAssetDetail | null>(null)
const title = ref('')
const file = ref<File | null>(null)
const validation = ref('')
const deleteConfirm = ref(false)
const titleText = computed(() => (mode.value === 'create' ? '上传素材' : '素材详情'))
const receiptHere = computed(() => {
  const receipt = uploads.accepted.get(form.value.id)
  return receipt && sameBannerUploadForm(form.value, receipt.form) ? receipt : undefined
})

function preserveDraft() {
  if (
    mode.value &&
    uploads.ownsDraft('library', form.value.id) &&
    admin.canOperateCommunity('banner_configuration')
  )
    uploads.libraryDrafts.set(form.value.id, {
      form: { ...form.value },
      title: title.value,
      selectedId: selected.value?.id ?? null,
    })
}
function closeEditor() {
  preserveDraft()
  close()
  if (stale.value) void load()
}
function close() {
  form.value = newBannerUploadForm()
  mode.value = null
  selected.value = null
  title.value = ''
  file.value = null
  validation.value = ''
  deleteConfirm.value = false
}

onBeforeUnmount(preserveDraft)
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(
    () => {
      rows.value = []
      next.value = null
      extended.value = false
      close()
    },
    () => admin.canOperateCommunity('banner_configuration'),
  )
const client = createEventOperationsClient(token, allowed)

function load(cursor: string | null = null, interactive = false, background = false) {
  if (busy.value || awaiting.value || (cursor && keyword.value.trim() !== activeKeyword)) return
  const term = cursor ? activeKeyword : keyword.value.trim()
  if (!cursor && !background) {
    rows.value = []
    next.value = null
  }
  return read(
    (signal) => client.bannerAssets(cursor, term, signal),
    (data) => {
      activeKeyword = term
      rows.value = cursor ? [...rows.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
    },
    interactive,
  )
}
function search() {
  return load(null, true)
}
function create() {
  preserveDraft()
  close()
  mode.value = 'create'
}
function inspect(id: string, interactive = true) {
  return read(
    (signal) => client.bannerAsset(id, signal),
    (result) => {
      const entry = rows.value.find((row) => row.id === result.id)
      if (entry) entry.referenceCount = result.referenceCount
      preserveDraft()
      close()
      selected.value = result
      title.value = result.title
      mode.value = 'detail'
    },
    interactive,
  )
}
async function resumeDraft(id: string) {
  const saved = uploads.libraryDrafts.get(id)
  if (!saved) return
  if (saved.selectedId) await inspect(saved.selectedId, false)
  else create()
  if (!mode.value || (saved.selectedId !== null && saved.selectedId !== selected.value?.id)) return
  form.value = { ...saved.form }
  title.value = saved.title
  uploads.libraryDrafts.delete(id)
  await applyReceipt()
}
function chooseFile(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return
  form.value.selection++
  const image = event.target.files?.[0] ?? null
  validation.value = image ? bannerAssetFileError(image) : ''
  file.value = validation.value ? null : image
}
function resetFile() {
  if (fileInput.value) fileInput.value.value = ''
  file.value = null
  validation.value = ''
}
async function upload(verify = false) {
  const chosen = file.value
  const name = title.value.trim()
  const current = selected.value
  if (
    !verify &&
    (!chosen || current?.protected || (!current && !name) || pending.value || stale.value)
  )
    return
  const result = verify
    ? await uploads.verify('library')
    : chosen &&
      (await uploads.upload('library', {
        form: form.value,
        file: chosen,
        title: name,
        replacement: current,
      }))
  if (!allowed()) return
  const consumed = uploads.outcomes.get('library')?.consumedForm
  if (consumed && sameBannerUploadForm(consumed, form.value)) resetFile()
  if (!result) return
  if (receiptHere.value) resetFile()
  await load()
  await applyReceipt()
}
function applyReceipt() {
  const receipt = receiptHere.value
  if (!mode.value || !receipt) return
  return read(
    (signal) => client.bannerAsset(receipt.asset.id, signal),
    (current) => {
      if (!sameBannerUploadForm(form.value, receipt.form)) return
      uploads.accepted.delete(receipt.form.id)
      uploads.libraryDrafts.delete(receipt.form.id)
      if (
        current.version !== receipt.asset.version ||
        current.imageAssetId !== receipt.asset.imageAssetId
      )
        return
      selected.value = current
      mode.value = 'detail'
      resetFile()
    },
  )
}
function rename() {
  const current = selected.value
  const name = title.value.trim()
  if (!current || !name || name === current.title) return
  return write(
    (key, signal) => client.renameBannerAsset(current, name, key, signal),
    async () => {
      await load()
      await inspect(current.id, false)
    },
    '素材名称已更新',
  )
}
async function remove() {
  const current = selected.value
  if (!current || current.protected || current.referenceCount > 0) return
  await write(
    (key, signal) => client.removeBannerAsset(current, key, signal),
    () => {
      close()
      return load()
    },
    '素材已删除',
  )
  await refreshAfterDeleteConflict()
}
async function refreshAfterDeleteConflict() {
  if (!stale.value || !deleteConfirm.value || !selected.value) return
  deleteConfirm.value = false
  await inspect(selected.value.id, false)
}
async function retryDrawerAction() {
  await retry()
  await refreshAfterDeleteConflict()
}
onMounted(() => void load())
useAutomaticRefresh(
  () => load(null, false, true),
  () =>
    allowed() &&
    !extended.value &&
    !busy.value &&
    !awaiting.value &&
    !mode.value &&
    !pending.value &&
    keyword.value.trim() === activeKeyword,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="轮播素材">
    <WorkspaceHeading title="轮播素材" description="图片审核通过后可用于运营轮播和固定首图。">
      <template v-if="!mode">
        <button
          v-for="saved in uploads.libraryDrafts.values()"
          :key="saved.form.id"
          type="button"
          :disabled="busy || awaiting"
          @click="resumeDraft(saved.form.id)"
        >
          继续编辑素材{{ uploads.libraryDrafts.size > 1 ? ` · ${saved.title || '未命名'}` : '' }}
        </button>
      </template>
      <button type="button" class="business-primary" :disabled="busy || awaiting" @click="create">
        上传素材
      </button>
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!mode"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <BannerUploadFeedback :notice-only="!!mode" source="library" @verify="upload(true)" />
    <section class="experience-panel">
      <form class="experience-filters" @submit.prevent="search">
        <label
          >素材名称<input v-model="keyword" maxlength="120" :disabled="busy || awaiting"
        /></label>
        <button type="submit" :disabled="busy || awaiting">搜索</button>
      </form>
      <p v-if="!rows.length && !busy && !error" class="experience-empty">暂无匹配的素材。</p>
      <ul class="asset-grid">
        <li v-for="row in rows" :key="row.id">
          <button
            type="button"
            :disabled="busy || awaiting || keyword.trim() !== activeKeyword"
            @click="inspect(row.id)"
          >
            <BannerAssetImage :path="row.previewUrl" />
            <strong>{{ row.title }}</strong>
            <span>{{ row.referenceCount }} 处使用</span>
          </button>
        </li>
      </ul>
      <button
        v-if="next"
        type="button"
        :disabled="busy || awaiting || keyword.trim() !== activeKeyword"
        @click="load(next, true)"
      >
        加载更多素材
      </button>
    </section>

    <WorkspaceDrawer
      :title="titleText"
      :open="mode !== null"
      :busy="busy || awaiting"
      :dirty="pendingHere ? false : undefined"
      @close="closeEditor"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retryDrawerAction"
      />
      <BannerUploadFeedback inline-only source="library" @verify="upload(true)" />
      <AutomaticRead v-if="receiptHere && error && !busy" @read="applyReceipt" />

      <template v-if="mode === 'create' || selected">
        <section v-if="selected" aria-label="当前图片">
          <h3>当前图片裁切预览</h3>
          <HomeBannerPreview :private-image="selected.previewUrl" />
        </section>
        <form v-if="selected" class="experience-editor asset-form" @submit.prevent="rename">
          <label
            >素材名称<input
              v-model="title"
              maxlength="120"
              required
              :disabled="busy || awaiting || stale"
          /></label>
          <button
            type="submit"
            :disabled="
              busy || awaiting || stale || !title.trim() || selected.title === title.trim()
            "
          >
            保存名称
          </button>
        </form>
        <form
          v-if="!selected?.protected"
          class="experience-editor asset-form"
          @submit.prevent="upload()"
        >
          <label v-if="!selected"
            >素材名称<input
              v-model="title"
              maxlength="120"
              required
              :disabled="busy || awaiting || stale"
          /></label>
          <label>
            {{ selected ? '替换图片文件' : '图片文件' }}
            <input
              ref="fileInput"
              :key="selected?.imageAssetId ?? 'new'"
              type="file"
              accept="image/jpeg,image/png"
              :disabled="busy || awaiting || stale"
              @change="chooseFile"
            />
          </label>
          <p v-if="selected">审核通过后生成新版本，已有轮播、首图和分享配置继续使用原图。</p>
          <p v-if="validation" class="experience-inline-error" role="alert">{{ validation }}</p>
          <button
            type="submit"
            class="business-primary"
            :disabled="
              busy || awaiting || stale || pending || !file || (!selected && !title.trim())
            "
          >
            {{ selected ? '审核并保存新版本' : '审核并上传' }}
          </button>
        </form>
      </template>
      <template v-if="selected">
        <section aria-label="素材引用">
          <h3>使用位置</h3>
          <ul v-if="selected.references.length || selected.shareReferences.length">
            <li v-for="reference in selected.references" :key="reference.kind + reference.id">
              <RouterLink v-if="reference.kind === 'hero'" to="/operations/home-hero"
                >固定首图</RouterLink
              >
              <RouterLink
                v-else
                :to="{ path: '/operations/home-banners', query: { banner: reference.id } }"
              >
                {{ reference.title }}（{{ reference.online ? '已上线' : '已下线' }}）
              </RouterLink>
              <span v-if="reference.imageAssetId !== selected.imageAssetId"> · 使用旧版图</span>
            </li>
            <li v-for="binding in selected.shareReferences" :key="binding.kind">
              <RouterLink
                v-if="
                  admin.canOperateCommunity('share_configuration') ||
                  (binding.kind === 'share_published' && admin.canOperateCommunity('share_history'))
                "
                to="/operations/share-config"
                >分享配置</RouterLink
              >
              <span v-else>分享配置</span>（{{
                binding.kind === 'share_draft' ? '草稿' : '线上版'
              }}）<span v-if="binding.imageAssetId !== selected.imageAssetId"> · 使用旧版图</span>
            </li>
          </ul>
          <p v-else class="experience-muted">没有轮播、首图或分享配置使用该素材。</p>
        </section>
        <section v-if="selected.versions.length > 1" aria-label="图片历史版本">
          <h3>历史图片</h3>
          <div class="asset-history">
            <BannerAssetImage
              v-for="entry in selected.versions.filter(
                (version) => version.id !== selected?.imageAssetId,
              )"
              :key="entry.id"
              :path="entry.previewUrl"
            />
          </div>
        </section>
        <p v-if="selected.protected" class="experience-muted">原始首图可选作背景，保留原文件。</p>
        <p v-else-if="selected.referenceCount" class="experience-muted">
          请先解除全部引用，再删除素材。
        </p>
        <template v-else-if="deleteConfirm">
          <p>确认删除「{{ selected.title }}」及其图片版本？</p>
          <button type="button" :disabled="busy || awaiting || stale" @click="remove">
            确认删除素材
          </button>
          <button type="button" :disabled="busy || awaiting" @click="deleteConfirm = false">
            取消删除
          </button>
        </template>
        <button
          v-else
          type="button"
          :disabled="busy || awaiting || stale"
          @click="deleteConfirm = true"
        >
          删除素材
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.asset-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
  gap: 0.75rem;
  margin-block: 1rem;
  padding: 0;
  list-style: none;
}
.asset-grid button {
  display: grid;
  align-content: start;
  gap: 0.35rem;
  width: 100%;
  text-align: left;
  overflow-wrap: anywhere;
}
.asset-grid :deep(img),
.asset-history :deep(img) {
  width: 100%;
  aspect-ratio: 670 / 340;
  object-fit: cover;
  border-radius: 0.3rem;
}
.asset-history {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr));
  gap: 0.5rem;
}
.asset-form {
  margin-block: 1rem;
  padding-block: 0.75rem;
  border-top: 1px solid var(--border-color);
}
</style>
