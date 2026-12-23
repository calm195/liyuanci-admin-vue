<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, ref } from 'vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { ApiError } from '@/services/admin'
import { createFeedbackClient } from '@/services/feedback'
import type { FeedbackDetail, FeedbackStatus, FeedbackSummary } from '@/services/feedback'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime } from '@/utils/admin-time'

const admin = useAdminStore()
const tabs = [
  { status: 'pending', title: '待处理' },
  { status: 'resolved', title: '已处理' },
] as const
const status = ref<FeedbackStatus>('pending')
const page = ref(1)
const pageSize = 20
const total = ref(0)
const items = ref<FeedbackSummary[]>([])
const listBusy = ref(false)
const listError = ref('')
const selected = ref('')
const detail = ref<FeedbackDetail | null>(null)
const detailBusy = ref(false)
const detailError = ref('')
const reply = ref('')
const writing = ref(false)
const uncertain = ref(false)
const success = ref('')
const revision = ref(0)
let attempt: { id: string; reply: string; version: number; key: string } | null = null
const workspace = useAdminWorkspace(clearAll)
const client = createFeedbackClient(admin.session?.token ?? '', workspace.allowed)
const { feedback } = useOperationFeedback(() => Boolean(listError.value))
const replyLength = computed(() => [...reply.value.trim()].length)
const replyValid = computed(() => replyLength.value >= 1 && replyLength.value <= 500)

function clearDetail() {
  selected.value = ''
  detail.value = null
  detailBusy.value = false
  detailError.value = ''
  writing.value = false
  uncertain.value = false
  reply.value = ''
  attempt = null
}
function clearAll() {
  items.value = []
  total.value = 0
  listBusy.value = false
  listError.value = ''
  success.value = ''
  clearDetail()
}
async function loadList(target = page.value) {
  listBusy.value = true
  listError.value = ''
  page.value = target
  await workspace.run(
    (signal) => client.list(status.value, target, pageSize, signal),
    (result) => {
      items.value = result.items
      total.value = result.total
      page.value = result.page
    },
    (error) => {
      items.value = []
      total.value = 0
      listError.value = reviewErrorMessage(error)
    },
    () => {
      listBusy.value = false
    },
  )
}
function changeStatus(next: FeedbackStatus) {
  if (status.value === next) return
  workspace.cancel()
  status.value = next
  items.value = []
  total.value = 0
  return loadList(1)
}
function close() {
  workspace.cancel()
  clearDetail()
}
async function readDetail(id: string) {
  selected.value = id
  detail.value = null
  detailError.value = ''
  detailBusy.value = true
  await workspace.run(
    (signal) => client.detail(id, signal),
    (result) => {
      detail.value = result
    },
    (error) => {
      detailError.value = reviewErrorMessage(error)
    },
    () => {
      detailBusy.value = false
    },
  )
}
async function submit() {
  const current = detail.value
  if (!current || current.status !== 'pending' || !replyValid.value || writing.value) return
  const body = reply.value.trim()
  if (
    !attempt ||
    attempt.id !== current.id ||
    attempt.reply !== body ||
    attempt.version !== current.version
  )
    attempt = {
      id: current.id,
      reply: body,
      version: current.version,
      key: globalThis.crypto.randomUUID(),
    }
  const command = attempt
  writing.value = true
  detailError.value = ''
  success.value = ''
  await workspace.run(
    (signal) => client.resolve(command.id, command.reply, command.version, command.key, signal),
    async (result) => {
      detail.value = result
      uncertain.value = false
      reply.value = ''
      attempt = null
      success.value = '回复已提交，反馈已办结'
      revision.value++
      await loadList()
    },
    async (error) => {
      uncertain.value = !(
        error instanceof ApiError &&
        error.status < 500 &&
        ![408, 429].includes(error.status)
      )
      if (error instanceof ApiError && error.status === 409) {
        attempt = null
        await readDetail(command.id)
        if (!workspace.allowed()) return
        detailError.value ||= '反馈状态已变化，已重新读取最新记录'
        await loadList()
      } else if (error instanceof ApiError && error.status === 404) {
        attempt = null
        detail.value = null
        reply.value = ''
        detailError.value = reviewErrorMessage(error)
        await loadList()
      } else {
        detailError.value = uncertain.value
          ? '提交结果尚未确认，请使用原请求重试'
          : reviewErrorMessage(error)
      }
    },
    () => {
      writing.value = false
    },
  )
}
onMounted(() => {
  void loadList()
})
useAutomaticRefresh(
  () => loadList(),
  () =>
    workspace.allowed() && !listBusy.value && !selected.value && !writing.value && !uncertain.value,
)
</script>

