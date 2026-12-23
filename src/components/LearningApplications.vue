<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute } from 'vue-router'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { useAdminStore } from '@/stores/admin'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useAutoSearch } from '@/composables/useAutoSearch'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { LearningApiError, learningMessage } from '@/services/learning'
import { resourceId } from '@/services/resources'
import {
  applicationTypes,
  applicationStatuses,
  reviewActions,
  reviewOutcomes,
  combinationStates,
  textReviewStates,
  comparisonStates,
  teachingFields,
  displayTeaching,
  creditFields,
  displayCredit,
  createLearningApplicationsClient,
  type Decision,
  type ReviewDetail,
  type ReviewSummary,
  type ReviewAction,
  type ApplicationType,
} from '@/services/learning-applications'
import { courseTypes } from '@/types/learning'
import { creditLabel } from '@/utils/learning-labels'
import { resourceRoles } from '@/types/resources'
import { displayBeijingTime } from '@/utils/admin-time'
import WorkspaceHeading from './WorkspaceHeading.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
import FloatingNotice from './FloatingNotice.vue'
import NumberedPagination from './NumberedPagination.vue'

const filters = reactive({ q: '', type: '', status: 'pending' })
const page = ref(1),
  size = ref(10),
  total = ref(0),
  rows = shallowRef<ReviewSummary[]>([])
const listBusy = ref(false),
  listError = ref(''),
  selectedId = ref(''),
  detail = shallowRef<ReviewDetail | null>(null)
const detailBusy = ref(false),
  detailError = ref(''),
  decisionError = ref(''),
  success = ref(''),
  noticeRevision = ref(0)
const reason = ref(''),
  candidate = ref(''),
  confirmation = ref<ReviewAction | null>(null),
  stale = ref(false),
  writing = ref(false)
const confirmLeaving = ref<InstanceType<typeof WorkspaceDrawer> | null>(null)
const pending = shallowRef<{ id: string; body: Decision; key: string } | null>(null)
const locked = computed(() => writing.value || !!pending.value)
const controlsLocked = computed(() => locked.value || !!confirmation.value)
let listSerial = 0,
  detailSerial = 0
