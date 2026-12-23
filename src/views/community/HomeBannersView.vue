<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import BannerAssetImage from '@/components/BannerAssetImage.vue'
import BannerAssetPicker from '@/components/BannerAssetPicker.vue'
import HomeBannerPreview from '@/components/HomeBannerPreview.vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import BannerUploadFeedback from '@/components/BannerUploadFeedback.vue'
import { newBannerUploadForm, useBannerUploads } from '@/stores/bannerUploads'
import type { BannerUploadForm, RotationDraft } from '@/stores/bannerUploads'
import { officialArticleURL } from '@/utils/wechat-article'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import {
  bannerKindLabels,
  bannerKinds,
  createEventOperationsClient,
} from '@/services/event-operations'
import type {
  BannerAsset,
  BannerInput,
  BannerTarget,
  OperationBanner,
  OperationEvent,
} from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'

const route = useRoute()
const admin = useAdminStore()
const permitted = () => admin.canOperateCommunity('banner_configuration')
const rows = ref<OperationBanner[]>([])
const events = ref<OperationEvent[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const eventNext = ref<string | null>(null)
const draft = ref<RotationDraft | null>(null)
const initialDraft = ref('')
const changedDraft = computed(
  () => !!draft.value && JSON.stringify(draft.value) !== initialDraft.value,
)
const selected = ref<OperationBanner | null>(null)
const deleting = ref<OperationBanner | null>(null)
const deletedListNeedsRefresh = ref(false)
const uploads = useBannerUploads()
const form = ref(newBannerUploadForm())
const pendingHere = computed(() => uploads.attempts.get('rotation')?.form.id === form.value.id)
const imageReady = ref('')
const articlePreview = computed(() =>
  draft.value?.kind === 'article' ? officialArticleURL(draft.value.target) : null,
)
const needsVerifiedImage = computed(() => {
  const value = draft.value
  return !!value && (!selected.value || selected.value.imageAssetId !== value.image || value.online)
})
function imageAvailability(ready: boolean, path: string) {
  if (path === draft.value?.preview) imageReady.value = ready ? path : ''
}
watch(
  () => draft.value?.preview,
  () => {
    imageReady.value = ''
  },
  { flush: 'sync' },
)
const formError = ref('')
function preserveDraft() {
  if (permitted() && draft.value && uploads.ownsDraft('rotation', form.value.id)) {
    uploads.rotationDrafts.set(form.value.id, {
      form: { ...form.value },
      value: { ...draft.value },
      selected: selected.value,
    })
  }
}
function closeEditor() {
  preserveDraft()
  close()
  if (stale.value) void load()
}
function close() {
  form.value = newBannerUploadForm()
  draft.value = null
  initialDraft.value = ''
  selected.value = null
  formError.value = ''
}
onBeforeUnmount(preserveDraft)
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    rows.value = []
    events.value = []
    next.value = null
    extended.value = false
    deletedListNeedsRefresh.value = false
    eventNext.value = null
    close()
    deleting.value = null
  }, permitted)
const client = createEventOperationsClient(token, allowed)

