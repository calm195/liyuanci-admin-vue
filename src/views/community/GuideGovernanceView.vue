<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import GuideVersionSnapshot from '@/components/GuideVersionSnapshot.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { useGuideImageCheck } from '@/composables/useGuideImageCheck'
import { useGuideSnapshotImages } from '@/composables/useGuideSnapshotImages'
import { ApiError } from '@/services/admin'
import { createGuideOperationsClient } from '@/services/guide-operations'
import type {
  GuideComment,
  GuideGovernanceDetail,
  GuideGovernanceEntry,
} from '@/services/guide-operations'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime } from '@/utils/admin-time'

type Choice =
  { type: 'guide'; item: GuideGovernanceDetail } | { type: 'comment'; item: GuideComment }
const admin = useAdminStore()
const initiallyForbidden = admin.forbidden
const permitted = () => admin.can('crisis_operator') && admin.forbidden === initiallyForbidden
const tab = ref<'guide' | 'comment'>('guide')
const guides = ref<GuideGovernanceEntry[]>([])
const comments = ref<GuideComment[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const selected = ref<Choice | null>(null)
const editing = ref(false)
const reason = ref('')

function close() {
  selected.value = null
  imageCheck.reset()
  editing.value = false
  reason.value = ''
}
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    guides.value = []
    comments.value = []
    next.value = null
    extended.value = false
    close()
  }, permitted)
const client = createGuideOperationsClient(token, allowed)
const imageCheck = useGuideImageCheck(
  reloadAfterImageCheck,
  () => allowed() && !busy.value && !awaiting.value,
)
const blocked = imageCheck.blocked
const checking = computed(() => imageCheck.phase.value !== 'failed' && blocked.value)
const guide = computed(() => (selected.value?.type === 'guide' ? selected.value.item : null))
const scopeKey = computed(() => {
  const item = guide.value
  return item ? JSON.stringify([item.id, item.version, item.snapshot.revision]) : ''
})
const guideImages = useGuideSnapshotImages(
  () => (blocked.value ? null : (guide.value?.snapshot ?? null)),
  (id) => imageCheck.missing(scopeKey.value, id),
  allowed,
  (id) => imageCheck.mark(scopeKey.value, id),
)

function reloadAfterImageCheck() {
  const previous = guide.value
  if (!previous) return imageCheck.reset()
  void read(
    (signal) => client.governanceDetail(previous.id, signal),
    (item) => {
      if (
        item.version !== previous.version ||
        item.snapshot.revision !== previous.snapshot.revision
      ) {
        editing.value = false
        reason.value = ''
      }
      selected.value = { type: 'guide', item }
      imageCheck.resolved()
    },
    false,
    (cause) => {
      if (cause instanceof ApiError && cause.status === 404) {
        guides.value = guides.value.filter((row) => row.id !== previous.id)
        close()
      } else imageCheck.failed()
    },
  )
}

