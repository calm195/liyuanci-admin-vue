<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import GuideVersionSnapshot from '@/components/GuideVersionSnapshot.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { useGuideImageCheck } from '@/composables/useGuideImageCheck'
import { useGuideSnapshotImages } from '@/composables/useGuideSnapshotImages'
import { ApiError } from '@/services/admin'
import {
  createGuideOperationsClient,
  normalizeGuideDecisionReason,
  reviewStateNames,
  reviewStates,
} from '@/services/guide-operations'
import { createGuideReviewRecovery } from '@/services/guide-review-recovery'
import type { PendingGuideDecision } from '@/services/guide-review-recovery'
import type {
  GuideComment,
  GuideComparison,
  GuideDecision,
  GuideReview,
  ReviewState,
} from '@/services/guide-operations'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime } from '@/utils/admin-time'

type Selection = { type: 'guide'; item: GuideComparison } | { type: 'comment'; item: GuideComment }
type Column = 'submission' | 'released'
const admin = useAdminStore()
const initiallyForbidden = admin.forbidden
const permitted = () => admin.can('review_operator') && admin.forbidden === initiallyForbidden
const tab = ref<'guide' | 'comment'>('guide')
const status = ref<ReviewState | 'all'>('pending')
const reviews = ref<GuideReview[]>([])
const comments = ref<GuideComment[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const selected = ref<Selection | null>(null)
const decision = ref<GuideDecision | ''>('')
const reason = ref('')
const reviewing = ref(false)
const reserving = ref(false)
const recoveryError = ref('')
const recovery = createGuideReviewRecovery(admin.session?.account.id ?? '')

function close() {
  selected.value = null
  imageCheck.reset()
  reviewing.value = false
  decision.value = ''
  reason.value = ''
}
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    reviews.value = []
    comments.value = []
    next.value = null
    extended.value = false
    reserving.value = false
    recoveryError.value = ''
    close()
  }, permitted)
const client = createGuideOperationsClient(token, allowed)
const imageCheck = useGuideImageCheck(
  reloadAfterImageCheck,
  () => allowed() && !busy.value && !awaiting.value,
)
const guide = computed(() => (selected.value?.type === 'guide' ? selected.value.item : null))
const blocked = imageCheck.blocked
const checking = computed(() => imageCheck.phase.value !== 'failed' && blocked.value)
const allowedDecision = computed(
  () =>
    allowed() &&
    !blocked.value &&
    (guide.value
      ? guide.value.status === 'pending'
      : selected.value?.item.status === 'review_pending'),
)

function scopeKey(column: Column) {
  const item = guide.value
  const snapshot = item?.[column]
  return snapshot?.scope.type === 'review'
    ? JSON.stringify([column, item?.id, item?.version, snapshot.scope.attemptId, snapshot.revision])
    : ''
}
function columnImages(column: Column) {
  return useGuideSnapshotImages(
    () => (blocked.value ? null : (guide.value?.[column] ?? null)),
    (id) => imageCheck.missing(scopeKey(column), id),
    allowed,
    (id) => imageCheck.mark(scopeKey(column), id),
  )
}
const submissionImages = columnImages('submission')
const releasedImages = columnImages('released')
const canApprove = computed(
  () => allowedDecision.value && (!guide.value || submissionImages.complete.value),
)
const canReject = computed(() => {
  const submission = guide.value?.submission
  if (!allowedDecision.value) return false
  if (!submission) return true
  return (
    submission.blocks !== null &&
    submission.validImages &&
    submission.imageIds.every((id) => {
      const state = submissionImages.preview.get(id)?.state
      return state === 'ready' || state === 'failed' || state === 'missing'
    })
  )
})
const explanation = computed(() =>
  guide.value ? normalizeGuideDecisionReason(reason.value) : reason.value.trim(),
)
const decisionBusy = computed(() => busy.value || awaiting.value || reserving.value)

