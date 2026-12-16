<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { onMounted, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import {
  createEventOperationsClient,
  eventPhaseLabels,
  submissionStatuses,
  submissionStatusLabels,
} from '@/services/event-operations'
import type { EventSubmission, OperationEvent, SubmissionStatus } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime } from '@/utils/admin-time'

const permitted = () => useAdminStore().canProcessEventSubmissions()
const events = ref<OperationEvent[]>([])
const eventId = ref('')
const activitiesExtended = ref(false)
const submissionsExtended = ref(false)
const eventNext = ref<string | null>(null)
const status = ref<SubmissionStatus | 'all'>('all')
const items = ref<EventSubmission[]>([])
const next = ref<string | null>(null)
const hasSubmissions = ref<boolean | null>(null)
const selected = ref<EventSubmission | null>(null)
const newStatus = ref<SubmissionStatus>('pending')
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    events.value = []
    eventId.value = ''
    eventNext.value = null
    activitiesExtended.value = false
    submissionsExtended.value = false
    items.value = []
    next.value = null
    hasSubmissions.value = null
    selected.value = null
  }, permitted)
const client = createEventOperationsClient(token, allowed)

async function loadEvents(cursor: string | null = null, interactive = false, background = false) {
  let loaded = false
  await read(
    (signal) => client.submissionEvents(cursor, signal),
    (data) => {
      const current = events.value.find((event) => event.id === eventId.value)
      events.value = cursor ? [...events.value, ...data.items] : data.items
      eventNext.value = data.next
      activitiesExtended.value = !!cursor
      if (!cursor && !events.value.some((event) => event.id === eventId.value)) {
        if (background && current) events.value = [...events.value, current]
        else eventId.value = events.value[0]?.id ?? ''
      }
      loaded = true
    },
    interactive,
  )
  if (!cursor && loaded) await load(null, false, background)
}

function load(cursor: string | null = null, interactive = false, background = false) {
  if (!eventId.value) {
    items.value = []
    next.value = null
    hasSubmissions.value = null
    return
  }
  const activity = eventId.value
  const filter = status.value
  if (!cursor && !background) {
    submissionsExtended.value = false
    items.value = []
    next.value = null
    selected.value = null
    hasSubmissions.value = null
  }
  return read(
    (signal) => client.listSubmissions(activity, filter, cursor, signal),
    (data) => {
      items.value = cursor ? [...items.value, ...data.items] : data.items
      submissionsExtended.value = !!cursor
      next.value = data.next
      hasSubmissions.value = data.hasSubmissions
    },
    interactive,
  )
}

function open(row: EventSubmission) {
  return read(
    (signal) => client.submission(row.eventId, row.id, signal),
    (data) => {
      selected.value = data
      newStatus.value = data.status
    },
    true,
  )
}

function closeEditor() {
  selected.value = null
  if (stale.value) void load()
}

