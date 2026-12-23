<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { createTaskBoxClient, isRevealed, pageSize, phaseLabels, phases } from '@/services/task-box'
import type { BoxEvent, EventInput, Phase } from '@/services/task-box'
import { taskBoxPages } from '@/router/navigation'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime as time, toBeijingField, fromBeijingField } from '@/utils/admin-time'
import TaskBoxKindsEditor from './TaskBoxKindsEditor.vue'
import './task-box.css'

const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () =>
  admin.forbidden === initialForbidden && admin.canOperateCommunity('task_box_configuration')
const rows = ref<BoxEvent[]>([])
const page = ref(1)
const total = ref(0)
const filters = ref<{ phase: Phase | ''; q: string }>({ phase: '', q: '' })
let applied = { ...filters.value }
const selected = ref<BoxEvent | null>(null)
const draft = ref<EventInput | null>(null)
let initialDraft = ''
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== initialDraft)
const formError = ref('')
const locked = computed(
  () => !!selected.value && !['scheduled', 'draft'].includes(selected.value.phase),
)
function close() {
  selected.value = null
  draft.value = null
  initialDraft = ''
  formError.value = ''
}
function clear() {
  rows.value = []
  total.value = 0
  page.value = 1
  close()
}
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(clear, permitted)
const client = createTaskBoxClient(token, allowed)
const blocked = computed(() => busy.value || awaiting.value)
const writeBlocked = computed(() => blocked.value || stale.value || !!error.value)
async function load(target = 1, interactive = false, keepConfirmed = false) {
  let crossed = false
  await read(
    (signal) => client.events(target, applied, signal),
    (data) => {
      crossed =
        data.page !== 1 &&
        data.items.some(
          (row) =>
            isRevealed(row) && rows.value.some((prev) => prev.id === row.id && !isRevealed(prev)),
        )
      rows.value = data.items
      total.value = data.total
      page.value = data.page
    },
    interactive,
    keepConfirmed ? undefined : clear,
  )
  if (crossed && allowed()) await load(1, interactive, keepConfirmed)
}
function search() {
  applied = { ...filters.value, q: filters.value.q.trim() }
  return load(1, true)
}
function finish() {
  close()
  if (stale.value) void load(page.value)
}
function edit(current: BoxEvent | null) {
  if (writeBlocked.value) return
  selected.value = current
  draft.value = current
    ? {
        name: current.name,
        description: current.description,
        starts_at: toBeijingField(current.starts_at),
        opens_at: toBeijingField(current.opens_at),
        category: current.category,
        tag: current.tag,
        kinds: [...current.kinds],
      }
    : { name: '', description: '', starts_at: '', opens_at: '', category: '', tag: '', kinds: [''] }
  initialDraft = JSON.stringify(draft.value)
}
function toggleLabel(event: BoxEvent) {
  switch (event.phase) {
    case 'collecting':
      return '提前停收'
    case 'paused':
      return '恢复收集'
    case 'scheduled':
      return '取消预约'
    case 'open':
      return '关闭入口'
    case 'closed':
      return '开启入口'
    case 'draft':
      return '启用活动'
  }
}
function expiredDraft(event: BoxEvent) {
  return event.phase === 'draft' && Date.parse(event.server_time) >= Date.parse(event.opens_at)
}
function save() {
  const value = draft.value
  const current = selected.value
  if (!value || writeBlocked.value) return
  const kinds =
    current && locked.value ? [...current.kinds] : value.kinds.map((kind) => kind.trim())
  const input: EventInput = {
    name: value.name.trim(),
    description: value.description.trim(),
    category: value.category.trim(),
    tag: value.tag.trim(),
    kinds,
    starts_at:
      current && value.starts_at === toBeijingField(current.starts_at)
        ? current.starts_at
        : fromBeijingField(value.starts_at),
    opens_at:
      current && value.opens_at === toBeijingField(current.opens_at)
        ? current.opens_at
        : fromBeijingField(value.opens_at),
  }
  if (!input.name || !input.category || !kinds.length || kinds.some((kind) => !kind)) {
    formError.value = '请填写活动名称和类别，任务类别不能为空。'
  } else if ([...input.name].length > 80 || [...input.description].length > 2000) {
    formError.value = '活动名称最多 80 字，说明最多 2000 字。'
  } else if (
    [...input.category].length > 40 ||
    kinds.length > 50 ||
    kinds.some((kind) => [...kind].length > 40)
  ) {
    formError.value = '每个类别名称最多 40 字，任务类别最多 50 项。'
  } else if (
    new Set(kinds.map((kind) => kind.normalize('NFKC').toLowerCase())).size !== kinds.length
  ) {
    formError.value = '任务类别不能重复。'
  } else if (!/^[#＃]?[\p{L}\p{N}_]{1,20}$/u.test(input.tag)) {
    formError.value = '默认标签须由 1 至 20 个字母、汉字、数字或下划线组成，可用 # 开头。'
  } else if (
    !input.starts_at ||
    !input.opens_at ||
    Date.parse(input.opens_at) <= Date.parse(input.starts_at)
  ) {
    formError.value = '开盒时间须晚于开始时间。'
  } else {
    formError.value = ''
    return write(
      (key, signal) => client.save(input, current, key, signal),
      async () => {
        close()
        await load(current ? page.value : 1)
      },
      current ? '活动配置已更新' : '活动已保存，启用后才可收集。',
      { invalid: '配置未保存，请核对文字、类别及活动时段。', requireReceipt: true, taskBox: true },
    )
  }
}
async function toggle(current: BoxEvent) {
  if (writeBlocked.value || draft.value || expiredDraft(current)) return
  await write(
    (key, signal) => client.toggle(current, key, signal),
    async (confirmed) => {
      // 回执先更新这一行。回读失败时保留已确认的开关，并冻结新写入直至重新读取。
      rows.value = rows.value
        .map((row) => (row.id === confirmed.id ? confirmed : row))
        .filter((row) => !applied.phase || row.phase === applied.phase)
      await load(page.value, false, true)
    },
    (confirmed) => (confirmed.enabled ? '活动开关已开启' : '活动开关已关闭'),
    {
      action: toggleLabel(current),
      verifyLabel: '核实本次切换',
      pending: '正在切换活动开关…',
      invalid: '操作未生效，请核对收集时段。',
      stateConflict: '收集时段已过期或与其他活动重叠，请核对最新时间。',
      refreshFailure: '开关已确认，列表暂时未更新。系统将自动核对。',
      requireReceipt: true,
      taskBox: true,
    },
  )
  if (stale.value && allowed()) await load(page.value)
}
async function retryOperation() {
  await retry()
  if (stale.value && !draft.value && allowed()) await load(page.value)
}
onMounted(() => void load())
useAutomaticRefresh(
  () => load(page.value, false, true),
  () => allowed() && !blocked.value && !draft.value,
  () => !!error.value,
)
function resetFilters() {
  filters.value = { phase: '', q: '' }
  return search()
}
</script>

<template>
  <main v-if="allowed()" class="experience-page box-workspace" aria-label="任务盒活动列表">
    <WorkspaceHeading
      :title="taskBoxPages.events.title"
      description="同时只可启用一期。提前停收后，已投任务仍按原定时间开盒。"
    >
      <button type="button" class="business-primary" :disabled="writeBlocked" @click="edit(null)">
        新建任务盒
      </button>
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="!!draft"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retryOperation"
    />
    <div v-if="error && !draft"></div>
    <section
      class="experience-panel experience-table-panel"
      aria-label="任务盒期次"
      :aria-busy="busy"
    >
      <form class="box-toolbar" @submit.prevent="search">
        <label class="box-search"
          >活动搜索<input
            v-model="filters.q"
            type="search"
            :disabled="blocked"
            placeholder="名称、临时类别或默认标签"
        /></label>
        <label
          >阶段<select v-model="filters.phase" :disabled="blocked">
            <option value="">全部阶段</option>
            <option v-for="phase in phases" :key="phase" :value="phase">
              {{ phaseLabels[phase]
              }}{{ phase === 'open' ? '（入口开）' : phase === 'closed' ? '（入口关）' : '' }}
            </option>
          </select></label
        >
        <button type="submit" class="business-primary" :disabled="blocked">查询</button>
        <button type="button" :disabled="blocked" @click="resetFilters">重置</button>
      </form>
      <div v-if="rows.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">活动名称</th>
              <th scope="col">开始时间</th>
              <th scope="col">开盒时间</th>
              <th scope="col">类别</th>
              <th scope="col">标签</th>
              <th scope="col">阶段</th>
              <th scope="col">开关</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <th scope="row" data-label="活动名称">{{ row.name }}</th>
              <td data-label="开始时间">
                <time class="box-time" :datetime="row.starts_at">{{ time(row.starts_at) }}</time>
              </td>
              <td data-label="开盒时间">
                <time class="box-time" :datetime="row.opens_at">{{ time(row.opens_at) }}</time>
              </td>
              <td data-label="类别">{{ row.category }}</td>
              <td data-label="标签">
                <span class="box-tag">{{ row.tag }}</span>
              </td>
              <td data-label="阶段">
                <span class="box-phase" :data-phase="row.phase">{{ phaseLabels[row.phase] }}</span>
              </td>
              <td data-label="开关">
                <button
                  type="button"
                  role="switch"
                  class="box-toggle"
                  :aria-checked="row.enabled"
                  :aria-label="`${row.name} · ${time(row.opens_at)} 开盒 · 活动开关`"
                  :title="toggleLabel(row)"
                  :disabled="writeBlocked || expiredDraft(row)"
                  @click="toggle(row)"
                >
                  <span class="box-toggle-track" aria-hidden="true"></span
                  >{{ row.enabled ? '已开启' : '已关闭' }}
                </button>
                <small v-if="expiredDraft(row)">请先调整开盒时间</small>
              </td>
              <td data-label="操作">
                <div class="box-actions">
                  <button type="button" :disabled="writeBlocked" @click="edit(row)">编辑</button>
                  <template v-if="admin.canOperateCommunity('task_box_history') && !awaiting">
                    <RouterLink :to="{ path: taskBoxPages.history.path, query: { event: row.id } }"
                      >历史</RouterLink
                    >
                    <RouterLink :to="{ path: taskBoxPages.wishes.path, query: { event: row.id } }"
                      >心愿盒</RouterLink
                    >
                  </template>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else-if="!error" class="experience-empty">
        {{ busy ? '正在读取活动…' : '没有符合条件的活动' }}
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
      :title="selected ? '编辑任务盒' : '新建任务盒'"
      :open="!!draft"
      :busy="blocked"
      :dirty="dirty && !stale"
      @close="finish"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retryOperation"
      />
      <p v-if="stale" class="experience-inline-error" role="alert">
        活动状态已变化或收集时段与其他预约冲突。关闭后将重新读取活动，请核对最新配置。
      </p>
      <form v-if="draft" id="box-editor" class="experience-editor" @submit.prevent="save">
        <fieldset :disabled="blocked || stale">
          <legend>活动信息</legend>
          <label>活动名称<input v-model="draft.name" required /></label>
          <label
            >活动说明<textarea
              v-model="draft.description"
              rows="3"
              placeholder="选填，最多 2000 字"
            />
          </label>
        </fieldset>
        <fieldset :disabled="blocked || stale || locked">
          <legend>收集规则</legend>
          <p v-if="locked" class="box-hint">
            收集开始后，时段、类别和标签已锁定。提前停收也不会改变开盒时间。
          </p>
          <label>开始时间<input v-model="draft.starts_at" type="datetime-local" required /></label>
          <label>开盒时间<input v-model="draft.opens_at" type="datetime-local" required /></label>
          <label
            >临时心愿类别<input v-model="draft.category" placeholder="例如 冬日任务盒" required
          /></label>
          <label>默认标签<input v-model="draft.tag" placeholder="#冬日任务盒" required /></label>
        </fieldset>
        <TaskBoxKindsEditor
          v-model="draft.kinds"
          :locked="blocked || stale || locked"
          @update:model-value="formError = ''"
        />
        <p v-if="!selected" class="box-note">保存后为未启用状态。请在活动列表中单独启用。</p>
        <p v-if="formError" role="alert" class="experience-inline-error">{{ formError }}</p>
      </form>
      <template #footer
        ><div class="drawer-actions">
          <button type="button" data-overlay-close :disabled="blocked">取消</button>
          <button type="submit" form="box-editor" class="business-primary" :disabled="writeBlocked">
            保存配置
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