function executeDecision(command: PendingGuideDecision, restored: boolean) {
  return write(
    (key, signal) =>
      client.decide(
        { type: 'guide', item: command.item },
        command.decision,
        command.reason,
        key,
        signal,
      ),
    () => load(),
    command.decision === 'approve' ? '审核已通过' : '审核已驳回',
    {
      requireReceipt: true,
      action: '提交审核决定',
      verifyLabel: '核实本次审核决定',
      missing: '该审核任务已不可访问，无法继续核实原决定。',
      recovery: { key: command.key, restored, complete: () => recovery.complete(command) },
    },
  )
}

function restoreDecision() {
  if (!allowed() || decisionBusy.value || stale.value) return
  try {
    const command = recovery.read()
    recoveryError.value = ''
    if (command) {
      close()
      void executeDecision(command, true)
    }
  } catch {
    recoveryError.value = '暂时无法读取本机审核记录，请重试后再提交决定。'
  }
}

function handleRecoveryChange(event: StorageEvent) {
  if (event.key === null || event.key === recovery.storageKey) restoreDecision()
}

async function submitGuideDecision(command: PendingGuideDecision) {
  reserving.value = true
  try {
    const stored = await recovery.reserve(command, () => {
      const current = guide.value
      return (
        reviewing.value &&
        !stale.value &&
        current?.id === command.item.id &&
        current.version === command.item.version &&
        (command.decision === 'approve' ? canApprove.value : canReject.value)
      )
    })
    if (!stored || !allowed()) return
    const restored = stored.key !== command.key
    if (restored) close()
    await executeDecision(stored, restored)
  } catch {
    if (allowed()) recoveryError.value = '无法在本机保留审核决定。请重试后再提交。'
  } finally {
    reserving.value = false
  }
}

function reloadAfterImageCheck() {
  const previous = guide.value
  if (!previous) return imageCheck.reset()
  void read(
    (signal) => client.review(previous, signal),
    (item) => {
      if (
        item.version !== previous.version ||
        item.submission.revision !== previous.submission.revision ||
        item.status !== previous.status
      ) {
        reviewing.value = false
        decision.value = ''
        reason.value = ''
      }
      selected.value = { type: 'guide', item }
      imageCheck.resolved()
    },
    false,
    (cause) => {
      if (cause instanceof ApiError && cause.status === 404) {
        reviews.value = reviews.value.filter((row) => row.id !== previous.id)
        close()
      } else imageCheck.failed()
    },
  )
}

