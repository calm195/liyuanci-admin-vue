<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import TaskBoxWishDrawer from './TaskBoxWishDrawer.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { createTaskBoxClient, isRevealed, pageSize } from '@/services/task-box'
import { displayBeijingTime as time } from '@/utils/admin-time'
import type { LinkedList, LinkedFilters, LinkedDetail } from '@/services/task-box'
import { useAdminStore } from '@/stores/admin'

const props = defineProps<{ eventId: string }>()
const emit = defineEmits<{ linkedTitle: [value: string] }>()
const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () =>
  admin.canOperateCommunity('task_box_history') && initialForbidden === admin.forbidden
const list = ref<LinkedList | null>(null)
const selected = ref('')
const refresh = ref(0)
const filters = ref<LinkedFilters>({ completion: '', q: '' })
const applied = ref({ ...filters.value })
const panel = ref<HTMLElement | null>(null)
watch(
  selected,
  (value, previous) => {
    if (value || !previous || !allowed()) return
    const index = list.value?.items.findIndex((row) => row.id === previous) ?? -1
    const trigger = panel.value?.querySelectorAll<HTMLButtonElement>('tbody button')[index]
    if (trigger && !trigger.disabled) trigger.focus({ preventScroll: true })
    else panel.value?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)
const opened = computed(() => list.value && isRevealed(list.value))
const tooLong = computed(() => [...filters.value.q.trim()].length > 80)
const changed = computed(
  () =>
    filters.value.q.trim() !== applied.value.q ||
    filters.value.completion !== applied.value.completion,
)
function clear() {
  emit('linkedTitle', '')
  list.value = null
  selected.value = ''
}
const { allowed, token, read, busy, error, awaiting, notice, feedback, cancelRead } =
  useCommunityWorkspace(clear, permitted)
const client = createTaskBoxClient(token, allowed)
async function load(page = 1, interactive = false) {
  const query = { ...applied.value }
  let crossed = false
  await read(
    (signal) => client.wishes(props.eventId, page, query, signal),
    (data) => {
      crossed = !!list.value && !opened.value && isRevealed(data) && data.page > 1
      if (crossed || !data.items.some((row) => row.id === selected.value)) selected.value = ''
      if (!crossed) list.value = data
      if (data.eventName && data.opensAt)
        emit('linkedTitle', data.eventName + ' · ' + time(data.opensAt) + ' 开盒')
      refresh.value++
    },
    interactive,
    clear,
  )
  if (crossed && allowed()) await load(1)
}
function search() {
  if (tooLong.value || busy.value) return
  selected.value = ''
  applied.value = {
    q: filters.value.q.trim(),
    completion: opened.value ? filters.value.completion : '',
  }
  return load(1, true)
}
function reset() {
  filters.value = { completion: '', q: '' }
  return search()
}
function updateSummary(detail: LinkedDetail) {
  if (detail.id !== selected.value || !list.value) return
  if (opened.value !== isRevealed(detail)) {
    selected.value = ''
    void load()
    return
  }
  const row = list.value.items.find((value) => value.id === detail.id)
  if (row) {
    row.title = detail.title
    row.owner = detail.owner
    row.tasks = detail.tasks
    row.comments = detail.comments
  }
}
function revoke(message: string) {
  cancelRead()
  clear()
  error.value = message
}
onMounted(() => void load())
useAutomaticRefresh(
  () => load(list.value?.page),
  () => allowed() && !busy.value,
  () => !!error.value,
)
</script>
<template>
  <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" />
  <section
    v-if="allowed()"
    ref="panel"
    tabindex="-1"
    class="experience-panel experience-table-panel"
    aria-label="公开心愿"
    :aria-busy="busy"
  >
    <form class="box-toolbar" @submit.prevent="search">
      <slot />
      <label class="box-search"
        >标题或作者<input
          v-model="filters.q"
          type="search"
          :disabled="busy"
          :aria-invalid="tooLong"
          placeholder="搜索标题或公开作者称呼"
      /></label>
      <label v-if="opened"
        >完成进度<select v-model="filters.completion" :disabled="busy">
          <option value="">全部心愿</option>
          <option value="done">含已完成任务</option>
          <option value="todo">含未完成任务</option>
        </select></label
      >
      <button type="submit" class="business-primary" :disabled="busy || tooLong">查询</button>
      <button type="button" :disabled="busy" @click="reset">重置</button>
      <p v-if="tooLong" class="experience-inline-error" role="alert">关键词不能超过 80 字。</p>
    </form>
    <div v-if="list?.items.length" class="business-table">
      <table>
        <thead>
          <tr>
            <th scope="col">标题</th>
            <th scope="col">任务数</th>
            <th scope="col">评论数</th>
            <th scope="col">作者</th>
            <th scope="col">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in list.items" :key="row.id">
            <th scope="row" data-label="标题">{{ row.title }}</th>
            <td data-label="任务数">{{ row.tasks ?? '暂无数据' }}</td>
            <td data-label="评论数">{{ opened ? (row.comments ?? '暂无数据') : '未开盒' }}</td>
            <td data-label="作者">{{ row.owner }}</td>
            <td data-label="操作">
              <button type="button" :disabled="busy" @click="selected = row.id">查看</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else-if="error" class="experience-empty">
      <button type="button" :disabled="busy" @click="load(1, true)">重新读取</button>
    </p>
    <p v-else class="experience-empty">
      {{ busy ? '正在读取公开心愿…' : '没有符合条件的公开心愿' }}
    </p>
    <NumberedPagination
      v-if="list?.total"
      :page="list.page"
      :total="list.total"
      :page-size="pageSize"
      fixed-size
      :disabled="busy || changed"
      @turn="load($event, true)"
    />
  </section>
  <TaskBoxWishDrawer
    v-if="selected && allowed()"
    :key="selected"
    :event-id="eventId"
    :wish-id="selected"
    :refresh="refresh"
    @close="selected = ''"
    @revoke="revoke"
    @summary="updateSummary"
  />
</template>