function load(cursor: string | null = null, interactive = false) {
  return read(
    (signal) => client.listBanners(cursor, signal),
    (data) => {
      rows.value = cursor ? [...rows.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
      if (!cursor) {
        deletedListNeedsRefresh.value = false
        preserveDraft()
        close()
        deleting.value = null
      }
    },
    interactive,
  )
}
function moreEvents() {
  return read(
    (signal) => client.bannerEvents(eventNext.value, signal),
    (data) => {
      events.value = [...events.value, ...data.items]
      eventNext.value = data.next
    },
    true,
  )
}

async function edit(
  row: OperationBanner | null = null,
  restored?: { value: RotationDraft; form: BannerUploadForm },
) {
  await read(
    (signal) => client.bannerEvents(null, signal),
    (eventPage) => {
      events.value = eventPage.items
      eventNext.value = eventPage.next
      preserveDraft()
      form.value = restored ? { ...restored.form } : newBannerUploadForm()
      selected.value = row
      const target = row?.target
      const initial: RotationDraft = {
        title: row?.title ?? '',
        image: row?.imageAssetId ?? '',
        preview: row?.previewUrl ?? '',
        kind: target?.kind ?? 'event',
        target:
          target?.kind === 'event'
            ? target.event_id
            : target?.kind === 'article'
              ? target.article_url
              : (target?.original_id ?? ''),
        position: row?.position ?? 1,
        online: row?.online ?? false,
        profileConfirmed: false,
      }
      initialDraft.value = JSON.stringify(initial)
      draft.value = restored ? { ...restored.value } : initial
      if (restored) uploads.rotationDrafts.delete(restored.form.id)
      formError.value = ''
    },
    true,
  )
}

function resumeDraft(id: string) {
  const saved = uploads.rotationDrafts.get(id)
  if (!saved) return
  return edit(saved.selected, saved)
}

function selectImage(asset: BannerAsset) {
  if (!draft.value) return
  draft.value.image = asset.imageAssetId
  draft.value.preview = asset.previewUrl
}

function remove(row: OperationBanner) {
  if (row.online) return
  return write(
    (key, signal) => client.removeBanner(row, key, signal),
    async () => {
      rows.value = rows.value.filter((item) => item.id !== row.id)
      deleting.value = null
      deletedListNeedsRefresh.value = true
      await load()
    },
    '轮播已删除',
    {
      action: '删除轮播',
      verifyLabel: '核实本次删除',
      refreshFailure: '轮播已删除，列表暂时未更新。',
    },
  )
}

function changeKind() {
  if (draft.value) {
    draft.value.target = ''
    draft.value.profileConfirmed = false
  }
  formError.value = ''
}

function bannerTarget(value: RotationDraft): BannerTarget | null {
  const target = value.target.trim()
  if (!target) return null
  if (value.kind === 'event') return { kind: 'event', event_id: target }
  if (value.kind === 'profile')
    return /^gh_[A-Za-z0-9_]{1,64}$/u.test(target) ? { kind: 'profile', original_id: target } : null
  return articlePreview.value ? { kind: 'article', article_url: articlePreview.value } : null
}

function save() {
  const value = draft.value
  if (!value) return
  if (needsVerifiedImage.value && (!value.preview || imageReady.value !== value.preview)) {
    formError.value = '请选择能正常预览的已审核素材。'
    return
  }
  const target = bannerTarget(value)
  if (target?.kind === 'profile' && value.online && !value.profileConfirmed) {
    formError.value = '请先核对该公众号与小程序的主体关系。'
    return
  }
  if (
    !target ||
    !value.title.trim() ||
    !value.image ||
    !Number.isSafeInteger(value.position) ||
    value.position < 0
  ) {
    formError.value = '请选择已审核素材，填写标题、有效跳转目标和非负整数顺序。'
    return
  }
  formError.value = ''
  const current = selected.value
  const input: BannerInput = {
    title: value.title.trim(),
    image_asset_id: value.image,
    target,
    position: value.position,
    online: value.online,
    ...(target.kind === 'profile' && value.online ? { profile_eligibility_confirmed: true } : {}),
  }
  return write(
    (key, signal) => client.saveBanner(input, current, key, signal),
    async () => {
      uploads.rotationDrafts.delete(form.value.id)
      uploads.accepted.delete(form.value.id)
      close()
      await load()
    },
    '轮播设置已保存',
    current ? undefined : { missing: '原轮播已失效，列表更新后核对。' },
  )
}
onMounted(async () => {
  await load()
  const id = route.query['banner']
  const match = typeof id === 'string' ? rows.value.find((row) => row.id === id) : undefined
  if (match) await edit(match)
})
useAutomaticRefresh(
  () => load(null, false),
  () =>
    allowed() &&
    !extended.value &&
    !busy.value &&
    !awaiting.value &&
    !draft.value &&
    !deleting.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="首页轮播">
    <WorkspaceHeading title="首页轮播" description="固定首图之后，运营轮播按顺序展示。">
      <template v-if="!draft">
        <button
          v-for="saved in uploads.rotationDrafts.values()"
          :key="saved.form.id"
          type="button"
          :disabled="busy || awaiting"
          @click="resumeDraft(saved.form.id)"
        >
          继续编辑轮播{{
            uploads.rotationDrafts.size > 1 ? ` · ${saved.value.title || '未命名'}` : ''
          }}
        </button>
      </template>
      <button type="button" class="business-primary" :disabled="busy || awaiting" @click="edit()">
        新增轮播
      </button>
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!draft || !!deleting"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <AutomaticRead v-if="deletedListNeedsRefresh && error && !busy && !awaiting" @read="load()" />
    <BannerUploadFeedback
      source="rotation"
      :notice-only="!!draft"
      @verify="uploads.verify('rotation')"
    />
    <section
      class="experience-panel experience-table-panel"
      aria-label="运营轮播列表"
      :aria-busy="busy"
    >
      <div class="experience-toolbar"></div>
      <div v-if="rows.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">顺序</th>
              <th scope="col">素材与标题</th>
              <th scope="col">跳转类型</th>
              <th scope="col">状态</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>{{ row.position }}</td>
              <th scope="row">
                <span class="banner-line"
                  ><BannerAssetImage v-if="row.previewUrl" :path="row.previewUrl" />
                  <img v-else :src="row.imageUrl" alt="" referrerpolicy="no-referrer" />
                  {{ row.title }}</span
                >
              </th>
              <td>{{ bannerKindLabels[row.target.kind] }}</td>
              <td>{{ row.online ? '已上线' : '已下线' }}</td>
              <td>
                <button type="button" :disabled="busy || awaiting" @click="edit(row)">
                  编辑轮播
                </button>
                <button
                  v-if="!row.online"
                  type="button"
                  :disabled="busy || awaiting || stale"
                  @click="deleting = row"
                >
                  删除轮播
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!rows.length && !busy && !error" class="experience-empty">暂无运营轮播</p>
      <button v-if="next" type="button" :disabled="busy || awaiting" @click="load(next, true)">
        加载更多轮播
      </button>
    </section>

    <WorkspaceDrawer
      title="删除轮播"
      :open="deleting !== null"
      :busy="busy || awaiting"
      presentation="dialog"
      centered
      @close="deleting = null"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="deleting">删除已下线的「{{ deleting.title }}」？原活动与投稿仍可查看。</p>

      <template #footer>
        <button
          v-if="deleting"
          type="button"
          class="business-danger"
          :disabled="busy || awaiting || stale"
          @click="remove(deleting)"
        >
          确认删除轮播
        </button>
      </template>
    </WorkspaceDrawer>

    <WorkspaceDrawer
      :title="selected ? '编辑轮播' : '新增轮播'"
      :open="draft !== null"
      :busy="busy || awaiting"
      :dirty="pendingHere ? false : changedDraft || undefined"
      @close="closeEditor"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="stale">轮播已发生变化。关闭编辑后将自动读取最新列表。</p>
      <template v-if="draft">
        <BannerAssetPicker
          source="rotation"
          :form="form"
          inline-upload-feedback
          :selected="draft.image"
          :preview-path="draft.preview"
          :disabled="busy || awaiting || stale"
          @invalidate-selection="form.selection++"
          @select="selectImage"
        />
        <form id="home-banner-editor" class="experience-editor" @submit.prevent="save">
          <fieldset :disabled="busy || awaiting || stale">
            <legend>轮播信息</legend>
            <label>标题<input v-model="draft.title" required /></label>
            <label>
              跳转类型
              <select v-model="draft.kind" @change="changeKind">
                <option v-for="kind in bannerKinds" :key="kind" :value="kind">
                  {{ bannerKindLabels[kind] }}
                </option>
              </select>
            </label>
            <label v-if="draft.kind === 'event'">
              已发布活动
              <select v-model="draft.target" required>
                <option value="">请选择活动</option>
                <option
                  v-if="draft.target && !events.some((event) => event.id === draft?.target)"
                  :value="draft.target"
                >
                  当前关联活动
                </option>
                <option v-for="event in events" :key="event.id" :value="event.id">
                  {{ event.title }}
                </option>
              </select>
            </label>
            <button v-if="draft.kind === 'event' && eventNext" type="button" @click="moreEvents">
              加载更多活动
            </button>
            <label v-if="draft.kind === 'article'"
              >正式文章地址<textarea
                v-model="draft.target"
                rows="2"
                inputmode="url"
                required
                :aria-invalid="!!draft.target && !articlePreview"
                @input="formError = ''"
              />
            </label>
            <template v-if="draft.kind === 'article'">
              <a
                v-if="articlePreview"
                :href="articlePreview"
                target="_blank"
                rel="noopener noreferrer"
              >
                预览公众号文章
              </a>
              <p v-else-if="draft.target.trim()" class="experience-inline-error">
                请填写正式的微信文章链接。
              </p>
            </template>
            <label v-if="draft.kind === 'profile'"
              >公众号原始 ID<input
                v-model="draft.target"
                required
                @input="draft.profileConfirmed = false"
            /></label>
            <label v-if="draft.kind === 'profile' && draft.online" class="experience-toggle">
              <input v-model="draft.profileConfirmed" type="checkbox" required />
              已在微信平台确认公众号为同主体或关联主体
            </label>
            <label
              >展示顺序<input
                v-model.number="draft.position"
                type="number"
                min="0"
                step="1"
                required
            /></label>
            <label class="experience-toggle"
              ><input v-model="draft.online" type="checkbox" />上线轮播</label
            >
          </fieldset>
          <p v-if="formError" role="alert" class="experience-inline-error">{{ formError }}</p>
        </form>
        <section aria-label="首页裁切预览">
          <h3>首页裁切预览</h3>
          <HomeBannerPreview
            :title="draft.title.trim()"
            :private-image="draft.preview"
            :image="selected?.imageAssetId === draft.image ? selected.imageUrl : ''"
            @availability="imageAvailability"
          />
        </section>
      </template>
      <template #footer>
        <button
          type="submit"
          class="business-primary"
          form="home-banner-editor"
          :disabled="
            busy ||
            awaiting ||
            stale ||
            (needsVerifiedImage && (!draft?.preview || draft.preview !== imageReady)) ||
            (draft?.kind === 'article' && !articlePreview)
          "
        >
          保存轮播
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.banner-line {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  overflow-wrap: anywhere;
}
.banner-line :deep(img) {
  width: 4rem;
  height: 2.1rem;
  object-fit: cover;
  border-radius: 0.35rem;
}
</style>
