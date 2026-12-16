<script setup lang="ts">
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, reactive, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { categoryNames, createGuideOperationsClient } from '@/services/guide-operations'
import type { GuideRecommendation, GuideRecommendationFilters } from '@/services/guide-operations'
import { ApiError } from '@/services/admin'
import { useAdminStore } from '@/stores/admin'

const admin = useAdminStore()
const permitted = () => admin.canOperateCommunity('guide_recommendations')
const scopes = [
  { id: 'all', label: '全部攻略' },
  { id: 'home', label: '首页展示中' },
  { id: 'recommended', label: '人工推荐' },
] as const
const filters = reactive<GuideRecommendationFilters>({ keyword: '', category: '', scope: 'all' })
const candidateFilters = reactive<GuideRecommendationFilters>({
  keyword: '',
  category: '',
  scope: 'available',
})
const activeFilters = ref({ ...filters })
const activeCandidateFilters = ref({ ...candidateFilters })
const rows = ref<GuideRecommendation[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const candidates = ref<GuideRecommendation[]>([])
const candidateNext = ref<string | null>(null)
const picking = ref(false)
const configVersion = ref<number | null>(null)
const displayCount = ref(0)
const currentCount = ref(0)
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    rows.value = []
    candidates.value = []
    next.value = null
    extended.value = false
    candidateNext.value = null
    picking.value = false
    configVersion.value = null
    displayCount.value = 0
    currentCount.value = 0
  }, permitted)
const client = createGuideOperationsClient(token, allowed)
useUnsavedChanges(
  () =>
    configVersion.value !== null && !awaiting.value && displayCount.value !== currentCount.value,
  '离开将放弃尚未保存的首页展示数量。',
)

function sameFilters(a: GuideRecommendationFilters, b: GuideRecommendationFilters) {
  return a.scope === b.scope && a.category === b.category && a.keyword.trim() === b.keyword.trim()
}
const tableAligned = computed(() => sameFilters(filters, activeFilters.value))
const candidatesAligned = computed(() =>
  sameFilters(candidateFilters, activeCandidateFilters.value),
)