function load(cursor: string | null = null, interactive = false, background = false) {
  if (!cursor && !background) {
    next.value = null
    comments.value = []
    reviews.value = []
    close()
  }
  if (tab.value === 'comment')
    return read(
      (signal) => client.commentReviews(cursor, status.value, signal),
      (data) => {
        comments.value = cursor ? [...comments.value, ...data.items] : data.items
        next.value = data.next
        extended.value = !!cursor
      },
      interactive,
    )
  return read(
    (signal) => client.reviews(cursor, status.value, signal),
    (data) => {
      reviews.value = cursor ? [...reviews.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
    },
    interactive,
  )
}

function openGuide(row: GuideReview) {
  return read(
    (signal) => client.review(row, signal),
    (item) => {
      close()
      selected.value = { type: 'guide', item }
    },
    true,
  )
}

function openComment(row: GuideComment) {
  close()
  selected.value = { type: 'comment', item: row }
}

function closeReview() {
  reviewing.value = false
  decision.value = ''
  reason.value = ''
  if (stale.value) void load()
}

function openDecision() {
  if (allowedDecision.value && !decisionBusy.value && !stale.value) reviewing.value = true
}
function save() {
  const current = selected.value
  const choice = decision.value
  if (
    !reviewing.value ||
    !current ||
    !choice ||
    decisionBusy.value ||
    stale.value ||
    recoveryError.value ||
    !allowedDecision.value ||
    (choice === 'approve' && !canApprove.value) ||
    (choice === 'reject' && (!canReject.value || !explanation.value))
  )
    return
  const requestReason = choice === 'reject' ? explanation.value : ''
  if (current.type === 'guide') {
    return submitGuideDecision({
      item: { id: current.item.id, guideId: current.item.guideId, version: current.item.version },
      decision: choice,
      reason: requestReason,
      key: globalThis.crypto.randomUUID(),
    })
  }
  return write(
    (key, signal) => client.decide(current, choice, requestReason, key, signal),
    () => load(),
    choice === 'approve' ? '审核已通过' : '审核已驳回',
  )
}
function guideStatus(row: GuideReview) {
  return row.status === 'approved' && row.automatic ? '自动通过' : reviewStateNames[row.status]
}
function commentStatus(value: string) {
  if (value === 'review_pending') return reviewStateNames.pending
  if (value === 'published') return reviewStateNames.approved
  const known = reviewStates.find((state) => state === value)
  return known ? reviewStateNames[known] : value
}
onMounted(() => {
  restoreDecision()
  if (!awaiting.value) void load()
  globalThis.addEventListener('storage', handleRecoveryChange)
})
onBeforeUnmount(() => globalThis.removeEventListener('storage', handleRecoveryChange))
watch([decisionBusy, stale], ([occupied, changed]) => {
  if (!allowed() || occupied) return
  if (changed && !selected.value) void load()
  else if (!changed) restoreDecision()
})
useAutomaticRefresh(
  () => load(null, false, true),
  () => allowed() && !extended.value && !busy.value && !awaiting.value && !selected.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="攻略审核">
    <WorkspaceHeading title="攻略审核" description="审核攻略送审快照、评论与回复。" />
    <CommunityFeedback
      :notice-only="!!selected"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <p v-if="recoveryError && !reviewing" class="experience-inline-error" role="alert">
      {{ recoveryError }}
      <button type="button" @click="restoreDecision">重试读取本机审核记录</button>
    </p>
    <section
      class="experience-panel experience-table-panel"
      aria-label="攻略审核队列"
      :aria-busy="busy"
    >
      <div class="experience-filters">
        <label>
          审核类型
          <select v-model="tab" :disabled="busy || awaiting" @change="load(null, true)">
            <option value="guide">攻略稿件</option>
            <option value="comment">评论与回复</option>
          </select>
        </label>
        <label>
          审核状态
          <select v-model="status" :disabled="busy || awaiting" @change="load(null, true)">
            <option value="all">全部状态</option>
            <option v-for="value in reviewStates" :key="value" :value="value">
              {{ reviewStateNames[value] }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="busy && !reviews.length && !comments.length" role="status">正在读取审核记录…</p>
      <p
        v-if="!busy && !awaiting && !error && !reviews.length && !comments.length"
        class="experience-empty"
      >
        暂无符合条件的审核记录
      </p>
      <div v-if="reviews.length || comments.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">攻略</th>
              <th scope="col">作者</th>
              <th scope="col">状态</th>
              <th scope="col">送审时间</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody v-if="tab === 'guide'">
            <tr v-for="row in reviews" :key="row.id">
              <th scope="row">{{ row.title }}</th>
              <td>{{ row.author }}</td>
              <td>{{ guideStatus(row) }}</td>
              <td>{{ displayBeijingTime(row.submittedAt) }}</td>
              <td>
                <button type="button" :disabled="busy || awaiting" @click="openGuide(row)">
                  查看送审版本
                </button>
              </td>
            </tr>
          </tbody>
          <tbody v-else>
            <tr v-for="row in comments" :key="row.id">
              <th scope="row">{{ row.guideTitle }}</th>
              <td>{{ row.author }}</td>
              <td>{{ commentStatus(row.status) }}</td>
              <td>{{ displayBeijingTime(row.submittedAt) }}</td>
              <td>
                <button type="button" :disabled="busy || awaiting" @click="openComment(row)">
                  查看{{ row.rootId ? '回复' : '评论' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button v-if="next" type="button" :disabled="busy || awaiting" @click="load(next, true)">
        加载更多审核记录
      </button>
    </section>
    <WorkspaceDrawer
      title="审核详情"
      :open="selected !== null && !reviewing"
      :busy="busy || awaiting"
      @close="close"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <template v-if="blocked">
        <p v-if="checking" role="status">正在重新核对当前攻略和配图权限…</p>
        <button v-else type="button" @click="imageCheck.request()">重试读取审核详情</button>
      </template>
      <template v-else-if="selected?.type === 'guide'">
        <p>投稿人 {{ selected.item.author }} · {{ guideStatus(selected.item) }}</p>
        <div class="guide-versions">
          <GuideVersionSnapshot
            :key="scopeKey('released')"
            :snapshot="selected.item.released"
            heading="当前获批版"
            :preview="releasedImages.preview"
            :original="releasedImages.original"
            @load-image="releasedImages.load"
            @reload="imageCheck.request(true)"
          />
          <GuideVersionSnapshot
            :key="scopeKey('submission')"
            :snapshot="selected.item.submission"
            heading="本次送审版"
            :preview="submissionImages.preview"
            :original="submissionImages.original"
            @load-image="submissionImages.load"
            @reload="imageCheck.request(true)"
          />
        </div>
        <p v-if="selected.item.rejectionReason">驳回原因：{{ selected.item.rejectionReason }}</p>
      </template>
      <template v-else-if="selected?.type === 'comment'">
        <h3>{{ selected.item.guideTitle }}</h3>
        <p>{{ selected.item.author }} · {{ commentStatus(selected.item.status) }}</p>
        <p class="comment-body">{{ selected.item.body }}</p>
      </template>
      <template #footer>
        <button
          v-if="allowedDecision"
          class="business-primary"
          :disabled="decisionBusy || stale"
          @click="openDecision"
        >
          处理审核
        </button>
      </template>
    </WorkspaceDrawer>
    <WorkspaceDrawer
      title="处理审核"
      :open="reviewing"
      :busy="decisionBusy"
      presentation="dialog"
      centered
      @close="closeReview"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="stale" class="experience-inline-error" role="alert">
        审核状态已变化，关闭后将自动读取最新记录。
      </p>
      <p v-if="recoveryError" class="experience-inline-error" role="alert">
        {{ recoveryError }}
        <button type="button" @click="restoreDecision">重试读取本机审核记录</button>
      </p>
      <template v-if="blocked">
        <p v-if="checking" role="status">正在重新核对当前攻略和配图权限…</p>
        <button v-else type="button" @click="imageCheck.request()">重试读取审核详情</button>
      </template>
      <form
        v-if="allowedDecision"
        id="guide-review-decision"
        class="experience-editor"
        @submit.prevent="save"
      >
        <fieldset :disabled="decisionBusy || stale || !!recoveryError">
          <legend>审核决定</legend>
          <p v-if="!canApprove" class="experience-inline-error" role="status">
            请先重试读取送审材料。正文和全部配图均可查看后才能通过。
            <button type="button" @click="imageCheck.request(true)">重试送审材料</button>
          </p>
          <p v-if="!canApprove && canReject" class="experience-muted">
            人工驳回需要填写已核实的内容问题，配图加载故障请重试。
          </p>
          <label class="experience-toggle"
            ><input
              v-model="decision"
              type="radio"
              value="approve"
              :disabled="!canApprove"
            />通过</label
          >
          <label class="experience-toggle"
            ><input
              v-model="decision"
              type="radio"
              value="reject"
              :disabled="!canReject"
            />驳回</label
          >
          <label v-if="decision === 'reject'"
            >驳回原因<textarea v-model="reason" required maxlength="300" />
          </label>
        </fieldset>
      </form>
      <template #footer>
        <button
          v-if="allowedDecision"
          type="submit"
          form="guide-review-decision"
          :class="decision === 'reject' ? 'business-danger' : 'business-primary'"
          :disabled="
            decisionBusy ||
            stale ||
            !!recoveryError ||
            !decision ||
            (decision === 'approve' && !canApprove) ||
            (decision === 'reject' && (!canReject || !explanation))
          "
        >
          {{
            decision === 'approve' ? '确认通过' : decision === 'reject' ? '确认驳回' : '确认决定'
          }}
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.guide-versions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  gap: 1rem;
}
.comment-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
