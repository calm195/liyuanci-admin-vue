<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import FloatingNotice from './FloatingNotice.vue'
import WorkspaceHeading from './WorkspaceHeading.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
import NumberedPagination from './NumberedPagination.vue'
import { useAdminStore } from '@/stores/admin'
import { useLearningCommentCommands } from '@/stores/learning-comment-commands'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { ApiError } from '@/services/admin'
import {
  caseDecisions,
  commentStates,
  createCommentGovernanceClient,
  type CaseDecision,
  type DecisionInput,
  type LearningCommentCase,
  type QueueKind,
} from '@/services/learning-comments'
import { displayBeijingTime } from '@/utils/admin-time'

const props = defineProps<{ kind: QueueKind }>()
const review = computed(() => props.kind === 'comments')
const all = ref(false),
  page = ref(1),
  size = ref(20),
  total = ref(0)
const items = shallowRef<LearningCommentCase[]>([]),
  detail = shallowRef<LearningCommentCase | null>(null)
const reviewOpen = ref(false)
const reviewRetry = ref<HTMLButtonElement | null>(null)
watch(reviewRetry, (button) => button?.focus(), { flush: 'post' })
const selected = ref(''),
  reason = ref(''),
  stale = ref(false)
const listError = ref(''),
  detailError = ref(''),
  decisionError = ref(''),
  receipt = ref('')
const listing = ref(false),
  loading = ref(false),
  writing = ref(false)
const commands = useLearningCommentCommands()
const pending = computed(() => commands.pending[props.kind])
const locked = computed(() => writing.value || !!pending.value)
let listSerial = 0,
  detailSerial = 0