async function load(cursor: string | null = null, interactive = false, background = false) {
  if (busy.value || awaiting.value || (cursor && !tableAligned.value)) return
  const query = cursor ? activeFilters.value : { ...filters, keyword: filters.keyword.trim() }
  if (!cursor && !background) {
    rows.value = []
    next.value = null
  }
  let expired = false
  await read(
    (signal) => client.recommendations(cursor, query, signal),
    (data) => {
      activeFilters.value = query
      rows.value = cursor ? [...rows.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
      const dirty = displayCount.value !== currentCount.value
      if (!dirty || stale.value) {
        configVersion.value = data.configVersion
        displayCount.value = data.displayCount
        currentCount.value = data.displayCount
      }
    },
    interactive,
    (cause) => {
      expired =
        !!cursor && cause instanceof ApiError && cause.serverErrorCode === 'GUIDE_RANK_CHANGED'
    },
  )
  if (expired && allowed() && sameFilters(filters, query)) {
    await load()
    if (allowed() && !error.value) {
      notice.tone = 'info'
      notice.message = '排行已有变化，已重新查询第一页。'
      notice.revision++
    }
  }
}
function search(scope = filters.scope) {
  if (busy.value || awaiting.value) return
  filters.scope = scope
  return load(null, true)
}
async function loadCandidates(cursor: string | null = null) {
  if (busy.value || awaiting.value || (cursor && !candidatesAligned.value)) return
  const query = cursor
    ? activeCandidateFilters.value
    : { ...candidateFilters, keyword: candidateFilters.keyword.trim() }
  if (!cursor) {
    candidates.value = []
    candidateNext.value = null
  }
  let expired = false
  await read(
    (signal) => client.recommendations(cursor, query, signal),
    (data) => {
      activeCandidateFilters.value = query
      candidates.value = cursor ? [...candidates.value, ...data.items] : data.items
      candidateNext.value = data.next
    },
    true,
    (cause) => {
      expired =
        !!cursor && cause instanceof ApiError && cause.serverErrorCode === 'GUIDE_RANK_CHANGED'
    },
  )
  if (expired && allowed() && picking.value && sameFilters(candidateFilters, query))
    await loadCandidates()
}
function searchCandidates() {
  return loadCandidates()
}
function openPicker() {
  picking.value = true
  candidates.value = []
  candidateNext.value = null
  candidateFilters.keyword = ''
  candidateFilters.category = ''
  return searchCandidates()
}
function toggle(row: GuideRecommendation) {
  if (picking.value ? !candidatesAligned.value : !tableAligned.value) return
  return write(
    async (key, signal) => {
      try {
        return await client.recommend(row, key, signal)
      } catch (cause) {
        if (allowed() && !signal.aborted && cause instanceof ApiError && cause.status === 404) {
          rows.value = rows.value.filter((item) => item.id !== row.id)
          candidates.value = candidates.value.filter((item) => item.id !== row.id)
          next.value = null
          candidateNext.value = null
        }
        throw cause
      }
    },
    () => {
      picking.value = false
      return load()
    },
    (result, verified) => {
      const current = result.recommended
      if (current === row.recommended)
        return `原操作已受理，当前${current ? '仍为人工推荐' : '未开启人工推荐'}。`
      if (verified) return `原操作已受理，当前${current ? '已开启人工推荐' : '未开启人工推荐'}。`
      return row.recommended ? '已取消人工推荐，推荐加分已清零' : '已开启人工推荐，热度增加 100 分'
    },
  )
}
function configure() {
  const version = configVersion.value
  const count = displayCount.value
  if (
    version == null ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 20 ||
    count === currentCount.value
  )
    return
  return write(
    (key, signal) => client.configureRecommendations(count, version, key, signal),
    (result) => {
      configVersion.value = result.configVersion
      currentCount.value = result.displayCount
      displayCount.value = currentCount.value
      return load()
    },
    (result) => `原操作已受理，当前首页展示数量为 ${result.displayCount}。`,
  )
}
onMounted(() => void load())
useAutomaticRefresh(
  () => load(null, false, true),
  () =>
    allowed() &&
    !extended.value &&
    !busy.value &&
    !awaiting.value &&
    !picking.value &&
    tableAligned.value &&
    displayCount.value === currentCount.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="攻略首页推荐">
    <WorkspaceHeading
      title="首页推荐"
      description="人工推荐增加 100 分。首页按总热度排名展示，最终以「首页展示中」为准。"
    >
      <button
        type="button"
        class="business-primary"
        :disabled="busy || awaiting || stale"
        @click="openPicker"
      >
        新增推荐
      </button>
    </WorkspaceHeading>
    <button
      v-if="error && !picking"
      type="button"
      :disabled="busy || awaiting"
      @click="load(null, true)"
    >
      重试查询排行
    </button>
    <CommunityFeedback
      :notice-only="!!picking"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <form
      v-if="configVersion !== null"
      class="experience-panel experience-filters"
      @submit.prevent="configure"
    >
      <label>
        首页展示数量
        <input
          v-model.number="displayCount"
          type="number"
          min="1"
          max="20"
          required
          :disabled="busy || awaiting || stale"
        />
      </label>
      <button
        type="submit"
        class="business-primary"
        :disabled="busy || awaiting || stale || displayCount === currentCount"
      >
        保存展示数量
      </button>
    </form>
    <section
      class="experience-panel experience-table-panel"
      aria-label="攻略排行"
      :aria-busy="busy"
    >
      <div class="experience-filters" aria-label="攻略排行范围" role="group">
        <button
          v-for="scope in scopes"
          :key="scope.id"
          type="button"
          :class="{ 'business-primary': filters.scope === scope.id }"
          :aria-pressed="filters.scope === scope.id"
          :disabled="busy || awaiting"
          @click="search(scope.id)"
        >
          {{ scope.label }}
        </button>
      </div>
      <form class="experience-filters" @submit.prevent="search()">
        <label>攻略标题<input v-model="filters.keyword" :disabled="busy || awaiting" /></label>
        <label
          >攻略分类
          <select v-model="filters.category" :disabled="busy || awaiting">
            <option value="">全部分类</option>
            <option v-for="(name, category) in categoryNames" :key="category" :value="category">
              {{ name }}
            </option>
          </select>
        </label>
        <button type="submit" :disabled="busy || awaiting">搜索</button>
      </form>
      <p v-if="busy && !picking && !rows.length" role="status">正在读取攻略排行…</p>
      <p v-if="!rows.length && !busy && !error" class="experience-empty">
        暂无符合条件的攻略。可切换筛选，或通过审核后再设置推荐。
      </p>
      <div v-if="rows.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">全局名次</th>
              <th scope="col">攻略</th>
              <th scope="col">近七天互动分</th>
              <th scope="col">推荐加分</th>
              <th scope="col">总热度</th>
              <th scope="col">首页状态</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>{{ row.rank }}</td>
              <th scope="row">
                {{ row.title }} · {{ categoryNames[row.category] ?? row.category }}
              </th>
              <td>{{ row.interactionHeat }}</td>
              <td>{{ row.recommended ? '+100 · 人工推荐' : '0' }}</td>
              <td>{{ row.total }}</td>
              <td>{{ row.onHome ? '展示中' : '未展示' }}</td>
              <td>
                <button
                  type="button"
                  :disabled="busy || awaiting || stale || !tableAligned"
                  @click="toggle(row)"
                >
                  {{ row.recommended ? '取消推荐' : '开启推荐' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <button
        v-if="next"
        type="button"
        :disabled="busy || awaiting || stale || !tableAligned"
        @click="load(next, true)"
      >
        加载更多攻略
      </button>
    </section>

    <WorkspaceDrawer
      title="新增推荐"
      :open="picking"
      :busy="busy || awaiting"
      @close="picking = false"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p>选择一篇可公开的攻略，为它增加 100 分。</p>
      <form class="experience-filters" @submit.prevent="searchCandidates">
        <label
          >攻略标题<input v-model="candidateFilters.keyword" :disabled="busy || awaiting"
        /></label>
        <label
          >攻略分类
          <select v-model="candidateFilters.category" :disabled="busy || awaiting">
            <option value="">全部分类</option>
            <option v-for="(name, category) in categoryNames" :key="category" :value="category">
              {{ name }}
            </option>
          </select>
        </label>
        <button type="submit" :disabled="busy || awaiting">搜索候选</button>
      </form>
      <p v-if="!candidates.length && !busy && !error" class="experience-empty">
        暂无可新增的攻略。可调整搜索条件，或先审核新的攻略。
      </p>
      <ul v-else class="candidate-list">
        <li v-for="row in candidates" :key="row.id">
          <div>
            <strong>{{ row.title }}</strong>
            <p>
              {{ categoryNames[row.category] ?? row.category }} · 全局第 {{ row.rank }} 名 ·
              {{ row.total }} 分
            </p>
          </div>
          <button
            type="button"
            :disabled="busy || awaiting || stale || !candidatesAligned"
            @click="toggle(row)"
          >
            开启推荐
          </button>
        </li>
      </ul>
      <button
        v-if="candidateNext"
        type="button"
        :disabled="busy || awaiting || stale || !candidatesAligned"
        @click="loadCandidates(candidateNext)"
      >
        加载更多候选
      </button>
    </WorkspaceDrawer>
  </main>
</template>

<style scoped>
.candidate-list {
  display: grid;
  gap: 0.75rem;
  margin: 0.75rem 0;
  padding: 0;
  list-style: none;
}
.candidate-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-block: 0.5rem;
  border-bottom: 1px solid var(--border-color);
}
.candidate-list p {
  margin: 0.25rem 0 0;
  color: var(--text-secondary);
}
</style>
