<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { createTaskBoxClient } from '@/services/task-box'
import type { BoxEvent, HistoryPage } from '@/services/task-box'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime as time } from '@/utils/admin-time'

const props = defineProps<{ eventId: string }>()
const emit = defineEmits<{ loaded: [event: BoxEvent] }>()
const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () =>
  admin.canOperateCommunity('task_box_history') && admin.forbidden === initialForbidden
type Log = HistoryPage['logs'][number]
const logs = ref<Log[] | null>(null)
function clear() {
  logs.value = null
}
const { allowed, token, busy, error, awaiting, notice, feedback, read } = useCommunityWorkspace(
  clear,
  permitted,
)
const client = createTaskBoxClient(token, allowed)
function load(interactive = false) {
  return read(
    (signal) => client.history(props.eventId, 1, { q: '', completion: '' }, signal),
    (data) => {
      logs.value = data.logs
      emit('loaded', data.event)
    },
    interactive,
    clear,
  )
}
function label(log: Log, started: boolean) {
  if (log.action === 'create') return '新建活动'
  if (log.action === 'update') return '更新配置'
  const enabled = log.enabled ?? (log.action === 'toggle' ? undefined : log.action === 'enable')
  if (enabled === undefined) return '切换开关'
  if (!log.config) return enabled ? '开启活动' : '关闭活动'
  const at = Date.parse(log.createdAt)
  if (at >= Date.parse(log.config.opens_at)) return enabled ? '开启入口' : '关闭入口'
  if (enabled) return started ? '恢复收集' : '启用活动'
  return at < Date.parse(log.config.starts_at) ? '取消预约' : '提前停收'
}
const timeline = computed(() => {
  let started = false
  let previous: Log | undefined
  return [...(logs.value ?? [])]
    .sort((a, b) => a.version - b.version)
    .map((log) => {
      const at = Date.parse(log.createdAt)
      // 已启用区间跨过开始时间即进入收集，才能区别启用草稿与恢复停收期次。
      if (previous?.config && (previous.enabled ?? previous.action === 'enable')) {
        started ||= at >= Date.parse(previous.config.starts_at)
      }
      const title = label(log, started)
      previous = log
      return { ...log, title }
    })
    .reverse()
})
onMounted(() => void load())
useAutomaticRefresh(
  load,
  () => allowed() && !busy.value,
  () => !!error.value,
)
</script>

<template>
  <section v-if="allowed()" class="experience-panel" aria-label="操作记录" :aria-busy="busy">
    <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" />
    <ol v-if="timeline.length && !error" class="box-log">
      <li v-for="log in timeline" :key="log.version">
        <time :datetime="log.createdAt" class="box-note box-time">{{ time(log.createdAt) }}</time>
        <h2>{{ log.title }}</h2>
        <details v-if="log.config">
          <summary>当时配置</summary>
          <dl class="box-config-fields box-card">
            <dt>活动名称</dt>
            <dd>{{ log.config.name }}</dd>
            <template v-if="log.config.description">
              <dt>活动说明</dt>
              <dd>{{ log.config.description }}</dd>
            </template>
            <dt>开始时间</dt>
            <dd>
              <time :datetime="log.config.starts_at">{{ time(log.config.starts_at) }}</time>
            </dd>
            <dt>开盒时间</dt>
            <dd>
              <time :datetime="log.config.opens_at">{{ time(log.config.opens_at) }}</time>
            </dd>
            <dt>类别</dt>
            <dd>{{ log.config.category }}</dd>
            <dt>标签</dt>
            <dd>{{ log.config.tag }}</dd>
            <dt>任务类别</dt>
            <dd>{{ log.config.kinds.join('、') }}</dd>
            <template v-if="log.enabled !== undefined">
              <dt>开关</dt>
              <dd>{{ log.enabled ? '已开启' : '已关闭' }}</dd>
            </template>
          </dl>
        </details>
      </li>
    </ol>
    <p v-else class="experience-empty">{{ busy ? '正在读取操作历史…' : '暂无操作记录' }}</p>
  </section>
</template>
