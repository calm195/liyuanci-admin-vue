<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutoSearch } from '@/composables/useAutoSearch'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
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
  commentSources,
  type CaseRef,
  type SourceFilter,
  commentStates,
  createCommentGovernanceClient,
  type CaseDecision,
  type DecisionInput,
  type LearningCommentCase,
  type QueueKind,
} from '@/services/learning-comments'
import { displayBeijingTime } from '@/utils/admin-time'

const props = withDefaults(defineProps<{ kind: QueueKind; initialSource?: SourceFilter }>(), {
  initialSource: 'offering',
})
const source = ref<SourceFilter>(props.initialSource)
const sourceTitle = computed(() =>
  source.value === 'all' ? '课程评论' : commentSources[source.value],
)
const keyword = ref('')
const appliedKeyword = ref('')
const tooLong = computed(() => Array.from(keyword.value.trim()).length > 50)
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
const selected = shallowRef<CaseRef | null>(null),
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
const decisionBlocked = computed(
  () =>
    locked.value ||
    loading.value ||
    !!detailError.value ||
    stale.value ||
    !detail.value?.reviewable,
)
let listSerial = 0,
  detailSerial = 0
const workspace = useAdminWorkspace(
  () => {
    listSerial++
    detailSerial++
    items.value = []
    detail.value = null
    total.value = 0
    selected.value = null
    keyword.value = ''
    appliedKeyword.value = ''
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
const confirmChange = useUnsavedChanges(
  () => !review.value && !!reason.value,
  '放弃当前举报的处理说明？',
  { busy: () => !review.value && locked.value },
)
function sameCase(a: CaseRef, b: CaseRef | null) {
  return a.id === b?.id && a.source === b.source
}
function resetDetail(target: CaseRef | null = null) {
  ++detailSerial
  detail.value = null
  selected.value = target
  reason.value = ''
  reviewOpen.value = false
  detailError.value = ''
  decisionError.value = ''
  stale.value = false
  loading.value = false
}
function removeUnavailable(target: CaseRef) {
  if (items.value.some((item) => sameCase(item, target))) {
    items.value = items.value.filter((item) => !sameCase(item, target))
    total.value = Math.max(0, total.value - 1)
  }
  resetDetail(target)
}
async function open(target: CaseRef) {
  const draft = !review.value && sameCase(target, selected.value) ? reason.value : ''
  resetDetail(target)
  reason.value = draft
  receipt.value = ''
  const owner = detailSerial
  loading.value = true
  await workspace.run(
    (signal) => client.detail(props.kind, target, signal),
    (result) => {
      if (owner === detailSerial) detail.value = result
    },
    (cause) => {
      if (owner !== detailSerial) return
      if (cause instanceof ApiError && cause.status === 404) removeUnavailable(target)
      detailError.value = reviewErrorMessage(cause)
    },
    () => {
      if (owner === detailSerial) loading.value = false
    },
  )
}
async function load(selectFirst: boolean) {
  const owner = ++listSerial
  const search = appliedKeyword.value
  listError.value = ''
  listing.value = true
  await workspace.run(
    (signal) =>
      client.list(props.kind, source.value, all.value, page.value, size.value, signal, search),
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
        const target = pending.value ?? result.items[0]
        if (target) await open(target)
        else resetDetail()
      }
    },
    (cause) => {
      if (owner === listSerial) {
        items.value = []
        total.value = 0
        listError.value =
          search && cause instanceof ApiError && cause.status === 400
            ? '检索范围过大，请先按评论对象或处理状态缩小范围。'
            : reviewErrorMessage(cause)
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
    (signal) => client.detail(props.kind, snapshot, signal),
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
      if (cause instanceof ApiError && cause.status === 404) removeUnavailable(snapshot)
      detailError.value = reviewErrorMessage(cause)
    },
    () => {},
  )
}
async function selectCase(target: CaseRef | null) {
  if (!target || locked.value) return
  // 同一来源、同一案件只重新核对版本，保留尚未提交的处理说明。
  if (!sameCase(target, selected.value) && !(await confirmChange())) return
  if (!workspace.allowed()) return
  return run(() => open(target))
}
const automatic = useAutoSearch(
  () => filter(all.value),
  () =>
    workspace.allowed() &&
    !locked.value &&
    !reviewOpen.value &&
    !reason.value &&
    appliedKeyword.value !== keyword.value.trim(),
)
async function filter(
  showAll: boolean,
  target = 1,
  next = source.value,
  pageSize = size.value,
  reset = false,
) {
  automatic.cancel()
  if (locked.value || (!reset && tooLong.value) || !(await confirmChange()) || !workspace.allowed())
    return
  const search = reset ? '' : keyword.value.trim()
  if (search !== appliedKeyword.value) target = 1
  appliedKeyword.value = search
  keyword.value = search
  source.value = next
  size.value = pageSize
  items.value = []
  total.value = 0
  all.value = showAll
  page.value = target
  resetDetail()
  receipt.value = ''
  return run(() => load(true))
}
function changeSource(event: Event) {
  const select = event.target
  if (!(select instanceof HTMLSelectElement)) return
  const next = select.value
  select.value = source.value
  if (next === 'all' || next === 'course' || next === 'offering') return filter(all.value, 1, next)
}
function makeDecision(decision: CaseDecision) {
  const current = detail.value
  if (!current || decisionBlocked.value || !workspace.allowed()) return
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
  commands.save(props.kind, current, body)
  return send()
}
async function send() {
  const command = pending.value
  if (!command || writing.value || !workspace.allowed()) return
  writing.value = true
  decisionError.value = ''
  receipt.value = ''
  await workspace.run(
    (signal) => client.decide(props.kind, command, command.body, command.key, signal),
    async (result) => {
      commands.clear(props.kind)
      reviewOpen.value = false
      detail.value = result
      selected.value = result
      stale.value = false
      reason.value = ''
      receipt.value =
        result.comment.status === 'withdrawn'
          ? '原决定已核实，评论现已撤回。'
          : caseDecisions[command.body.decision] + '已完成'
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
          removeUnavailable(command)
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
  <main
    v-if="workspace.allowed()"
    class="experience-page workflow"
    :aria-label="sourceTitle + '治理'"
  >
    <WorkspaceHeading
      :title="sourceTitle + (review ? '复核' : '举报处置')"
      :description="
        initialSource === 'all'
          ? '按评论对象和状态筛选。课程短评针对整门课，授课体验对应具体任课老师。'
          : ''
      "
    />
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
    <form
      class="experience-panel experience-filters comment-filters"
      role="search"
      aria-label="检索评论"
      @submit.prevent="filter(all)"
    >
      <label
        >关键词
        <input
          v-model="keyword"
          type="search"
          autocomplete="off"
          placeholder="课程、老师或正文"
          :aria-invalid="tooLong"
          :disabled="locked"
          @input="automatic.input"
          @compositionstart="automatic.start"
          @compositionend="automatic.end"
        />
      </label>
      <label v-if="initialSource === 'all'"
        >评论对象
        <select :value="source" aria-label="评论对象" :disabled="locked" @change="changeSource">
          <option value="all">全部对象</option>
          <option v-for="(label, code) in commentSources" :key="code" :value="code">
            {{ label }}
          </option>
        </select>
      </label>
      <button class="business-primary" type="submit" :disabled="locked || tooLong">查询</button>
      <button type="button" :disabled="locked" @click="filter(false, 1, initialSource, size, true)">
        重置
      </button>
      <p v-if="tooLong" role="alert">关键词最多 50 个字符。</p>
    </form>
    <div class="comment-grid">
      <section class="experience-panel" :aria-label="sourceTitle + '案件列表'" :aria-busy="listing">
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
        <p v-else-if="!items.length">
          {{ listing ? '正在读取队列…' : appliedKeyword ? '没有符合条件的评论' : '当前队列为空' }}
        </p>
        <ul v-else class="queue-list">
          <li v-for="item in items" :key="item.source + item.id">
            <button
              :disabled="locked || listing"
              :aria-pressed="sameCase(item, selected)"
              @click="selectCase(item)"
            >
              <strong>{{ item.comment.course }}</strong> <span>{{ item.state }}</span>
              <small
                >{{ commentSources[item.source]
                }}<template v-if="item.source === 'offering'">
                  · {{ item.comment.teacher }} · {{ item.comment.college }}</template
                ></small
              >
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
          @resize="filter(all, 1, source, $event)"
        />
      </section>
      <section
        class="experience-panel detail-panel"
        :aria-label="(selected ? commentSources[selected.source] : sourceTitle) + '案件详情'"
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
          <AutomaticRead v-if="selected" :disabled="locked" @read="selectCase(selected)" />
        </p>
        <template v-else-if="detail">
          <dl class="case-facts">
            <dt>评论对象</dt>
            <dd>{{ commentSources[detail.source] }}</dd>
            <dt>课程</dt>
            <dd>{{ detail.comment.course }}</dd>
            <template v-if="detail.source === 'offering'">
              <dt>任课老师</dt>
              <dd>{{ detail.comment.teacher }} · {{ detail.comment.college }}</dd>
            </template>
            <dt v-else>课程编号</dt>
            <dd v-if="detail.source === 'course'">{{ detail.comment.targetId }}</dd>
            <dt>{{ review ? '提交时间' : '举报时间' }}</dt>
            <dd>{{ displayBeijingTime(detail.at) }}</dd>
            <dt>评论状态</dt>
            <dd>
              {{ commentStates[detail.comment.status] }} · 评论版本 {{ detail.comment.version }}
            </dd>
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
              <dd>{{ detail.state }} · 举报版本 {{ detail.version }}</dd>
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
            案件或评论状态已变化。<button :disabled="locked" @click="selectCase(selected)">
              重新核对
            </button>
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
        </template>
        <p v-else>请选择一条案件查看详情。</p>
        <section
          v-if="!review && (detail?.reviewable || reason)"
          class="decision-box"
          aria-label="处理决定"
        >
          <p v-if="detail && !detail.reviewable" role="status">此案已结案，以下草稿未提交。</p>
          <label
            >处理说明<textarea
              v-model="reason"
              rows="3"
              :disabled="locked"
              :readonly="!!detail && !detail.reviewable"
              placeholder="下架时请写明违反的规则及原因。"
            />
          </label>
          <div v-if="detail?.reviewable" class="actions">
            <button :disabled="decisionBlocked" @click="makeDecision('dismissed')">
              无违规结案
            </button>
            <button
              class="business-danger"
              :disabled="decisionBlocked || detail.comment.status !== 'published'"
              @click="makeDecision('offline')"
            >
              下架并结案
            </button>
          </div>
        </section>
        <template v-if="detail && !detailError">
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
      </section>
    </div>
    <WorkspaceDrawer
      :open="reviewOpen"
      :title="detail ? '处理' + commentSources[detail.source] + '审核' : '处理课程评论审核'"
      :dirty="!!reason"
      :busy="locked"
      presentation="dialog"
      centered
      @close="closeReview"
    >
      <p v-if="detail">
        {{ detail.comment.course
        }}<template v-if="detail.comment.teacher"> · {{ detail.comment.teacher }}</template> ·
        评论版本 {{ detail.comment.version }}
      </p>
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
            :disabled="decisionBlocked"
            @click="makeDecision('rejected')"
          >
            驳回评论
          </button>
          <button
            class="business-primary"
            :disabled="decisionBlocked"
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
.comment-filters label:first-child {
  flex: 1 1 240px;
  max-width: 400px;
}
.comment-filters p {
  flex-basis: 100%;
  margin: 0;
}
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