function load(cursor: string | null = null, interactive = false, background = false) {
  if (!cursor && !background) {
    next.value = null
    guides.value = []
    comments.value = []
    close()
  }
  if (tab.value === 'comment')
    return read(
      (signal) => client.commentGovernance(cursor, signal),
      (data) => {
        comments.value = cursor ? [...comments.value, ...data.items] : data.items
        next.value = data.next
        extended.value = !!cursor
      },
      interactive,
    )
  return read(
    (signal) => client.governance(cursor, signal),
    (data) => {
      guides.value = cursor ? [...guides.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
    },
    interactive,
  )
}
function selectTab(value: typeof tab.value) {
  tab.value = value
  return load(null, true)
}
function choose(choice: Choice, action: boolean) {
  imageCheck.reset()
  reason.value = ''
  selected.value = choice
  editing.value = action
}
function openGuide(row: GuideGovernanceEntry, action: boolean) {
  return read(
    (signal) => client.governanceDetail(row.id, signal),
    (item) => choose({ type: 'guide', item }, action && item.hidden === row.hidden),
    'failure-only',
  )
}
function commentKind(row: GuideComment) {
  return row.rootId ? '回复' : '评论'
}
function commentVisibility(hidden: boolean | undefined) {
  if (hidden === undefined) return '状态请在更新后核对'
  return hidden ? '已隐藏' : '未隐藏'
}
function actionLabel(choice: Choice) {
  if (choice.type === 'guide') return choice.item.hidden ? '恢复展示' : '下架攻略'
  return `${choice.item.hidden ? '恢复' : '隐藏'}${commentKind(choice.item)}`
}
function actionImpact(choice: Choice) {
  if (choice.type === 'guide')
    return choice.item.hidden
      ? '按当前公开资格恢复展示，并重新参与首页排名。'
      : '攻略将从小程序公开详情、列表与首页推荐移除。'
  return choice.item.hidden
    ? '解除这条内容的隐藏，并按攻略和发言的公开资格重新计算热度。'
    : '这条内容将从公开评论中移除，并重新计算热度。'
}
function update() {
  const current = selected.value
  const explanation = reason.value.trim()
  if (
    !allowed() ||
    !editing.value ||
    blocked.value ||
    !current ||
    current.item.hidden === undefined ||
    !explanation
  )
    return
  const item = { id: current.item.id, version: current.item.version, hidden: current.item.hidden }
  return write(
    (key, signal) => client.setVisibility(current.type, item, explanation, key, signal),
    () => load(),
    (result, verified) => {
      const hidden = result['hidden']
      if (current.type === 'comment')
        return `原操作已受理，当前${commentKind(current.item)}${commentVisibility(
          typeof hidden === 'boolean' ? hidden : undefined,
        )}。`
      if (verified || hidden === item.hidden) {
        return `原操作已受理，当前攻略${hidden === true ? '已下架' : hidden === false ? '未下架' : '状态请在更新后核对'}。`
      }
      return item.hidden ? '已恢复攻略展示' : '已下架攻略'
    },
  )
}
onMounted(() => void load())
useAutomaticRefresh(
  () => load(null, false, true),
  () => allowed() && !extended.value && !busy.value && !awaiting.value && !selected.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="攻略与评论管理">
    <WorkspaceHeading
      title="攻略与评论管理"
      description="管理已公开的攻略、评论及回复。送审稿件在「攻略审核」处理。"
    >
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!selected"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <section
      class="experience-panel experience-table-panel"
      aria-label="攻略与评论列表"
      :aria-busy="busy"
    >
      <div class="experience-filters" aria-label="管理对象" role="group">
        <button
          v-for="option in [
            { id: 'guide', label: '攻略管理' },
            { id: 'comment', label: '评论管理' },
          ] as const"
          :key="option.id"
          type="button"
          :class="{ 'business-primary': tab === option.id }"
          :disabled="busy || awaiting"
          :aria-pressed="tab === option.id"
          @click="selectTab(option.id)"
        >
          {{ option.label }}
        </button>
      </div>
      <p v-if="busy && !guides.length && !comments.length" role="status">正在读取治理对象…</p>
      <p v-if="!busy && !error && !guides.length && !comments.length" class="experience-empty">
        暂无可处置的对象
      </p>
      <div v-if="guides.length || comments.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">攻略</th>
              <th scope="col">治理状态</th>
              <th scope="col">对象信息</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody v-if="tab === 'guide'">
            <tr v-for="row in guides" :key="row.id">
              <th scope="row">{{ row.title }}</th>
              <td>{{ row.hidden ? '已下架' : '未下架' }}</td>
              <td>
                {{
                  row.firstPublishedAt ? displayBeijingTime(row.firstPublishedAt) : '暂无公开时间'
                }}
              </td>
              <td class="governance-actions">
                <button
                  type="button"
                  :disabled="busy || awaiting || stale"
                  @click="openGuide(row, false)"
                >
                  查看详情
                </button>
                <button
                  type="button"
                  :disabled="busy || awaiting || stale"
                  @click="openGuide(row, true)"
                >
                  {{ row.hidden ? '恢复展示' : '下架攻略' }}
                </button>
              </td>
            </tr>
          </tbody>
          <tbody v-else>
            <tr v-for="row in comments" :key="row.id">
              <th scope="row">{{ row.guideTitle }}</th>
              <td>{{ commentVisibility(row.hidden) }}</td>
              <td>{{ row.author }} · {{ commentKind(row) }}</td>
              <td class="governance-actions">
                <button
                  type="button"
                  :disabled="busy || awaiting || stale"
                  @click="choose({ type: 'comment', item: row }, false)"
                >
                  查看详情
                </button>
                <button
                  type="button"
                  :disabled="busy || awaiting || stale || row.hidden === undefined"
                  @click="choose({ type: 'comment', item: row }, true)"
                >
                  {{ row.hidden ? '恢复' : '隐藏' }}{{ commentKind(row) }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="next"
        type="button"
        :disabled="busy || awaiting || stale"
        @click="load(next, true)"
      >
        加载更多对象
      </button>
    </section>
    <WorkspaceDrawer
      :title="editing && selected ? actionLabel(selected) : '查看详情'"
      :open="selected !== null"
      :busy="busy || awaiting"
      @close="close"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="stale">当前对象已变更。</p>
      <template v-if="blocked">
        <p v-if="checking" role="status">正在重新核对当前攻略和配图权限…</p>
        <AutomaticRead v-else @read="imageCheck.request()" />
      </template>
      <template v-else-if="selected">
        <p>
          当前状态：{{
            selected.type === 'guide'
              ? selected.item.hidden
                ? '已下架'
                : '未下架'
              : commentVisibility(selected.item.hidden)
          }}
        </p>
        <GuideVersionSnapshot
          v-if="selected.type === 'guide'"
          :key="scopeKey"
          heading="当前已审版本"
          :snapshot="selected.item.snapshot"
          :preview="guideImages.preview"
          :original="guideImages.original"
          @load-image="guideImages.load"
          @reload="imageCheck.request(true)"
        />
        <section v-else>
          <h3>{{ selected.item.guideTitle }}</h3>
          <p>
            {{ selected.item.author }} · {{ commentKind(selected.item) }} ·
            {{ displayBeijingTime(selected.item.submittedAt) }}
          </p>
          <p class="comment-body">{{ selected.item.body }}</p>
        </section>
        <form
          v-if="editing"
          id="guide-governance-editor"
          class="experience-editor"
          @submit.prevent="update"
        >
          <p>{{ actionImpact(selected) }}</p>
          <label>
            操作原因
            <textarea
              v-model="reason"
              required
              maxlength="300"
              :disabled="busy || awaiting || stale"
            />
          </label>
        </form>
      </template>
      <template #footer>
        <button
          v-if="selected && editing && !blocked"
          type="submit"
          form="guide-governance-editor"
          class="business-primary"
          :disabled="busy || awaiting || stale || !reason.trim()"
        >
          确认{{ actionLabel(selected) }}
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.comment-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.governance-actions button {
  margin: 0.15rem 0.4rem 0.15rem 0;
}
</style>