const workspace = useAdminWorkspace(() => {
  listSerial++
  detailSerial++
  rows.value = []
  total.value = 0
  selectedId.value = ''
  detail.value = null
  reason.value = ''
  candidate.value = ''
  confirmation.value = null
  pending.value = null
  decisionError.value = ''
  listError.value = ''
  detailError.value = ''
  success.value = ''
  writing.value = false
  detailBusy.value = false
  listBusy.value = false
}, resourceRoles)
const client = createLearningApplicationsClient(
  useAdminStore().session?.token ?? '',
  workspace.allowed,
)
const feedback = useOperationFeedback(
  () => !!(listError.value || detailError.value || decisionError.value),
)
const automatic = useAutoSearch(
  () => search(),
  () => !controlsLocked.value && workspace.allowed(),
)
const route = useRoute()
const filledLabels = computed(
  () => detail.value?.result?.filled.map((field) => teachingFields[field]).join('、') ?? '',
)
const appliedLabels = computed(
  () =>
    detail.value?.result?.applied.map((field) => creditFields[field]).join('、') || '正式值已一致',
)
const activeCandidate = computed(() =>
  detail.value?.candidates.find((row) => row.id === candidate.value && row.enabled && row.canAdopt),
)
const adoptId = computed(() =>
  detail.value?.type === 'offering' ? detail.value.offeringId : activeCandidate.value?.id,
)
function target(type: ApplicationType, id: string) {
  const path = {
    teacher: '/learning/teachers',
    course: '/learning/courses',
    course_credit: '/learning/courses',
    offering: '/learning/offerings',
  }[type]
  return { path, query: { record_id: id } }
}
function clearSelection() {
  detailSerial++
  detail.value = null
  selectedId.value = ''
  reason.value = ''
  candidate.value = ''
  detailError.value = ''
  decisionError.value = ''
  stale.value = false
  detailBusy.value = false
  confirmation.value = null
}
async function openDetail(id: string, preserveReason = false) {
  if (locked.value || !workspace.allowed()) return
  if (!preserveReason || id !== selectedId.value) reason.value = ''
  const sequence = ++detailSerial
  detail.value = null
  selectedId.value = id
  candidate.value = ''
  confirmation.value = null
  detailBusy.value = true
  detailError.value = ''
  decisionError.value = ''
  stale.value = false
  await workspace.run(
    (signal) => client.detail(id, signal),
    (data) => {
      if (sequence === detailSerial) {
        detail.value = data
        if (data.status !== 'pending') reason.value = ''
      }
    },
    (cause) => {
      if (sequence === detailSerial) detailError.value = learningMessage(cause)
    },
    () => {
      if (sequence === detailSerial) detailBusy.value = false
    },
  )
}
async function load(background = false) {
  const sequence = ++listSerial
  listBusy.value = true
  listError.value = ''
  const query = { ...filters, q: filters.q.trim(), page: page.value, limit: size.value }
  await workspace.run(
    (signal) => client.list(query, signal),
    async (data) => {
      if (sequence !== listSerial) return
      rows.value = data.items
      total.value = data.total
      page.value = data.page
      if (!data.items.length && page.value > 1) {
        page.value = Math.max(1, Math.ceil(data.total / size.value))
        await load(background)
        return
      }
    },
    (cause) => {
      if (sequence === listSerial) {
        if (!background) {
          rows.value = []
          total.value = 0
        }
        listError.value = learningMessage(cause)
      }
    },
    () => {
      if (sequence === listSerial) listBusy.value = false
    },
  )
}
function search() {
  if (controlsLocked.value) return
  automatic.cancel()
  clearSelection()
  rows.value = []
  page.value = 1
  return load()
}
function filterStatus(status: string) {
  filters.status = status
  void search()
}
function closeConfirmation() {
  if (locked.value) return
  confirmation.value = null
  reason.value = ''
  decisionError.value = ''
}
function reset() {
  filters.q = ''
  filters.type = ''
  filters.status = 'pending'
  return search()
}
function turn(next: number) {
  if (controlsLocked.value) return
  automatic.cancel()
  clearSelection()
  rows.value = []
  page.value = next
  void load()
}
function resize(next: number) {
  size.value = next
  void search()
}
function showConfirmation(action: ReviewAction) {
  if (
    controlsLocked.value ||
    stale.value ||
    !detail.value?.actions.includes(action) ||
    (action === 'adopt' && !adoptId.value)
  )
    return
  confirmation.value = action
  decisionError.value = ''
  success.value = ''
}
function bodyFor(action: ReviewAction, app: ReviewDetail): Decision | null {
  if (action === 'reject') {
    const text = reason.value.trim()
    if (!text || Array.from(text).length > 500) {
      decisionError.value = '请填写 1–500 字的具体驳回原因。'
      return null
    }
    return { action, expected_version: app.version, reason: text }
  }
  if (!app.token) return null
  if (action === 'adopt')
    return adoptId.value
      ? { action, expected_version: app.version, review_token: app.token, target_id: adoptId.value }
      : null
  return {
    action,
    expected_version: app.version,
    review_token: app.token,
    ...(action === 'create' && app.candidates.length ? { confirm_distinct: true as const } : {}),
  }
}
async function send() {
  const command = pending.value
  let reloadTextReview = false
  if (!command || writing.value) return
  writing.value = true
  decisionError.value = ''
  success.value = ''
  await workspace.run(
    (signal) => client.decide(command.id, command.body, command.key, signal),
    async (data) => {
      pending.value = null
      confirmation.value = null
      detail.value = data
      reason.value = ''
      candidate.value = ''
      stale.value = false
      success.value =
        data.status === 'rejected'
          ? '申请已驳回'
          : data.result
            ? reviewOutcomes[data.result.outcome]
            : '已记录文本复核结论，请继续核对课程信息'
      noticeRevision.value++
      await load()
    },
    (cause) => {
      if (
        cause instanceof LearningApiError &&
        ((cause.status < 500 && cause.status !== 408) ||
          (cause.status === 503 && cause.code === 'DEPENDENCY_UNAVAILABLE'))
      ) {
        pending.value = null
        confirmation.value = null
        reloadTextReview = cause.status === 409 && cause.reason === 'text_review_pending'
        stale.value = cause.status === 409 || cause.status === 404
        decisionError.value = learningMessage(cause)
        if (stale.value) decisionError.value += '。详情更新后，请核对再决定。'
        if (cause.status === 404) {
          detail.value = null
          void load()
        }
      } else {
        decisionError.value = describeUnconfirmedOperation(cause, '课程信息补充审核')
      }
      noticeRevision.value++
    },
    () => {
      writing.value = false
    },
  )
  if (reloadTextReview && workspace.allowed() && selectedId.value === command.id) {
    await openDetail(command.id, true)
    if (detail.value?.status === 'pending' && detail.value.textReview !== 'required')
      decisionError.value = '公开文本仍需复核，请等待处理结果或驳回。'
  }
}
function decide() {
  const action = confirmation.value,
    app = detail.value
  if (!action || !app || locked.value || stale.value || !app.actions.includes(action)) return
  const body = bodyFor(action, app)
  if (!body) return
  pending.value = { id: app.id, body, key: globalThis.crypto.randomUUID() }
  void send()
}
function initial() {
  const raw = route.query['record_id']
  if (raw === undefined) {
    clearSelection()
    void load()
    return
  }
  try {
    const id = resourceId(raw)
    void load()
    void openDetail(id)
  } catch {
    clearSelection()
    detailError.value = '申请编号无效，请从列表选择。'
    void load()
  }
}
watch(
  () => route.query['record_id'],
  () => {
    if (!controlsLocked.value) initial()
  },
)
onBeforeRouteLeave(() => !locked.value)
onBeforeRouteUpdate(async (to, from) => {
  if (to.query['record_id'] === from.query['record_id']) return true
  if (locked.value) return false
  if (confirmation.value && !(await confirmLeaving.value?.closeForRoute())) return false
  closeConfirmation()
  return true
})
onMounted(initial)
useAutomaticRefresh(
  () => load(true),
  () => workspace.allowed() && !listBusy.value && !detailBusy.value && !controlsLocked.value,
)
</script>
<template>
  <main aria-label="课程信息补充审核" class="experience-page study-admin-page review-page">
    <WorkspaceHeading
      title="课程信息补充审核"
      description="核对教师、课程、学分和任课关系，审核通过后更新正式信息。"
    >
    </WorkspaceHeading>
    <FloatingNotice
      v-if="feedback.feedback.message"
      :message="feedback.feedback.message"
      :tone="feedback.feedback.tone"
      :revision="feedback.feedback.revision"
    />
    <FloatingNotice v-if="success" :message="success" tone="success" :revision="noticeRevision" />
    <FloatingNotice
      v-if="decisionError && !confirmation"
      :message="decisionError"
      :tone="pending ? 'uncertain' : 'error'"
      :revision="noticeRevision"
    />
    <section class="experience-panel filters-panel" aria-label="申请筛选">
      <div class="status-tabs" aria-label="按审核状态筛选">
        <button
          v-for="(label, key) in { ...applicationStatuses, all: '全部' }"
          :key="key"
          :aria-pressed="filters.status === key"
          :disabled="controlsLocked"
          @click="filterStatus(key)"
        >
          {{ label }}
        </button>
      </div>
      <form class="experience-filters" @submit.prevent="feedback.run(search)">
        <label
          >名称搜索<input
            v-model="filters.q"
            type="search"
            placeholder="教师或课程名称"
            :disabled="controlsLocked"
            @input="automatic.input"
            @compositionstart="automatic.start"
            @compositionend="automatic.end"
        /></label>
        <label
          >申请类型<select
            v-model="filters.type"
            aria-label="申请类型"
            :disabled="controlsLocked"
            @change="search"
          >
            <option value="">全部类型</option>
            <option v-for="(label, key) in applicationTypes" :key="key" :value="key">
              {{ label }}
            </option>
          </select></label
        >
        <button type="submit" :disabled="controlsLocked">查询</button
        ><button type="button" :disabled="controlsLocked" @click="feedback.run(reset)">重置</button>
      </form>
    </section>
    <div class="review-workspace">
      <section class="experience-panel" aria-label="申请列表">
        <div class="row-meta">
          <h2>申请列表</h2>
          <small v-if="!listBusy && !listError">{{ total }} 条</small>
        </div>
        <p v-if="listBusy && !rows.length" role="status">正在读取申请…</p>
        <p v-else-if="listError" role="alert">{{ listError }} <AutomaticRead @read="load()" /></p>
        <p v-else-if="!rows.length" class="experience-empty">当前筛选下没有申请。</p>
        <div
          v-if="rows.length"
          class="business-table applications"
          tabindex="0"
          aria-label="可横向滚动的申请列表"
        >
          <table>
            <thead>
              <tr>
                <th scope="col">申请对象</th>
                <th scope="col">申请类型</th>
                <th scope="col">提交时间</th>
                <th scope="col">状态</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <td>
                  <strong>{{ row.facts.title }}</strong
                  ><small>{{ row.facts.context }}</small>
                </td>
                <td>{{ applicationTypes[row.type] }}</td>
                <td>
                  <time :datetime="row.submittedAt">{{ displayBeijingTime(row.submittedAt) }}</time>
                </td>
                <td>
                  <span class="study-status">{{ applicationStatuses[row.status] }}</span>
                </td>
                <td>
                  <button
                    type="button"
                    :disabled="controlsLocked"
                    :aria-label="'查看 ' + row.facts.title + ' 详情'"
                    @click="openDetail(row.id)"
                  >
                    查看详情
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          :page="page"
          :total="total"
          :page-size="size"
          :disabled="controlsLocked || listBusy"
          @turn="turn"
          @resize="resize"
        />
      </section>
      <WorkspaceDrawer
        :open="!!selectedId || !!detailError"
        title="课程信息补充详情"
        :busy="controlsLocked"
        :dirty="false"
        :guard-route="false"
        @close="clearSelection"
      >
        <section class="detail-panel" aria-label="申请详情" tabindex="-1" :aria-busy="detailBusy">
          <h2 v-if="!detail">申请详情</h2>
          <p v-if="detailBusy" role="status">正在读取详情…</p>
          <p v-else-if="detailError" role="alert">
            {{ detailError }}
            <AutomaticRead v-if="selectedId" @read="openDetail(selectedId, true)" />
          </p>
          <p v-else-if="!detail" class="experience-empty">请从列表选择申请。</p>
          <template v-else>
            <header class="detail-heading">
              <div>
                <h2>{{ detail.facts.title }}</h2>
                <small
                  >{{ applicationTypes[detail.type] }} ·
                  {{ displayBeijingTime(detail.submittedAt) }}</small
                >
              </div>
              <span class="study-status">{{ applicationStatuses[detail.status] }}</span>
            </header>
            <dl class="fact-list">
              <dt>申请编号</dt>
              <dd>{{ detail.id }}</dd>
              <template v-if="detail.resubmitsId"
                ><dt>原申请编号</dt>
                <dd>{{ detail.resubmitsId }}</dd></template
              >
              <dt>
                {{
                  detail.type === 'teacher'
                    ? '所属学院'
                    : detail.type === 'course' || detail.type === 'course_credit'
                      ? '课程类型'
                      : '学院 / 课程类型'
                }}
              </dt>
              <dd>{{ detail.facts.context }}</dd>
              <template v-if="detail.type === 'course'">
                <dt>申请学分</dt>
                <dd>
                  {{
                    detail.facts.submittedCredits === undefined
                      ? '原申请未填写'
                      : displayCredit(detail.facts.submittedCredits)
                  }}
                </dd>
                <template v-if="detail.facts.courseType === 'general_elective'">
                  <dt>申请类别</dt>
                  <dd>
                    {{
                      detail.facts.submittedCategory === undefined
                        ? '原申请未填写'
                        : displayCredit(detail.facts.submittedCategory)
                    }}
                  </dd>
                </template>
              </template>
              <template v-if="detail.type === 'course_credit' && detail.facts.courseId">
                <dt>目标课程</dt>
                <dd>
                  <RouterLink v-if="!locked" :to="target('course_credit', detail.facts.courseId)"
                    >查看课程档案</RouterLink
                  >
                  <small v-if="detail.currentCourse"
                    >当前为{{ courseTypes[detail.currentCourse.type] }} · 版本
                    {{ detail.currentCourse.version }}</small
                  >
                </dd>
              </template>
              <template v-if="detail.combination"
                ><dt>当前组合</dt>
                <dd>
                  {{ combinationStates[detail.combination] }}
                  <RouterLink
                    v-if="detail.offeringId && !locked"
                    :to="target('offering', detail.offeringId)"
                    >查看开课档案</RouterLink
                  >
                </dd></template
              >
              <template v-if="detail.textReview !== 'none'"
                ><dt>公开文本复核</dt>
                <dd>{{ textReviewStates[detail.textReview] }}</dd></template
              >
              <dt>核对说明</dt>
              <dd>{{ detail.note || '未填写' }}</dd>
            </dl>
            <template v-if="detail.type === 'offering'"
              ><h3>教学安排对照</h3>
              <div class="comparison-wrap">
                <table class="comparisons">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>申请值</th>
                      <th>当前正式值</th>
                      <th>核对结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in detail.comparisons" :key="item.field">
                      <th scope="row">{{ teachingFields[item.field] }}</th>
                      <td>{{ displayTeaching(item.field, item.submitted, '未填写') }}</td>
                      <td>{{ displayTeaching(item.field, item.current) }}</td>
                      <td :class="{ conflicting: item.state === 'conflict' }">
                        {{
                          detail.combination === 'absent' && item.state === 'fill'
                            ? '随开课发布'
                            : comparisonStates[item.state]
                        }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
            <template v-else-if="detail.type === 'course_credit'">
              <h3>课程学分对照</h3>
              <div class="comparison-wrap">
                <table class="comparisons">
                  <thead>
                    <tr>
                      <th scope="col">字段</th>
                      <th scope="col">提交时的值</th>
                      <th scope="col">申请值</th>
                      <th scope="col">当前正式值</th>
                      <th scope="col">核对结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="item in detail.creditRows" :key="item.field">
                      <th scope="row">{{ creditFields[item.field] }}</th>
                      <td>
                        {{
                          item.field === 'credit_category' &&
                          detail.facts.courseType !== 'general_elective'
                            ? '不适用'
                            : displayCredit(item.base)
                        }}
                      </td>
                      <td>
                        {{
                          item.requested ? displayCredit(item.submitted, '申请清空') : '本次未修改'
                        }}
                      </td>
                      <td>
                        {{
                          item.field === 'credit_category' &&
                          detail.currentCourse?.type !== 'general_elective'
                            ? '不适用'
                            : displayCredit(item.current)
                        }}
                      </td>
                      <td :class="{ conflicting: item.state === '提交后有变更' }">
                        {{ item.state }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
            <template v-else-if="detail.status === 'pending'"
              ><h3>同名候选</h3>
              <p v-if="!detail.candidates.length">当前目录没有同名条目。</p>
              <ul v-else class="candidates">
                <li v-for="row in detail.candidates" :key="row.id">
                  <label
                    ><input
                      v-model="candidate"
                      type="radio"
                      name="catalog-candidate"
                      :value="row.id"
                      :disabled="controlsLocked || stale || !row.enabled || !row.canAdopt"
                    />
                    <span
                      >{{ row.name }} · {{ row.context
                      }}<small v-if="row.credits">当前学分 · {{ creditLabel(row.credits) }}</small
                      ><small>{{
                        !row.enabled
                          ? '已停用'
                          : row.canAdopt
                            ? '已启用，可采用'
                            : '归属不同，仅供区分'
                      }}</small></span
                    ></label
                  >
                  <RouterLink v-if="!locked" :to="target(detail.type, row.id)">查看档案</RouterLink>
                </li>
              </ul>
            </template>
            <div v-if="detail.status !== 'pending'" class="review-result">
              <h3>处理结果</h3>
              <dl class="fact-list">
                <dt>处理时间</dt>
                <dd>{{ detail.decidedAt ? displayBeijingTime(detail.decidedAt) : '未提供' }}</dd>
                <template v-if="detail.status === 'rejected'"
                  ><dt>驳回原因</dt>
                  <dd>{{ detail.reason }}</dd></template
                >
                <template v-if="detail.result"
                  ><dt>处理结论</dt>
                  <dd>{{ reviewOutcomes[detail.result.outcome] }}</dd>
                  <template v-if="detail.result.filled.length"
                    ><dt>已补齐</dt>
                    <dd>
                      {{ filledLabels }}
                    </dd></template
                  >
                  <template v-if="detail.type === 'course_credit'"
                    ><dt>本次更新</dt>
                    <dd>{{ appliedLabels }}</dd></template
                  >
                  <dt>正式档案</dt>
                  <dd>
                    <RouterLink :to="target(detail.type, detail.result.targetId)"
                      >查看{{ detail.type === 'offering' ? '开课' : '目录' }}档案</RouterLink
                    ><small v-if="!detail.result.available">当前对学生不可见</small>
                  </dd></template
                >
              </dl>
            </div>
            <section v-else class="decision-area" aria-label="审核处理">
              <h3>审核处理</h3>
              <ul v-if="detail.blockers.length">
                <li v-for="text in detail.blockers" :key="text">{{ text }}</li>
              </ul>
              <p v-if="stale" role="alert">
                审核依据已变更。<AutomaticRead @read="openDetail(detail.id, true)" />
              </p>
              <div class="action-row">
                <button
                  v-for="action in detail.actions"
                  :key="action"
                  type="button"
                  :class="action === 'reject' ? 'business-danger' : 'business-primary'"
                  :disabled="controlsLocked || stale || (action === 'adopt' && !adoptId)"
                  @click="showConfirmation(action)"
                >
                  {{ reviewActions[action] }}
                </button>
              </div>
            </section>
          </template>
        </section>
        <template #footer
          ><div class="drawer-actions">
            <button type="button" :disabled="controlsLocked" data-overlay-close>返回列表</button>
          </div></template
        >
      </WorkspaceDrawer>
    </div>
    <WorkspaceDrawer
      ref="confirmLeaving"
      presentation="dialog"
      centered
      :open="!!confirmation"
      :title="confirmation ? reviewActions[confirmation] : ''"
      :busy="locked"
      :dirty="!pending && confirmation === 'reject' && !!reason"
      @close="closeConfirmation"
    >
      <form id="learning-decision" @submit.prevent="decide">
        <p>
          <strong>{{ detail?.facts.title }}</strong>
        </p>
        <label v-if="confirmation === 'reject'"
          >驳回原因<textarea
            v-model="reason"
            rows="4"
            placeholder="请说明需要修正的内容"
            :disabled="locked"
            required
          />
        </label>
        <p v-else-if="confirmation === 'approve_text'">
          请核对上方将公开的名称。确认后记录本次文本复核结论，申请继续等待课程信息审核。
        </p>
        <p v-else-if="confirmation === 'adopt'">
          此申请将关联到已有的正式档案。{{
            activeCandidate
              ? activeCandidate.name + ' · ' + activeCandidate.context
              : detail?.facts.title
          }}
        </p>
        <p v-else-if="confirmation === 'apply_credit'">
          确认后将按本次核对的申请更新原课程，只写入已申报且仍有差异的字段。
        </p>
        <p v-else-if="confirmation === 'fill'">确认后只补齐当前仍为空的教学信息，已有值将保留。</p>
        <p v-else-if="detail?.candidates.length">
          目录中已有同名条目。请确认本次申请属于不同对象，再独立发布。
        </p>
        <p v-else>确认后将发布此条目，具备学习平台访问资格的学生即可查看。</p>
        <p v-if="decisionError" role="alert">{{ decisionError }}</p>
      </form>
      <template #footer
        ><div class="drawer-actions">
          <button type="button" data-overlay-close :disabled="locked">取消</button>
          <button v-if="pending && !writing" class="business-primary" @click="send">
            核实本次审核
          </button>
          <button
            v-else
            type="submit"
            form="learning-decision"
            class="business-primary"
            :disabled="locked"
          >
            {{
              writing
                ? '正在处理…'
                : confirmation === 'approve_text'
                  ? '记录文本复核结论'
                  : confirmation === 'create' && detail?.candidates.length
                    ? '确认是不同对象并发布'
                    : '确认' + (confirmation ? reviewActions[confirmation] : '')
            }}
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
.review-page {
  min-width: 0;
}
.filters-panel {
  margin-bottom: 16px;
}
.status-tabs,
.action-row,
.row-meta,
.detail-heading,
.candidates li,
.candidates label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.status-tabs {
  margin-bottom: 12px;
}
.status-tabs button[aria-pressed='true'] {
  color: var(--accent-color);
  border-color: var(--accent-color);
  background: var(--surface-muted);
}
.applications {
  margin: 12px 0;
}
.applications table {
  min-width: 710px;
}
.applications small {
  display: block;
  margin-top: 4px;
  overflow-wrap: anywhere;
}
.candidates {
  list-style: none;
  padding: 0;
  margin: 10px 0;
}
.row-meta,
.detail-heading,
.candidates li {
  justify-content: space-between;
}
.row-meta,
small {
  font-size: 12px;
  color: var(--text-secondary);
}
.detail-panel {
  overflow-wrap: anywhere;
}
.detail-heading h2,
.review-workspace h2 {
  margin: 0;
}
.detail-panel h3 {
  font-size: 15px;
  margin: 18px 0 8px;
}
.fact-list {
  display: grid;
  grid-template-columns: minmax(64px, auto) minmax(0, 1fr);
  gap: 5px 12px;
  font-size: 14px;
}
.fact-list dt {
  color: var(--text-secondary);
}
.fact-list dd {
  margin: 0;
  white-space: pre-line;
}
.fact-list small,
.candidates small {
  display: block;
}
.comparison-wrap {
  overflow-x: auto;
}
.comparisons {
  border-collapse: collapse;
  width: 100%;
  font-size: 13px;
  text-align: left;
}
.comparisons :is(td, th) {
  border-bottom: 1px solid var(--border-color);
  padding: 7px 6px;
  vertical-align: top;
}
.comparisons thead th {
  background: var(--surface-muted);
}
.comparisons .conflicting {
  color: var(--danger-color, #b14445);
  font-weight: 600;
}
.candidates li {
  padding: 8px 0;
  border-bottom: 1px solid var(--border-color);
}
.action-row {
  margin-top: 10px;
}
#learning-decision textarea {
  display: block;
  width: 100%;
  margin-top: 6px;
  padding: 8px;
}
</style>
