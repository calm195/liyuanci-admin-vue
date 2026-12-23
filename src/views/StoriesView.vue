<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { onMounted, ref } from 'vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import ContentImages from '@/components/ContentImages.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import { displayBeijingTime } from '@/utils/admin-time'
import { createStoriesClient, type StorySummary } from '@/services/content-management'
import { useAdminStore } from '@/stores/admin'
import { ApiError } from '@/services/admin'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
const input = ref('')
const keyword = ref('')
const result = ref<Awaited<ReturnType<typeof client.search>>>()
const detail = ref<Awaited<ReturnType<typeof client.detail>>>()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const stale = ref('')
const workspace = useAdminWorkspace(() => {
  result.value = undefined
  detail.value = undefined
  input.value = ''
  keyword.value = ''
  open.value = false
  error.value = ''
  stale.value = ''
  busy.value = false
})
const client = createStoriesClient(useAdminStore().session?.token ?? '', workspace.allowed)
const { feedback, run } = useOperationFeedback(
  () => !!error.value,
  () => error.value,
)
async function load(page = 1) {
  workspace.cancel()
  busy.value = true
  await workspace.run(
    (signal) => client.search(keyword.value, page, signal),
    async (value) => {
      result.value = value
      error.value = ''
      if (page > 1 && !value.items.length)
        await load(Math.max(1, Math.min(page - 1, Math.ceil(value.total / 10))))
    },
    (cause) => {
      error.value = reviewErrorMessage(cause)
    },
    () => {
      busy.value = false
    },
  )
}
function reset() {
  input.value = ''
  search()
}
function search() {
  keyword.value = input.value.trim()
  result.value = undefined
  stale.value = ''
  void run(() => load())
}
function close() {
  workspace.cancel()
  open.value = false
  detail.value = undefined
  busy.value = false
  error.value = ''
}
async function inspect(row: StorySummary) {
  workspace.cancel()
  busy.value = true
  error.value = ''
  open.value = true
  stale.value = ''
  await workspace.run(
    (signal) => client.detail(row, signal),
    (value) => {
      detail.value = value
    },
    async (cause) => {
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
        const page = result.value?.page
        close()
        stale.value = '故事已更新或不可见，已重新查询列表。'
        result.value = undefined
        await load(page)
      } else error.value = reviewErrorMessage(cause)
    },
    () => {
      busy.value = false
    },
  )
}
onMounted(() => load())
useAutomaticRefresh(
  () => (open.value && detail.value ? inspect(detail.value) : load(result.value?.page)),
  () => workspace.allowed() && !busy.value && (!open.value || !!detail.value),
)
</script>
<template>
  <main class="experience-page">
    <FloatingNotice
      v-if="feedback.message"
      :message="feedback.message"
      :tone="feedback.tone"
      :revision="feedback.revision"
    />
    <WorkspaceHeading title="还愿故事" description="仅展示当前公开的故事，可回看对应的原心愿。" />
    <section class="experience-panel">
      <form @submit.prevent="search">
        <input
          v-model="input"
          type="search"
          aria-label="原心愿标题或故事内容"
          placeholder="搜索原心愿标题或故事内容"
          maxlength="100"
        /><button class="business-primary">搜索</button
        ><button type="button" @click="reset">重置</button>
      </form>
      <p v-if="stale" role="alert">{{ stale }}</p>
      <p v-if="error && !open" role="alert">
        {{ error }} <AutomaticRead @read="load(result?.page)" />
      </p>
      <p v-if="busy && !result" role="status">正在读取故事…</p>
      <template v-if="result">
        <div class="business-table">
          <table>
            <thead>
              <tr>
                <th>原心愿</th>
                <th>故事摘要</th>
                <th>公开时间</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in result.items" :key="row.id">
                <td>{{ row.title }}</td>
                <td>{{ row.excerpt }}</td>
                <td>{{ displayBeijingTime(row.publishedAt) }}</td>
                <td><button @click="inspect(row)">查看故事</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!result.items.length" class="experience-empty">暂无符合条件的公开故事</p>
        <NumberedPagination
          :page="result.page"
          :page-size="10"
          fixed-size
          :total="result.total"
          @turn="load"
        />
      </template>
    </section>
    <WorkspaceDrawer :open="open" title="还愿故事" @close="close">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="busy && !detail" role="status">正在读取故事…</p>
      <template v-if="detail">
        <h2>{{ detail.title }}</h2>
        <p>{{ displayBeijingTime(detail.publishedAt) }}</p>
        <article v-for="key in ['story', 'original'] as const" :key="key">
          <h3>{{ key === 'story' ? '公开故事' : '回看原心愿' }} · {{ detail[key].author }}</h3>
          <p v-if="detail[key].notice">{{ detail[key].notice }}</p>
          <p>{{ detail[key].body }}</p>
          <ContentImages v-if="detail[key].images?.length" :images="detail[key].images" />
        </article>
      </template>
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
form {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 18px;
}
input {
  min-width: 0;
  width: min(320px, 100%);
}
td {
  min-width: 105px;
  overflow-wrap: anywhere;
  white-space: normal;
}
td:nth-child(2) {
  min-width: 190px;
}
article {
  border-top: 1px solid var(--border-color);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