<template>
  <main class="experience-page workflow" aria-label="反馈建议">
    <WorkspaceHeading title="反馈建议" description="查看小程序反馈，回复后办结。" />
    <template v-if="workspace.allowed()">
      <FloatingNotice
        v-if="feedback.message"
        :message="feedback.message"
        :tone="feedback.tone"
        :revision="feedback.revision"
      />
      <FloatingNotice v-if="success" :message="success" tone="success" :revision="revision" />
      <section
        class="experience-panel experience-table-panel"
        aria-label="反馈建议列表"
        :aria-busy="listBusy"
      >
        <div class="experience-toolbar">
          <div class="feedback-tabs" role="group" aria-label="反馈状态">
            <button
              v-for="tab in tabs"
              :key="tab.status"
              type="button"
              :aria-pressed="status === tab.status"
              @click="changeStatus(tab.status)"
            >
              {{ tab.title }}
            </button>
          </div>
        </div>
        <p v-if="listBusy && !items.length" role="status">正在读取反馈…</p>
        <p v-else-if="listError" role="alert">{{ listError }}</p>
        <p v-else-if="!items.length" class="experience-empty">
          暂无{{ status === 'pending' ? '待处理' : '已处理' }}反馈
        </p>
        <div v-else class="business-table">
          <table>
            <thead>
              <tr>
                <th scope="col">反馈摘要</th>
                <th scope="col">提交时间</th>
                <th v-if="status === 'resolved'" scope="col">处理时间</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.id">
                <th scope="row" class="feedback-summary">{{ item.summary }}</th>
                <td>{{ displayBeijingTime(item.created_at) }}</td>
                <td v-if="status === 'resolved'">
                  {{ item.resolved_at ? displayBeijingTime(item.resolved_at) : '—' }}
                </td>
                <td><button type="button" @click="readDetail(item.id)">查看详情</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          :page="page"
          :page-size="pageSize"
          :total="total"
          :disabled="listBusy"
          fixed-size
          @turn="loadList"
        />
      </section>
      <WorkspaceDrawer
        :open="!!selected"
        title="反馈详情"
        :busy="writing || uncertain"
        :dirty="reply.length > 0 && detail?.status !== 'resolved'"
        @close="close"
      >
        <p v-if="detailBusy" role="status">正在读取反馈详情…</p>
        <p v-if="detailError" role="alert">{{ detailError }}</p>
        <AutomaticRead v-if="!detail && !detailBusy" @read="readDetail(selected)" />
        <template v-if="detail">
          <p>提交时间：{{ displayBeijingTime(detail.created_at) }}</p>
          <h3>反馈原文</h3>
          <p class="workflow-body">{{ detail.body }}</p>
          <template v-if="detail.status === 'resolved'">
            <h3>处理回复</h3>
            <p class="workflow-body">{{ detail.reply }}</p>
            <p>处理人：{{ detail.resolved_by }}</p>
            <p v-if="detail.resolved_at">处理时间：{{ displayBeijingTime(detail.resolved_at) }}</p>
          </template>
          <form v-else @submit.prevent="submit">
            <label for="feedback-reply">回复内容（必填）</label>
            <textarea
              id="feedback-reply"
              v-model="reply"
              name="reply"
              rows="5"
              required
              :disabled="writing || uncertain"
            ></textarea>
            <p>{{ replyLength }} / 500</p>
            <button type="submit" class="business-primary" :disabled="!replyValid || writing">
              {{ writing ? '正在提交…' : uncertain ? '使用原请求重试' : '回复并办结' }}
            </button>
          </form>
        </template>
        <template #footer>
          <button type="button" data-overlay-close :disabled="writing || uncertain">
            关闭详情
          </button>
        </template>
      </WorkspaceDrawer>
    </template>
  </main>
</template>

<style scoped>
.feedback-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.feedback-tabs [aria-pressed='true'] {
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 4px;
}
.feedback-summary {
  min-width: 12rem;
  overflow-wrap: anywhere;
  text-align: left;
}
</style>
