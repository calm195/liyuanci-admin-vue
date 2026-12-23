<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { taskBoxPages } from '@/router/navigation'
import { createTaskBoxClient, pageSize } from '@/services/task-box'
import type { BoxEvent } from '@/services/task-box'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime as time } from '@/utils/admin-time'
import TaskBoxHistoryDetail from './TaskBoxHistoryDetail.vue'
import TaskBoxOperationHistory from './TaskBoxOperationHistory.vue'
import './task-box.css'

const props = defineProps<{ section: 'history' | 'wishes' }>()
const route = useRoute()
const router = useRouter()
const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () =>
  admin.canOperateCommunity('task_box_history') && admin.forbidden === initialForbidden
const periods = ref<BoxEvent[]>([])
const defaultPeriod = ref<BoxEvent | null>(null)
const page = ref(0)
const total = ref(0)
const directTitle = ref('')
const activeEvent = ref<BoxEvent | null>(null)
function clear() {
  directTitle.value = ''
  periods.value = []
  defaultPeriod.value = null
  activeEvent.value = null
  page.value = 0
  total.value = 0
}
const { allowed, token, busy, error, awaiting, notice, feedback, read } = useCommunityWorkspace(
  clear,
  permitted,
)
const client = createTaskBoxClient(token, allowed)
const eventId = computed(() => {
  const id = route.query['event']
  return typeof id === 'string' && id ? id : (defaultPeriod.value?.id ?? '')
})
const choices = computed(() => {
  const available = new Map(periods.value.map((event) => [event.id, event]))
  if (defaultPeriod.value?.id === eventId.value && !available.has(eventId.value))
    available.set(eventId.value, defaultPeriod.value)
  if (activeEvent.value?.id === eventId.value)
    available.set(activeEvent.value.id, activeEvent.value)
  return [...available.values()]
})
const chosen = computed({
  get: () => choices.value.find((event) => event.id === eventId.value)?.id ?? '',
  set: (event) => {
    void router
      .push({
        path: taskBoxPages[props.section].path,
        query: { ...route.query, event },
        hash: route.hash,
      })
      .catch(() => {
        if (allowed()) error.value = '期次切换未完成，请重试。'
      })
  },
})
const more = computed(() => page.value * pageSize < total.value)
function label(event: BoxEvent) {
  const openTime = time(event.opens_at)
  const name = `${event.name} · ${openTime} 开盒`
  return choices.value.some(
    (other) =>
      other.id !== event.id && other.name === event.name && time(other.opens_at) === openTime,
  )
    ? `${name} · ${time(event.starts_at)} 开始 · ${event.tag}`
    : name
}
let requestedPage = 1
function loadPeriods(target = 1) {
  requestedPage = target
  return read(
    (signal) => client.events(target, { q: '', phase: '' }, signal),
    (data) => {
      const previous = data.page === 1 ? [] : periods.value
      const distinct = new Map([...previous, ...data.items].map((event) => [event.id, event]))
      // 加载新期次不能跳走运营人员正在查看的默认期次。
      if (!distinct.size) defaultPeriod.value = null
      else
        defaultPeriod.value =
          distinct.get(defaultPeriod.value?.id ?? '') ??
          defaultPeriod.value ??
          data.items[0] ??
          null
      periods.value = [...distinct.values()]
      page.value = data.page
      total.value = data.total
    },
    target !== 1,
  )
}
function showEvent(event: BoxEvent) {
  if (event.id === eventId.value && allowed()) activeEvent.value = event
}
// 期次是子视图的挂载键，旧请求、筛选、页码和抽屉随子视图一起卸载。
watch(
  eventId,
  () => {
    directTitle.value = ''
    activeEvent.value = null
  },
  { flush: 'sync' },
)
onMounted(() => void loadPeriods())
useAutomaticRefresh(
  () => loadPeriods(error.value ? requestedPage : 1),
  () => allowed() && !busy.value && (page.value <= 1 || !!error.value),
  () => !!error.value,
)
</script>

<template>
  <main
    v-if="allowed()"
    class="experience-page box-workspace"
    :aria-label="taskBoxPages[section].title"
  >
    <WorkspaceHeading v-if="section === 'history'" :title="taskBoxPages.history.title" />
    <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" />
    <component
      :is="section === 'wishes' && eventId ? TaskBoxHistoryDetail : 'section'"
      :key="section + '-' + eventId"
      v-bind="
        section === 'wishes' && eventId
          ? { eventId }
          : { class: 'experience-panel', 'aria-label': '期次选择', 'aria-busy': busy }
      "
      @linked-title="directTitle = $event"
    >
      <div
        v-if="choices.length || error || eventId"
        :class="section === 'wishes' && eventId ? 'box-period' : 'box-toolbar'"
      >
        <label v-if="choices.length || eventId" class="box-period-select">
          <span id="task-box-period-label">活动期次</span>
          <select v-model="chosen" aria-labelledby="task-box-period-label">
            <option value="" disabled>
              {{ eventId ? directTitle || '链接指定期次' : '请选择期次' }}
            </option>
            <option v-for="event in choices" :key="event.id" :value="event.id">
              {{ label(event) }}
            </option>
          </select>
        </label>
        <button v-if="error" type="button" :disabled="busy" @click="loadPeriods(requestedPage)">
          重试加载期次
        </button>
        <button v-else-if="more" type="button" :disabled="busy" @click="loadPeriods(page + 1)">
          加载更多期次
        </button>
      </div>
      <p v-else class="experience-empty">{{ busy ? '正在读取期次…' : '暂无可查阅的活动期次' }}</p>
    </component>
    <TaskBoxOperationHistory
      v-if="eventId && section === 'history'"
      :key="'history-' + eventId"
      :event-id="eventId"
      @loaded="showEvent"
    />
  </main>
</template>
