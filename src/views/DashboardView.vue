<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import DashboardHotList from '@/components/DashboardHotList.vue'
import DashboardTrend from '@/components/DashboardTrend.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import { useAdminStore } from '@/stores/admin'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { readOverview, type Overview, type Period } from '@/services/dashboard'

const admin = useAdminStore()
const data = ref<Overview | null>(null)
const busy = ref(false)
const revision = ref(0)
const error = ref('')
const target = ref<Period>('month')
const workspace = useAdminWorkspace(() => {
  data.value = null
  error.value = ''
  busy.value = false
}, null)
async function load(range: Period, background = false) {
  workspace.cancel()
  if (!background) target.value = range
  busy.value = true
  await workspace.run(
    (signal) => readOverview(admin.session?.token ?? '', range, signal),
    (result) => {
      data.value = result
      if (!background || target.value === range) error.value = ''
    },
    (cause) => {
      error.value = reviewErrorMessage(cause)
    },
    () => {
      busy.value = false
    },
  )
}
const { feedback, run } = useOperationFeedback(
  () => !!error.value,
  () => error.value,
)
function read(range: Period, all = false) {
  if (all) revision.value++
  void run(() => load(range), all ? '统计已更新' : '')
}
onMounted(() => load('month'))
useAutomaticRefresh(
  () => {
    revision.value++
    return load(data.value?.range ?? target.value, true)
  },
  () => workspace.allowed() && !busy.value,
)
</script>
<template>
  <FloatingNotice
    v-if="feedback.message"
    :message="feedback.message"
    :tone="feedback.tone"
    :revision="feedback.revision"
  />
  <main class="dashboard" aria-label="首页">
    <header class="overview-head">
      <div>
        <h1>数据总览</h1>
        <small v-if="data" :title="data.generated + ' 北京时间'">{{
          error ? '上次成功 ' + data.generated : data.generated.slice(-8) + ' 更新'
        }}</small>
        <button
          class="refresh"
          type="button"
          title="刷新数据"
          aria-label="刷新数据"
          @click="read(data?.range ?? target, true)"
        >
          ↻
        </button>
      </div>
      <div>
        <small v-if="data"
          >{{ data.series[0]?.date.slice(0, data.range === 'month' ? 10 : 7) }} –
          {{ data.series.at(-1)?.date.slice(0, data.range === 'month' ? 10 : 7) }}</small
        >
        <div class="ranges" role="group" aria-label="趋势周期">
          <button :aria-pressed="(data?.range ?? target) === 'month'" @click="read('month')">
            最近一月</button
          ><button :aria-pressed="(data?.range ?? target) === 'year'" @click="read('year')">
            最近一年
          </button>
        </div>
      </div>
    </header>
    <p v-if="error" role="alert">
      {{ data && data.range !== target ? '周期切换失败，仍显示原周期。' : '统计读取失败。'
      }}{{ error }} <button @click="read(target)">重试</button>
    </p>
    <div v-if="data" class="dash-grid" :aria-busy="busy">
      <DashboardTrend :data="data" kind="users" />
      <DashboardTrend :data="data" kind="content" />
    </div>
    <div v-else-if="busy" role="status">正在读取统计…</div>
    <div class="dash-grid">
      <DashboardHotList kind="wish" title="心愿热点 TOP 10" :revision="revision" />
      <DashboardHotList kind="whisper" title="悄悄话热点 TOP 10" :revision="revision" />
    </div>
  </main>
</template>
<style scoped>
.dashboard,
.dash-grid {
  display: grid;
  gap: 20px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.dash-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.overview-head,
.overview-head > div,
.ranges {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.overview-head {
  justify-content: space-between;
}
h1 {
  font-size: 25px;
  margin: 0;
}
small {
  color: var(--text-secondary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.overview-head > div:first-child small:before {
  content: '';
  display: inline-block;
  background: #23b680;
  width: 7px;
  height: 7px;
  margin-right: 7px;
  border-radius: 50%;
}
.overview-head button {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  padding: 5px 14px;
  border-radius: 7px;
  min-height: 32px;
}
.overview-head .refresh {
  font-size: 18px;
  padding: 0 6px;
}
.ranges {
  gap: 0;
  border: 1px solid var(--border-color);
  border-radius: 10px;
  background: var(--surface);
  padding: 3px;
}
.ranges button[aria-pressed='true'] {
  color: var(--on-accent);
  background: var(--accent-color);
}
[role='alert'] {
  margin: 0;
  color: var(--danger-color);
}
@media (max-width: 1110px) {
  .dash-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 970px) {
  .overview-head > div:last-child small {
    display: none;
  }
}
</style>