const workspace = useAdminWorkspace(
  () => {
    listSerial++
    detailSerial++
    items.value = []
    detail.value = null
    total.value = 0
    selected.value = ''
    reason.value = ''
    reviewOpen.value = false
    receipt.value = ''
    decisionError.value = ''
    detailError.value = ''
    listError.value = ''
    listing.value = false
    loading.value = false
    writing.value = false
    stale.value = false
  },
  review.value ? 'review_operator' : ['review_operator', 'crisis_operator'],
)
const client = createCommentGovernanceClient(
  useAdminStore().session?.token ?? '',
  workspace.allowed,
)
const { feedback, run } = useOperationFeedback(() => !!(listError.value || detailError.value))
const auditLabels: Record<string, string> = {
  approved: '通过复核',
  rejected: '驳回评论',
  dismissed: '无违规结案',
  offline: '下架评论',
  withdrawn: '作者撤回',
}
const reportDecisions: Record<string, string> = {
  dismissed: '无违规结案',
  offline: '下架并结案',
  withdrawn: '作者撤回后结案',
}
function closeReview() {
  reviewOpen.value = false
  reason.value = ''
}
function resetDetail(id = '') {
  ++detailSerial
  detail.value = null
  selected.value = id
  reason.value = ''
  reviewOpen.value = false
  detailError.value = ''
  decisionError.value = ''
  stale.value = false
  loading.value = false
}
function removeUnavailable(id: string) {
  if (items.value.some((item) => item.id === id)) {
    items.value = items.value.filter((item) => item.id !== id)
    total.value = Math.max(0, total.value - 1)
  }
  resetDetail(id)
}
async function open(id: string) {
  resetDetail(id)
  receipt.value = ''
  const owner = detailSerial
  loading.value = true
  await workspace.run(
    (signal) => client.detail(props.kind, id, signal),
    (result) => {
      if (owner === detailSerial) detail.value = result
    },
    (cause) => {
      if (owner !== detailSerial) return
      if (cause instanceof ApiError && cause.status === 404) removeUnavailable(id)
      detailError.value = reviewErrorMessage(cause)
    },
    () => {
      if (owner === detailSerial) loading.value = false
    },
  )
}
async function load(selectFirst: boolean) {
  const owner = ++listSerial
  listError.value = ''
  listing.value = true
  await workspace.run(
    (signal) => client.list(props.kind, all.value, page.value, size.value, signal),
    async (result) => {
      if (owner !== listSerial) return
      const last = Math.max(1, Math.ceil(result.total / result.page_size))
      if (result.page > last) {
        page.value = last
        await load(selectFirst)
        return
      }
      items.value = result.items
      total.value = result.total
      page.value = result.page
      if (selectFirst) {
        const id = pending.value?.id ?? result.items[0]?.id
        if (id) await open(id)
        else resetDetail()
      }
    },
    (cause) => {
      if (owner === listSerial) {
        items.value = []
        total.value = 0
        listError.value = reviewErrorMessage(cause)
      }
    },
    () => {
      if (owner === listSerial) listing.value = false
    },
  )
}
async function refresh() {
  const snapshot = detail.value
  const owner = detailSerial
  await load(false)
  if (!snapshot || owner !== detailSerial || !workspace.allowed()) return
  await workspace.run(
    (signal) => client.detail(props.kind, snapshot.id, signal),
    (latest) => {
      if (owner !== detailSerial || detail.value !== snapshot) return
      if (
        latest.version !== snapshot.version ||
        latest.comment.version !== snapshot.comment.version
      ) {
        stale.value = true
      }
    },
    (cause) => {
      if (owner !== detailSerial || detail.value !== snapshot) return
      if (cause instanceof ApiError && cause.status === 404) removeUnavailable(snapshot.id)
      detailError.value = reviewErrorMessage(cause)
    },
    () => {},
  )
}
function filter(showAll: boolean, target = 1) {
  if (locked.value) return
  all.value = showAll
  page.value = target
  resetDetail()
  receipt.value = ''
  return run(() => load(true))
}
function resizePage(value: number) {
  size.value = value
  return filter(all.value)
}
function makeDecision(decision: CaseDecision) {
  const current = detail.value
  if (!current?.reviewable || locked.value || stale.value || !workspace.allowed()) return
  const text = reason.value.trim()
  if ((decision === 'rejected' || decision === 'offline') && !text) {
    decisionError.value = '请先填写处理原因。'
    return
  }
  if (Array.from(text).length > 500) {
    decisionError.value = '处理说明最多 500 字。'
    return
  }
  const common = { expected_version: current.version, ...(text ? { reason: text } : {}) }
  const body: DecisionInput =
    decision === 'dismissed' || decision === 'offline'
      ? { ...common, decision, content_version: current.comment.version }
      : { ...common, decision }
  commands.save(props.kind, current.id, body)
  return send()
}
async function send() {
  const command = pending.value
  if (!command || writing.value || !workspace.allowed()) return
  writing.value = true
  decisionError.value = ''
  receipt.value = ''
  await workspace.run(
    (signal) => client.decide(props.kind, command.id, command.body, command.key, signal),
    async (result) => {
      commands.clear(props.kind)
      reviewOpen.value = false
      detail.value = result
      selected.value = result.id
      stale.value = false
      reason.value = ''
      receipt.value = caseDecisions[command.body.decision] + '已完成'
      await load(false)
    },
    (cause) => {
      if (
        cause instanceof ApiError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        ![408, 429].includes(cause.status)
      ) {
        commands.clear(props.kind)
        if (cause.status === 404) {
          removeUnavailable(command.id)
          detailError.value = reviewErrorMessage(cause)
        }
        stale.value = cause.status === 409
        decisionError.value =
          cause.status === 400
            ? '处理说明或字段不符合要求，请核对后提交。'
            : reviewErrorMessage(cause)
      } else
        decisionError.value = describeUnconfirmedOperation(
          cause,
          review.value ? '审核课程评论' : '处理课程评论举报',
        )
    },
    () => {
      writing.value = false
    },
  )
}
onMounted(() => load(true))
useAutomaticRefresh(
  refresh,
  () =>
    workspace.allowed() && !listing.value && !locked.value && !reviewOpen.value && !reason.value,
)
</script>
<template>
  <main v-if="workspace.allowed()" class="experience-page workflow" aria-label="授课体验评论治理">
    <WorkspaceHeading :title="review ? '授课体验评论复核' : '授课体验举报处置'" />
    <FloatingNotice
      v-if="feedback.message"
      :message="feedback.message"
      :tone="feedback.tone"
      :revision="feedback.revision"
    />
    <FloatingNotice v-if="receipt" :message="receipt" tone="success" />
    <FloatingNotice
      v-if="decisionError"
      :message="decisionError"
      :tone="pending ? 'uncertain' : 'warning'"
    />
    <div class="comment-grid">
      <section class="experience-panel" aria-label="授课体验案件列表" :aria-busy="listing">
        <div class="queue-head">
          <h2>{{ review ? '复核队列' : '举报队列' }}</h2>
        </div>
        <div class="status-filter" role="group" aria-label="队列范围">
          <button :aria-pressed="!all" :disabled="locked" @click="filter(false)">
            {{ review ? '待复核' : '待处置' }}
          </button>
          <button :aria-pressed="all" :disabled="locked" @click="filter(true)">全部记录</button>
        </div>
        <p v-if="listError" role="alert">{{ listError }}</p>
        <p v-else-if="!items.length">{{ listing ? '正在读取队列…' : '当前队列为空' }}</p>
        <ul v-else class="queue-list">
          <li v-for="item in items" :key="item.id">
            <button
              :disabled="locked || listing"
              :aria-pressed="selected === item.id"
              @click="run(() => open(item.id))"
            >
              <strong>{{ item.comment.course }}</strong> <span>{{ item.state }}</span>
              <small>{{ item.comment.teacher }} · {{ item.comment.college }}</small>
              <small class="row-preview">{{
                item.report ? item.report.description || item.report.type : item.comment.body
              }}</small>
              <small>{{ displayBeijingTime(item.at) }}</small>
            </button>
          </li>
        </ul>
        <NumberedPagination
          :page="page"
          :page-size="size"
          :total="total"
          :disabled="listing || locked"
          @turn="filter(all, $event)"
          @resize="resizePage"
        />
      </section>
      <section
        class="experience-panel detail-panel"
        aria-label="授课体验案件详情"
        :aria-busy="loading"
      >
        <h2>{{ review ? '评论复核' : '举报详情' }}</h2>
        <p v-if="pending && !writing && !reviewOpen" class="pending-box">
          {{ decisionError || '未收到本次处理的有效回复。' }}
          <button type="button" @click="send">
            {{ review ? '核实本次审核' : '核实本次处置' }}
          </button>
        </p>
        <p v-if="loading">正在读取详情…</p>
        <p v-else-if="detailError" role="alert">
          {{ detailError }}
          <button v-if="selected" @click="run(() => open(selected))">重新读取详情</button>
        </p>
        <template v-else-if="detail">
          <dl class="case-facts">
            <dt>课程</dt>
            <dd>{{ detail.comment.course }}</dd>
            <dt>任课老师</dt>
            <dd>{{ detail.comment.teacher }} · {{ detail.comment.college }}</dd>
            <dt>{{ review ? '提交时间' : '举报时间' }}</dt>
            <dd>{{ displayBeijingTime(detail.at) }}</dd>
            <dt>评论状态</dt>
            <dd>{{ commentStates[detail.comment.status] }}</dd>
          </dl>
          <h3>评论原文</h3>
          <blockquote>{{ detail.comment.body }}</blockquote>
          <template v-if="detail.report">
            <h3>举报信息</h3>
            <dl class="case-facts">
              <dt>举报类型</dt>
              <dd>{{ detail.report.type }}</dd>
              <dt v-if="detail.report.description">举报说明</dt>
              <dd v-if="detail.report.description">{{ detail.report.description }}</dd>
              <dt>举报状态</dt>
              <dd>{{ detail.state }}</dd>
              <dt v-if="detail.report.decision">处置结果</dt>
              <dd v-if="detail.report.decision">
                {{ reportDecisions[detail.report.decision] ?? detail.report.decision }}
              </dd>
            </dl>
          </template>
          <p v-if="detail.report?.reason || detail.comment.reason">
            处理原因 · {{ detail.report?.reason || detail.comment.reason }}
          </p>
          <p v-if="stale" role="alert">
            案件或评论状态已变化。<button @click="run(() => open(selected))">重新核对</button>
          </p>
          <button
            v-else-if="review && detail.reviewable"
            type="button"
            class="business-primary"
            :disabled="locked"
            @click="reviewOpen = true"
          >
            处理审核
          </button>
          <section
            v-else-if="!review && detail.reviewable"
            class="decision-box"
            aria-label="处理决定"
          >
            <label
              >处理说明<textarea
                v-model="reason"
                rows="3"
                :disabled="locked"
                :placeholder="
                  review ? '驳回时请填写原因，便于学生修改。' : '下架时请写明违反的规则及原因。'
                "
              />
            </label>
            <div class="actions">
              <button :disabled="locked" @click="makeDecision('dismissed')">无违规结案</button>
              <button
                class="business-danger"
                :disabled="locked || detail.comment.status !== 'published'"
                @click="makeDecision('offline')"
              >
                下架并结案
              </button>
            </div>
          </section>
          <p v-if="decisionError" role="alert">{{ decisionError }}</p>
          <h3>处理记录</h3>
          <ol v-if="detail.audit.length" class="audit-log">
            <li v-for="(event, index) in detail.audit" :key="index">
              <strong>{{ auditLabels[event.action] ?? event.action }}</strong> ·
              {{ displayBeijingTime(event.at) }}
              <small v-if="event.operator && event.action !== 'withdrawn'"
                >处理人 {{ event.operator }}</small
              >
              <p v-if="event.reason">{{ event.reason }}</p>
            </li>
          </ol>
          <p v-else>暂无处理记录</p>
        </template>
        <p v-else>请选择一条案件查看详情。</p>
      </section>
    </div>
    <WorkspaceDrawer
      :open="reviewOpen"
      title="处理课程评论审核"
      :busy="locked"
      presentation="dialog"
      centered
      @close="closeReview"
    >
      <label>
        审核说明
        <textarea v-model="reason" rows="3" :disabled="locked" placeholder="驳回时请填写原因" />
      </label>
      <p v-if="decisionError" role="alert">{{ decisionError }}</p>
      <template #footer>
        <div class="drawer-actions">
          <button
            v-if="pending && !writing"
            ref="reviewRetry"
            class="business-primary"
            type="button"
            @click="send"
          >
            核实本次审核
          </button>
          <button v-else type="button" data-overlay-close :disabled="locked">取消</button>
          <button
            class="business-danger"
            :disabled="locked || stale"
            @click="makeDecision('rejected')"
          >
            驳回评论
          </button>
          <button
            class="business-primary"
            :disabled="locked || stale"
            @click="makeDecision('approved')"
          >
            通过并公开
          </button>
        </div>
      </template>
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
.comment-grid {
  display: grid;
  grid-template-columns: minmax(250px, 0.8fr) minmax(0, 1.45fr);
  gap: 16px;
  align-items: start;
}
.comment-grid section {
  min-width: 0;
}
.comment-grid h2 {
  font-size: 18px;
  margin: 0;
}
.queue-head,
.actions,
.status-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.queue-head {
  justify-content: space-between;
  margin-bottom: 12px;
}
.status-filter button[aria-pressed='true'],
.queue-list button[aria-pressed='true'] {
  border-color: var(--accent-color);
  color: var(--accent-color);
  background: var(--surface-muted);
}
.queue-list {
  list-style: none;
  margin: 12px 0;
  padding: 0;
  max-height: 60vh;
  overflow: auto;
}
.queue-list button {
  display: grid;
  grid-template-columns: 1fr auto;
  text-align: left;
  width: 100%;
  height: auto;
  white-space: normal;
  word-break: break-word;
  padding: 10px;
  margin-bottom: 5px;
}
.queue-list .row-preview {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.queue-list small {
  grid-column: 1/-1;
}
small,
dt,
.queue-list span {
  color: var(--text-secondary);
  font-size: 12px;
}
.case-facts {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: baseline;
  gap: 5px 12px;
  background: var(--surface-muted);
  padding: 12px;
  border-radius: 8px;
}
dd {
  margin: 0;
}
.detail-panel {
  overflow-wrap: anywhere;
}
.detail-panel h3 {
  margin: 16px 0 6px;
  font-size: 15px;
}
.detail-panel :is(blockquote, dd, p) {
  white-space: pre-wrap;
}
blockquote {
  margin: 8px 0;
  padding: 8px 12px;
  border-left: 3px solid var(--accent-color);
}
.decision-box {
  margin-top: 16px;
}
.decision-box textarea {
  display: block;
  width: 100%;
  margin: 6px 0;
  padding: 8px;
}
.actions {
  justify-content: flex-end;
}
.audit-log {
  padding-left: 18px;
}
.audit-log small {
  display: block;
}
@media (max-width: 1020px) {
  .comment-grid {
    grid-template-columns: 1fr;
  }
  .queue-list {
    max-height: 230px;
  }
}
</style>
