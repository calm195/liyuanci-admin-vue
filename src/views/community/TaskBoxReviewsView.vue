<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import ContentImages from '@/components/ContentImages.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import {
  createTaskBoxClient,
  pageSize,
  reviewStatuses,
  reviewTypes,
  statusLabels,
  typeLabels,
} from '@/services/task-box'
import type { Decision, Review, ReviewType, ReviewStatus } from '@/services/task-box'
import { useAdminStore } from '@/stores/admin'
import { useModerationCommands } from '@/stores/moderation-commands'
import type { BoxDecisionCommand } from '@/stores/moderation-commands'
import { taskBoxPages } from '@/router/navigation'
import { displayBeijingTime as time } from '@/utils/admin-time'
import './task-box.css'
import type { ReviewPosition } from '@/types/moderation'
import ModerationView from '@/views/ModerationView.vue'
import { createModerationTransport } from '@/services/content-transport'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'

const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () => admin.can('review_operator') && admin.forbidden === initialForbidden
const commands = useModerationCommands()
const route = useRoute()
const router = useRouter()
const contentKind = computed(() =>
  route.query['type'] === 'wish' || route.query['type'] === 'comment' ? route.query['type'] : null,
)
const tabs = {
  wish: '心愿',
  comment: '讨论',
  task: '任务',
  reply: '任务回复',
  feedback: '完成反馈',
  report: '关联举报',
} as const
const requestedType = () => reviewTypes.find((type) => type === route.query['type']) ?? 'task'
const filters = ref<{ type: ReviewType; status: ReviewStatus }>({
  type: requestedType(),
  status: 'pending',
})
// 仅保留各对象的筛选与页码。切换后重新读取，正文和决定不缓存。
const contentPositions: Partial<Record<'wish' | 'comment', ReviewPosition>> = {}
const positions = new Map<ReviewType, { status: ReviewStatus; page: number }>()
const rows = ref<Review[]>([])
const total = ref(0)
const page = ref(1)
const selected = ref<Review | null>(null)
const reason = ref('')
const decision = ref<Decision | null>(null)
const ready = ref(false)
function close() {
  selected.value = null
  reason.value = ''
  decision.value = null
  ready.value = false
}
function clear() {
  rows.value = []
  total.value = 0
  close()
}
const {
  token,
  allowed,
  busy,
  error,
  awaiting,
  stale,
  notice,
  feedback,
  read,
  cancelRead,
  write,
  retry,
} = useCommunityWorkspace(clear, permitted, true)
const client = createTaskBoxClient(token, allowed)
const moderation = createModerationTransport(token, allowed, globalThis.fetch, () => 1)
const counts = ref<Record<string, number | undefined>>({})
const counters = useAdminWorkspace(() => {
  counts.value = {}
}, permitted)
let timer: ReturnType<typeof globalThis.setTimeout> | undefined
function updateCounts() {
  globalThis.clearTimeout(timer)
  counters.cancel()
  // 快速切换对象时合并统计请求，统计不可调阅其他对象的正文。
  timer = globalThis.setTimeout(() => {
    if (!allowed() || globalThis.document.visibilityState === 'hidden') return
    for (const key of ['wish', 'comment', ...reviewTypes] as const) {
      void counters.run(
        async (signal) => {
          if (key === 'wish' || key === 'comment') {
            const kind = key === 'wish' ? 'task_box_wish' : 'task_box_comment'
            return moderation.pendingCount(kind, signal)
          }
          return client.reviewCount(key, signal)
        },
        (n) => {
          counts.value[key] = n
        },
        () => {
          delete counts.value[key]
        },
        () => {},
      )
    }
  }, 500)
}
onBeforeUnmount(() => globalThis.clearTimeout(timer))
useAutomaticRefresh(updateCounts, allowed)
const blocked = computed(() => busy.value || awaiting.value)
const valid = computed(
  () =>
    !!selected.value &&
    !!decision.value &&
    !blocked.value &&
    !stale.value &&
    (decision.value !== 'remove' || ready.value) &&
    (decision.value === 'approve'
      ? ready.value
      : !!reason.value.trim() && [...reason.value.trim()].length <= 500),
)
const decisionLabels = { approve: '通过', reject: '驳回', remove: '下架' }
const statuses = computed(() =>
  reviewStatuses.filter((status) => filters.value.type !== 'report' || status !== 'approved'),
)
const removeHint = computed(() => {
  const row = selected.value
  const target = row?.type === 'report' ? row.targetType : row?.type
  const summary =
    target === 'reply'
      ? '只下架这条任务回复。任务和对应的完成反馈保持原状。'
      : target === 'feedback'
        ? '只下架本次完成反馈及配图，取消对应任务的完成标记。任务和回复保持原状。'
        : '下架根任务后，关联回复和完成反馈也将隐藏，并退还投递名额。'
  return row?.type === 'report'
    ? '将处理举报并下架被举报的' + targetLabel.value + '。' + summary
    : summary
})
function exposure(row: Review) {
  return row.preview
    ? '新卡通过后，所有可读者立即看到任务类别和公开称呼。正文最早在开盒时展示。'
    : '旧卡在开盒前仅计入任务数。正文、类别和称呼最早在开盒时展示。'
}
const targetLabel = computed(
  () => typeLabels[reviewTypes.find((t) => t === selected.value?.targetType) ?? 'task'],
)
function load(target = 1, interactive = false) {
  if (contentKind.value || blocked.value) return
  const filter = { ...filters.value }
  return read(
    (signal) => client.reviewsPage(target, filter, signal),
    (data) => {
      const current = selected.value
      if (current) {
        const latest = data.items.find((item) => item.id === current.id)
        if (
          !latest ||
          latest.version !== current.version ||
          current.taskVersion !== latest.taskVersion ||
          latest.taskId !== current.taskId ||
          latest.wishId !== current.wishId ||
          latest.status !== current.status ||
          latest.type !== current.type ||
          latest.body !== current.body ||
          latest.taskBody !== current.taskBody ||
          latest.targetBody !== current.targetBody ||
          latest.targetType !== current.targetType ||
          latest.preview !== current.preview ||
          latest.kind !== current.kind ||
          latest.label !== current.label ||
          latest.title !== current.title ||
          latest.images.length !== current.images.length ||
          latest.images.some((image, i) => image.url !== current.images[i]?.url)
        ) {
          close()
          notice.message = '案件已变更或不再可见，请重新核对。'
          notice.tone = 'warning'
          notice.revision++
        }
      }
      if (filter.status === 'pending') counts.value[filter.type] = data.total
      rows.value = data.items
      total.value = data.total
      positions.set(filter.type, { status: filter.status, page: data.page })
      page.value = data.page
    },
    interactive,
    clear,
  )
}
function imageRevoked() {
  clear()
  notice.message = '案件图片已不可访问，已关闭原文。'
  notice.tone = 'warning'
  notice.revision++
  void load(page.value)
}
function choose(row: Review) {
  if (blocked.value || stale.value) return
  close()
  selected.value = row
  ready.value = !row.images.length
}
function submit(command: BoxDecisionCommand, restored: boolean) {
  return write(
    (key, signal) => client.decide(command, command.decision, command.reason, key, signal),
    async () => {
      clear()
      await load(page.value)
      updateCounts()
    },
    (confirmed) =>
      command.eventName +
      ' · ' +
      command.title +
      ' · ' +
      typeLabels[command.type] +
      '已' +
      decisionLabels[command.decision] +
      ' · 版本 ' +
      confirmed.version,
    {
      action: '提交审核决定',
      requireReceipt: true,
      taskBox: true,
      verifyLabel: '核实本次审核决定',
      invalid: '审核决定未提交，请检查原因和图片状态。',
      recovery: {
        key: command.key,
        restored,

        complete: () => {
          commands.clearBox(command.key)
          return Promise.resolve()
        },
      },
    },
  )
}
function decide() {
  const current = selected.value
  const pick = decision.value
  if (!current || !pick || !valid.value) return
  const command = {
    id: current.id,
    title: current.title,
    eventName: current.eventName,
    type: current.type,
    version: current.version,
    key: globalThis.crypto.randomUUID(),
    decision: pick,
    reason: pick === 'approve' ? '' : reason.value.trim(),
  }
  if (commands.saveBox(command)) return submit(command, false)
}
watch(
  () => stale.value && !blocked.value,
  (value) => {
    if (value) {
      clear()
      stale.value = false
      void load(page.value)
      updateCounts()
    }
  },
  { flush: 'post' },
)
onBeforeRouteUpdate(() => !awaiting.value && !decision.value)
watch(
  () => route.query['type'],
  () => {
    if (route.path !== taskBoxPages.reviews.path || awaiting.value) return
    cancelRead()
    notice.message = ''
    error.value = ''
    const type = requestedType()
    const previous = positions.get(type)
    filters.value = { type, status: previous?.status ?? 'pending' }
    clear()
    page.value = previous?.page ?? 1
    if (commands.pendingBox && !contentKind.value && type === commands.pendingBox.type)
      void submit(commands.pendingBox, true)
    else void load(page.value)
  },
)
onMounted(() => {
  updateCounts()
  if (
    commands.pendingBox &&
    (contentKind.value || filters.value.type !== commands.pendingBox.type)
  ) {
    void router.replace({
      path: taskBoxPages.reviews.path,
      query: { type: commands.pendingBox.type },
    })
  } else if (commands.pendingBox) void submit(commands.pendingBox, true)
  else void load()
})
useAutomaticRefresh(
  () => load(page.value),
  () => allowed() && !contentKind.value && !blocked.value,
  () => !!error.value,
)
function changeFilter() {
  clear()
  return load(1, true)
}
function cancelDecision() {
  if (awaiting.value) {
    clear()
    return
  }
  decision.value = null
  reason.value = ''
}
</script>

