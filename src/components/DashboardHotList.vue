<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { readHotItems } from '@/services/dashboard'
import type { HotKind, HotItem } from '@/services/dashboard'

const props = defineProps<{ kind: HotKind; title: string; revision: number }>()
const admin = useAdminStore()
const items = ref<HotItem[]>([])
const busy = ref(false)
const updated = ref('')
const error = ref('')
let request = new AbortController()
const workspace = useAdminWorkspace(() => {
  request.abort()
  items.value = []
  updated.value = ''
  busy.value = false
  error.value = ''
}, null)

async function load() {
  request.abort()
  const current = new AbortController()
  request = current
  busy.value = true
  await workspace.run(
    (signal) =>
      readHotItems(
        admin.session?.token ?? '',
        props.kind,
        AbortSignal.any([signal, current.signal]),
      ),
    (result) => {
      if (!current.signal.aborted) {
        items.value = result
        error.value = ''
        updated.value = new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })
      }
    },
    (cause) => {
      if (!current.signal.aborted) error.value = reviewErrorMessage(cause)
    },
    () => {
      if (!current.signal.aborted) busy.value = false
    },
  )
}
onMounted(load)
watch(() => props.revision, load)
</script>

<template>
  <section class="hot-list experience-panel" :aria-label="title">
    <header>
      <h2>{{ title }}</h2>
      <small>近 7 天</small>
    </header>
    <p v-if="error" role="alert">
      {{ error }} <span v-if="updated">上次成功 {{ updated }}</span
      ><button @click="load">重试</button>
    </p>
    <p v-if="busy && !updated" role="status">正在读取热点…</p>
    <p v-else-if="updated && !items.length">最近七天暂无上榜内容</p>
    <table v-if="items.length">
      <thead>
        <tr>
          <th>排名</th>
          <th>{{ kind === 'wish' ? '心愿' : '悄悄话' }}内容</th>
          <th v-if="kind === 'wish'">支持数</th>
          <th>热度</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(item, i) in items" :key="item.id">
          <td>
            <b>{{ i + 1 }}</b>
          </td>
          <td>
            <strong>{{ item.title }}</strong
            ><span v-if="item.body && item.body !== item.title">{{ item.body }}</span>
          </td>
          <td v-if="kind === 'wish'">{{ item.supportCount?.toLocaleString() }}</td>
          <td>{{ item.heatScore.toLocaleString() }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
<style scoped>
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 16px;
}
small,
td span {
  color: var(--text-secondary);
  font-size: 12px;
}
h2 {
  font-size: 17px;
  margin: 0;
}
table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
th,
td {
  text-align: right;
  padding: 10px 6px;
  overflow-wrap: anywhere;
}
td {
  border-bottom: 1px solid var(--border-color);
}
th {
  background: var(--page-background);
  font-weight: 500;
  color: var(--text-secondary);
}
:is(th, td):first-child {
  width: 50px;
  text-align: center;
}
:is(th, td):nth-child(2) {
  text-align: left;
}
:is(th, td):nth-child(n + 3) {
  width: 80px;
}
td span {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
tbody tr:nth-child(-n + 3) b {
  display: inline-block;
  color: #b04c11;
  background: #ffe8d4;
  border-radius: 6px;
  min-width: 22px;
  padding: 3px;
}
@media (max-width: 560px) {
  .hot-list {
    padding: 14px;
  }
  table {
    font-size: 12px;
  }
  :is(th, td):first-child {
    width: 38px;
  }
  :is(th, td):nth-child(n + 3) {
    width: 56px;
  }
  th,
  td {
    padding: 10px 3px;
  }
}
</style>
