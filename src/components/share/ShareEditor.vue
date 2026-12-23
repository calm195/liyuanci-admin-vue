<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import BannerAssetPicker from '@/components/BannerAssetPicker.vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import ShareBrand from './ShareBrand.vue'
import SharePreview from './SharePreview.vue'
import ShareIcon from './ShareIcon.vue'
import ShareDialog from './ShareDialog.vue'
import ShareReview from './ShareReview.vue'
import ShareNative from './ShareNative.vue'
import SharePosters from './SharePosters.vue'
import ShareHistory from './ShareHistory.vue'
import { tabs, sections, type ShareKind, type ShareTab } from '@/types/share-config'
import { fields, heroName } from '@/utils/share-config'
import { art } from '@/utils/share-preview'
import { newBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'
import type { BannerAsset } from '@/services/event-operations'
import { useShareConfig } from '@/composables/useShareConfig'
import '@/assets/styles/share-config.css'
const {
  workspace,
  draft,
  review,
  picking,
  pickerDirty,
  choosing,
  conflict,
  refreshNeeded,
  canEdit,
  canPublish,
  canRollback,
  canPick,
  published,
  dirty,
  unpublished,
  needsRebase,
  imagePending,
  locked,
  revision,
  currentId,
  hiddenImage,
  hero,
  heroStatus,
  online,
  custom,
  issueMap,
  firstIssue,
  canSave,
  publishReady,
  serverError,
  pendingLabel,
  partialError,
  notify,
  undo,
  refresh,
  checkRelease,
  compare,
  submit,
  allowed,
  busy,
  stale,
  notice,
  feedback,
  error,
  awaiting,
  retry,
} = useShareConfig()
const tab = ref<ShareTab>('brand')
const sample = ref<ShareKind | 'cold' | 'browse'>('brand')
const uploads = useBannerUploads()
const form = ref(newBannerUploadForm())
const selectedAsset = ref<BannerAsset>()
const assetName = computed(() => {
  if ('builtin' in draft.value.hero) return heroName(draft.value.hero)
  return selectedAsset.value?.imageAssetId === currentId.value
    ? selectedAsset.value.title
    : '素材库图片'
})
const issueLabel = computed(() => {
  const key = firstIssue.value
  if (key === 'choose') return '品牌主图'
  const section = draft.value.sections.find((v) => 'item-' + v.key === key)
  return section ? sections[section.key] + '说明' : fields.find(([name]) => key === name)?.[1]
})
const pending = computed(() => uploads.attempts.get('share'))
const message = computed(() => {
  if (awaiting.value)
    return busy.value
      ? '正在' + pendingLabel.value + '，请稍候…'
      : '上次' + pendingLabel.value + '结果待核实，已锁定原请求。'
  if (refreshNeeded.value) return '操作已完成，请重新读取当前配置。'
  if (stale.value) return '配置已由其他人更新，请读取最新版本后重新核对。'
  if (firstIssue.value) return issueLabel.value + ' · ' + issueMap.value[firstIssue.value]
  if (serverError.value) return serverError.value
  if (online.error.value || custom.error.value) return '主图读取失败，暂用内置图预览。'
  if (conflict.value) return '草稿已被其他人更新。请核对差异后再保存。'
  if (needsRebase.value) return '线上版本已变化。请比对差异后重新保存草稿。'
  if (!canEdit.value) return '只读查阅岗可查看线上内容与发布历史。'
  if (hiddenImage.value) return '草稿图片需轮播配置权限，预览暂用内置图。'
  if (!canPublish.value) return '可保存草稿。发布和回滚由超级管理员操作。'
  if (!dirty.value && unpublished.value) return '草稿已保存，发布前线上版本保持不变。'
  return ''
})
function retryImages() {
  online.retry()
  custom.retry()
}
function select(next: ShareTab) {
  tab.value = next
  sample.value = 'brand'
  globalThis.document.scrollingElement?.scrollTo?.(0, 0)
}
async function locate() {
  const key = firstIssue.value
  if (!key) return
  select(key === 'native_title' ? 'native' : 'brand')
  await nextTick()
  globalThis.document.getElementById(key)?.focus()
}
function choose(builtin: 'pond' | 'pavilion') {
  if (locked.value) return
  draft.value.hero = { builtin }
  choosing.value = false
}
function pick(asset: BannerAsset) {
  if (!canPick.value || locked.value) return
  selectedAsset.value = asset
  draft.value.hero = { image_asset_id: asset.imageAssetId }
  picking.value = false
}
function openPicker() {
  if (!canPick.value || locked.value) return
  choosing.value = false
  form.value = pending.value?.form ? { ...pending.value.form } : newBannerUploadForm()
  picking.value = true
}
watch(picking, (open) => {
  if (!open) pickerDirty.value = false
})
</script>
<template>
  <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" notice-only />
  <main v-if="allowed()" id="share-workspace">
    <div v-if="!workspace" class="panel empty-box">
      <ShareIcon :name="busy ? 'clock' : 'alert'" :size="32" />
      <h2>{{ busy ? '正在读取配置…' : '暂时无法读取分享配置' }}</h2>
      <button v-if="!busy" id="retry" class="btn" @click="refresh()">重试</button>
    </div>
    <template v-else>
      <WorkspaceHeading
        title="分享配置"
        class="pagehead"
        description="管理品牌介绍、微信卡片和带码海报。三项设置一起发布。"
        ><template #status
          ><span id="badge" class="status"
            ><span class="badge ok">{{ revision ? '线上第 ' + revision + ' 版' : '包内默认' }}</span
            ><span v-if="canEdit" class="hint">{{
              dirty
                ? '有未保存修改'
                : unpublished
                  ? '草稿第 ' + workspace.draft?.version + ' 版'
                  : '已与线上同步'
            }}</span
            ><span v-else class="badge">只读</span></span
          ></template
        >
        <template v-if="canEdit"
          ><button id="undo" class="link" :disabled="locked || !dirty" @click="undo">
            撤销修改</button
          ><button id="save" class="btn" :disabled="!canSave" @click="submit()">
            保存草稿
          </button></template
        ><button
          v-if="canPublish"
          id="publish"
          class="btn primary"
          :disabled="!publishReady"
          @click="compare('publish')"
        >
          <ShareIcon name="check" :size="16" />发布配置
        </button>
      </WorkspaceHeading>
      <nav class="tabs" aria-label="配置分区">
        <button
          v-for="(label, k) in tabs"
          :key="k"
          :data-tab="k"
          :aria-pressed="tab === k"
          :class="[k, { active: tab === k }]"
          @click="select(k)"
        >
          <ShareIcon v-if="k === 'history'" name="clock" :size="15" />{{ label }}
        </button>
      </nav>
      <div
        v-if="message"
        role="status"
        class="msg"
        :class="{ warn: needsRebase || stale || awaiting, bad: !!firstIssue || !!serverError }"
      >
        {{ message }}
        <div class="actions">
          <button v-if="awaiting && !busy" id="verify" class="link" @click="retry">
            核实原请求
          </button>
          <button
            v-else-if="stale || refreshNeeded"
            id="refresh"
            class="link"
            :disabled="busy"
            @click="refresh(stale && dirty)"
          >
            重新读取
          </button>
          <button v-else-if="firstIssue" id="goto" class="link" @click="locate">定位错误</button>
          <button
            v-else-if="needsRebase && !imagePending"
            id="rebase"
            class="link"
            :disabled="locked"
            @click="compare('rebase')"
          >
            比对线上版本
          </button>
          <button
            v-else-if="online.error.value || custom.error.value"
            class="link"
            @click="retryImages"
          >
            重试
          </button>
        </div>
      </div>
      <p v-if="partialError" class="form-error" role="alert">{{ error }}</p>
      <ShareHistory
        v-if="tab === 'history'"
        :key="revision"
        :revision="revision"
        :can-rollback="canRollback"
        :locked="busy || awaiting || stale || refreshNeeded"
        :dirty="dirty"
        :allowed="allowed"
        @review="checkRelease"
        @outdated="stale = true"
      />
      <div v-else class="grid">
        <ShareBrand
          v-if="tab === 'brand'"
          v-model="draft"
          :locked="locked"
          :can-edit="canEdit"
          :hero="hero"
          :hero-name="assetName"
          :hint="heroStatus"
          :errors="issueMap"
          @choose="choosing = true"
          @minimum="notify('品牌页至少保留一个栏目。', 'error')"
        />
        <ShareNative
          v-else-if="tab === 'native'"
          v-model="draft"
          :locked="locked"
          :error="issueMap['native_title']"
        />
        <SharePosters v-else v-model="draft" :locked="locked" @sample="sample = $event" />
        <SharePreview
          :key="tab"
          v-model="sample"
          :tab="tab"
          :config="draft"
          :published="published"
          :hero="hero"
          :online-hero="online.source.value"
          :can-edit="canEdit"
        />
      </div>
      <ShareReview
        v-if="review"
        :review="review"
        :workspace="workspace"
        :conflict="conflict"
        @close="review = undefined"
        @submit="submit"
      />
      <ShareDialog v-if="choosing && canEdit" title="选择品牌主图" @close="choosing = false">
        <div class="fields">
          <div class="gallery">
            <button
              v-for="(src, key) in art"
              :key="key"
              :aria-pressed="'builtin' in draft.hero && draft.hero.builtin === key"
              :data-asset="key"
              @click="choose(key)"
            >
              <img :src="src" alt="" />{{ heroName({ builtin: key }) }}<small>内置图片</small>
            </button>
            <button
              :disabled="!canPick"
              :aria-pressed="!!currentId"
              data-asset="library"
              @click="openPicker"
            >
              <img v-if="currentId && canPick" :src="hero" alt="" />
              <div v-else class="note">{{ canPick ? '选择图片' : '暂不可用' }}</div>
              素材库<small>{{ canPick ? '已审素材 · 选择版本' : '需轮播配置权限' }}</small>
            </button>
          </div>
          <p class="note">仅可选用内置图片或已审素材的指定版本。品牌预览首次打开时使用包内图片。</p>
        </div>
        <template #footer><button class="btn" @click="choosing = false">取消</button></template>
      </ShareDialog>
    </template>
  </main>
  <WorkspaceDrawer
    v-if="canPick"
    title="更换品牌主图"
    :open="picking"
    presentation="dialog"
    centered
    :guard-route="false"
    :dirty="pickerDirty"
    @close="picking = false"
  >
    <BannerAssetPicker
      source="share"
      :form="form"
      :selected="currentId"
      :disabled="locked"
      @draft-change="pickerDirty = $event"
      @invalidate-selection="form.selection++"
      @select="pick"
    />
  </WorkspaceDrawer>
</template>
