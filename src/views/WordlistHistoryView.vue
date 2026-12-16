<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import FloatingNotice from '@/components/FloatingNotice.vue'
import LocalPagination from '@/components/LocalPagination.vue'
import { useLocalPagination } from '@/composables/useLocalPagination'
import { computed, ref } from 'vue'
import { useWordlists } from '@/composables/useWordlists'
import type { WordlistKind } from '@/types/wordlists'

const { items, heads, busy, error, workspace, labels, load, status } = useWordlists()
const filter = ref<WordlistKind | ''>('')
const rows = computed(() =>
  items.value.filter((item) => !filter.value || item.kind === filter.value),
)
const { pageSize, page, pageRows } = useLocalPagination(rows)
const { feedback: readFeedback } = useOperationFeedback(() => Boolean(error.value))
useAutomaticRefresh(
  () => load(),
  () => workspace.allowed() && !busy.value,
)
</script>

<template>
  <FloatingNotice
    v-if="readFeedback.message"
    :message="readFeedback.message"
    :tone="readFeedback.tone"
    :revision="readFeedback.revision"
  />
  <main class="experience-page workflow wordlist-workspace" aria-label="词库发布记录">
    <WorkspaceHeading
      title="词库发布历史"
      description="查看草稿、生效版与归档版；恢复为新草稿后仍需试跑和发布确认。"
    />
    <section v-if="workspace.allowed()" class="experience-panel">
      <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
      <p v-if="busy && !rows.length" role="status">正在读取词库版本…</p>
      <div class="experience-filters">
        <label>
          词库
          <select v-model="filter">
            <option value="">全部</option>
            <option v-for="head in heads" :key="head.kind" :value="head.kind">
              {{ labels[head.kind] }}
            </option>
          </select>
        </label>
      </div>
      <p v-if="!busy && !rows.length">暂无版本记录</p>
      <div
        v-else-if="rows.length"
        class="business-table"
        role="region"
        aria-label="词库发布记录"
        tabindex="0"
      >
        <table>
          <thead>
            <tr>
              <th scope="col">词库</th>
              <th scope="col">状态</th>
              <th scope="col">资源版本</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in pageRows" :key="item.id">
              <th scope="row">{{ labels[item.kind] }}</th>
              <td>{{ status(item.status) }}</td>
              <td>{{ item.version }} · {{ item.id }}</td>
              <td>
                <RouterLink :to="{ name: 'wordlist-list', query: { version: item.id } }">
                  {{ item.status === 'archived' ? '查看或恢复' : '查看版本' }}
                </RouterLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <LocalPagination
        v-model:page="page"
        v-model:size="pageSize"
        :total="rows.length"
        :disabled="busy"
      />
    </section>
  </main>
</template>