function update() {
  const current = selected.value
  const nextStatus = newStatus.value
  if (!current || nextStatus === current.status) return
  return write(
    (key, signal) => client.updateSubmission(current, nextStatus, key, signal),
    () => load(),
    '稿件进度已更新',
  )
}
onMounted(() => void loadEvents())
useAutomaticRefresh(
  () => (activitiesExtended.value ? load(null, false, true) : loadEvents(null, false, true)),
  () =>
    allowed() && !busy.value && !awaiting.value && !selected.value && !submissionsExtended.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="稿件处理">
    <WorkspaceHeading title="稿件处理" description="按活动查看稿件，更新投稿人的处理进度。">
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!selected"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <section class="experience-panel" aria-label="投稿筛选" :aria-busy="busy">
      <div class="experience-filters">
        <label>
          活动
          <select
            v-model="eventId"
            :disabled="busy || awaiting || !events.length"
            @change="load(null, true)"
          >
            <option v-if="!events.length" value="">暂无活动</option>
            <option v-for="event in events" :key="event.id" :value="event.id">
              {{ event.title }} ·
              {{ event.published ? eventPhaseLabels[event.phase] : '已取消发布' }}
            </option>
          </select>
        </label>
        <button
          v-if="eventNext"
          type="button"
          :disabled="busy || awaiting"
          @click="loadEvents(eventNext, true)"
        >
          加载更多活动
        </button>
        <label>
          状态
          <select
            v-model="status"
            :disabled="busy || awaiting || !eventId"
            @change="load(null, true)"
          >
            <option value="all">全部状态</option>
            <option v-for="value in submissionStatuses" :key="value" :value="value">
              {{ submissionStatusLabels[value] }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="busy && !items.length" role="status">正在读取稿件…</p>
      <template v-else-if="!items.length && !error">
        <p v-if="hasSubmissions === false" class="experience-empty">活动尚未收稿</p>
        <p v-else-if="hasSubmissions" class="experience-empty">该状态下暂无稿件</p>
        <p v-else-if="!events.length" class="experience-empty">暂无可处理的活动</p>
      </template>
      <div v-if="items.length" class="submission-grid">
        <article v-for="row in items" :key="row.id" class="workflow-box">
          <div class="submission-title">
            <h2>{{ row.title }}</h2>
            <span class="workflow-badge">{{ submissionStatusLabels[row.status] }}</span>
          </div>
          <p>回执号 {{ row.receiptNo }}</p>
          <p>受理于 {{ displayBeijingTime(row.acceptedAt) }}</p>
          <button type="button" :disabled="busy || awaiting" @click="open(row)">处理进度</button>
        </article>
      </div>
      <button v-if="next" type="button" :disabled="busy || awaiting" @click="load(next, true)">
        加载更多稿件
      </button>
    </section>
    <WorkspaceDrawer
      title="投稿回执与处理进度"
      :open="selected !== null"
      :busy="busy || awaiting"
      @close="closeEditor"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <template v-if="selected">
        <h3 class="submission-wrap">{{ selected.title }}</h3>
        <p class="submission-wrap">征集活动 {{ selected.eventTitle }}</p>
        <p>
          回执号 {{ selected.receiptNo }} · 受理于 {{ displayBeijingTime(selected.acceptedAt) }}
        </p>
        <p class="submission-body">{{ selected.body }}</p>
        <form id="submission-editor" class="experience-editor" @submit.prevent="update">
          <label>
            当前处理状态
            <select v-model="newStatus" :disabled="busy || awaiting || stale">
              <option v-for="value in submissionStatuses" :key="value" :value="value">
                {{ submissionStatusLabels[value] }}
              </option>
            </select>
          </label>
        </form>
        <p v-if="stale">稿件已发生变化。关闭后将自动读取最新列表。</p>
        <section v-if="selected.history.length" aria-label="处理历史">
          <h3>处理历史</h3>
          <ol>
            <li v-for="entry in selected.history" :key="entry.version">
              {{ displayBeijingTime(entry.at) }} · {{ entry.operator }} ·
              {{ submissionStatusLabels[entry.from] }} → {{ submissionStatusLabels[entry.to] }}
            </li>
          </ol>
        </section>
      </template>
      <template #footer>
        <button
          type="submit"
          form="submission-editor"
          class="business-primary"
          :disabled="busy || awaiting || stale || newStatus === selected?.status"
        >
          保存进度
        </button>
      </template>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.submission-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
  gap: 1rem;
  margin: 1rem 0;
}
.submission-title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.75rem;
}
.submission-title h2 {
  overflow-wrap: anywhere;
  min-width: 0;
  margin: 0;
  font-size: 1.1rem;
}
.submission-title span {
  flex: none;
  white-space: nowrap;
}
.submission-wrap,
.submission-body {
  overflow-wrap: anywhere;
}
.submission-body {
  white-space: pre-wrap;
}
</style>