<template>
  <div v-if="allowed()" class="experience-page box-workspace" aria-label="任务盒审核">
    <WorkspaceHeading
      title="任务盒审核"
      description="页签数字为待人工审核数。请逐案核对当前版本，调阅内容仅限本次审核使用。"
    />
    <nav class="box-review-tabs" aria-label="审核对象">
      <RouterLink
        v-for="(label, key) in tabs"
        :key="key"
        :to="{ path: taskBoxPages.reviews.path, query: { type: key } }"
        :aria-current-value="(contentKind ?? filters.type) === key ? 'page' : 'false'"
        >{{ label }} <span v-if="counts[key] !== undefined">{{ counts[key] }}</span></RouterLink
      >
    </nav>
    <ModerationView
      v-if="contentKind"
      :key="contentKind"
      :position="contentPositions[contentKind]"
      @position="
        (value) => {
          if (contentKind) contentPositions[contentKind] = value
        }
      "
      @changed="updateCounts"
    />
    <template v-else>
      <CommunityFeedback
        :notice-only="!!selected"
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="commands.pendingBox && awaiting && !selected" class="box-hint">
        {{ commands.pendingBox.eventName }} · {{ commands.pendingBox.title }} ·
        {{ typeLabels[commands.pendingBox.type] }} · 案件版本 {{ commands.pendingBox.version }} ·
        待核实{{ decisionLabels[commands.pendingBox.decision] }}
      </p>
      <section
        class="experience-panel experience-table-panel"
        aria-label="审核队列"
        :aria-busy="busy"
      >
        <form class="box-toolbar" @submit.prevent>
          <label
            >处理状态<select v-model="filters.status" :disabled="blocked" @change="changeFilter">
              <option v-for="status in statuses" :key="status" :value="status">
                {{ statusLabels[status] }}
              </option>
            </select></label
          >
          <span v-if="!error && !busy && !awaiting" class="box-note"
            >当前筛选共 {{ total }} 条</span
          >
        </form>
        <div v-if="rows.length" class="business-table">
          <table>
            <thead>
              <tr>
                <th scope="col">关联心愿</th>
                <th scope="col">审核对象</th>
                <th scope="col">案件版本</th>
                <th scope="col">提交时间</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <th scope="row" data-label="关联心愿">
                  {{ row.title }}<small>{{ row.eventName }}</small>
                </th>
                <td data-label="审核对象">
                  {{ typeLabels[row.type] }}<small>{{ statusLabels[row.status] }}</small>
                </td>
                <td data-label="案件版本">{{ row.version }}</td>
                <td data-label="提交时间">
                  <time :datetime="row.createdAt">{{ time(row.createdAt) }}</time>
                </td>
                <td data-label="操作">
                  <button type="button" :disabled="blocked || stale" @click="choose(row)">
                    {{ row.status === 'pending' ? '处理案件' : '查看案件' }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else-if="error && !awaiting" class="experience-empty">
          <button type="button" :disabled="busy" @click="load(page, true)">重新读取</button>
        </p>
        <p v-else-if="!awaiting" class="experience-empty">
          {{ busy ? '正在读取案件…' : '没有符合条件的案件' }}
        </p>
        <NumberedPagination
          v-if="total"
          :page="page"
          :page-size="pageSize"
          :total="total"
          fixed-size
          :disabled="blocked"
          @turn="load($event, true)"
        />
      </section>

      <WorkspaceDrawer
        :title="selected ? typeLabels[selected.type] + '审核' : '审核案件'"
        :open="!!selected"
        :busy="blocked || !!decision"
        @close="close"
      >
        <div v-if="selected" class="box-detail">
          <div class="box-hint">
            <strong>{{ selected.eventName }}</strong> · 案件版本 {{ selected.version }}
            <p>{{ selected.title }}</p>
            <p>
              开盒 <time :datetime="selected.opensAt">{{ time(selected.opensAt) }}</time>
            </p>
          </div>
          <div v-if="selected.taskId" class="box-card">
            <h3>{{ selected.type === 'report' ? '被举报的' + targetLabel : '关联任务' }}</h3>
            <span class="box-note">关联版本 {{ selected.taskVersion }}</span>
            <p>{{ selected.type === 'report' ? selected.targetBody : selected.taskBody }}</p>
          </div>
          <article class="box-card">
            <h3>
              {{ selected.type === 'report' ? '举报原因' : typeLabels[selected.type]
              }}{{ selected.kind ? ' · ' + selected.kind : '' }}
            </h3>
            <span v-if="selected.label" class="box-note">署名 {{ selected.label }}</span>
            <p>{{ selected.body }}</p>
            <ContentImages
              v-if="selected.images.length"
              :images="selected.images"
              thumbnail="thumbnail"
              @ready="ready = $event"
              @revoked="imageRevoked"
            />
            <p v-if="selected.imagesUnavailable" class="box-note">
              反馈未通过或已下架，原配图不可查看。
            </p>
            <p v-if="selected.reason" class="box-note">处理原因 · {{ selected.reason }}</p>
          </article>
          <p v-if="selected.type === 'task'" class="box-hint">
            {{ exposure(selected) }}提前停收不改变开盒时间。
          </p>
          <p v-if="selected.type === 'feedback'" class="box-hint">
            请同时核对文字和全部配图。通过后只将上方关联任务的当前版本标记为已完成。
          </p>
        </div>
        <template #footer>
          <div v-if="selected" class="drawer-actions">
            <button type="button" data-overlay-close :disabled="blocked">关闭</button>
            <template v-if="selected.status === 'pending'">
              <button
                type="button"
                class="business-danger"
                :disabled="blocked"
                @click="decision = 'reject'"
              >
                {{ selected.type === 'report' ? '驳回举报' : '驳回' }}
              </button>
              <button
                v-if="selected.type !== 'report'"
                type="button"
                class="business-primary"
                :disabled="blocked || !ready"
                @click="decision = 'approve'"
              >
                通过
              </button>
            </template>
            <button
              v-if="
                selected.status === 'approved' ||
                (selected.type === 'report' && selected.status === 'pending')
              "
              type="button"
              class="business-danger"
              :disabled="blocked || !ready"
              @click="decision = 'remove'"
            >
              {{ selected.type === 'report' ? '下架目标' : '下架' }}
            </button>
          </div>
        </template>
      </WorkspaceDrawer>

      <WorkspaceDrawer
        :title="decision ? '确认' + decisionLabels[decision] : '确认审核决定'"
        :open="!!decision"
        :busy="busy"
        :dirty="!awaiting && !!reason.trim()"
        presentation="dialog"
        centered
        @close="cancelDecision"
      >
        <CommunityFeedback
          inline-only
          v-bind="{ notice, feedback, error, awaiting, busy }"
          @retry="retry"
        />
        <form
          v-if="selected && decision"
          id="box-decision"
          class="box-detail"
          @submit.prevent="decide"
        >
          <p class="box-hint">
            {{ selected.eventName }} · {{ selected.title }} · {{ typeLabels[selected.type] }} ·
            案件版本 {{ selected.version }}
          </p>
          <p v-if="decision === 'approve' && selected.type === 'task'">{{ exposure(selected) }}</p>
          <p v-if="decision === 'approve'">确认已核对本版内容和全部配图，通过本案？</p>
          <p v-if="decision === 'remove'">{{ removeHint }}</p>
          <p v-if="decision === 'reject' && selected.type === 'feedback'" class="box-note">
            愿主会看到驳回原因。请说明需要修改的内容，勿填写内部审核记录和个人隐私，最多 500 字。
          </p>
          <label v-if="decision !== 'approve'"
            >{{ decisionLabels[decision] }}原因<textarea
              v-model="reason"
              required
              rows="4"
              :disabled="blocked"
              :aria-invalid="[...reason.trim()].length > 500"
              placeholder="请填写处理原因，最多 500 字"
            ></textarea>
          </label>
          <p v-if="[...reason.trim()].length > 500" role="alert" class="experience-inline-error">
            处理原因不能超过 500 字。
          </p>
        </form>
        <template #footer>
          <div class="drawer-actions">
            <button type="button" data-overlay-close :disabled="busy">
              {{ awaiting ? '稍后核实' : '返回核对' }}
            </button>
            <button
              type="submit"
              form="box-decision"
              :class="decision === 'approve' ? 'business-primary' : 'business-danger'"
              :disabled="!valid"
            >
              确认{{ decision ? decisionLabels[decision] : '' }}
            </button>
          </div>
        </template>
      </WorkspaceDrawer>
    </template>
  </div>
</template>
