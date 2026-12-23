<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { createShareClient } from '@/services/share-config'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import type { ShareRelease } from '@/types/share-config'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
const props = defineProps<{
  revision: number
  canRollback: boolean
  locked: boolean
  dirty: boolean
  allowed: () => boolean
}>()
const emit = defineEmits<{ review: [row: ShareRelease, rollback: boolean]; outdated: [] }>()
const rows = ref<ShareRelease[]>([])
const next = ref<string | null>(null),
  loaded = ref(false)
const { token, allowed, read, busy, notice, feedback, error, awaiting } = useCommunityWorkspace(
  () => {
    rows.value = []
    next.value = null
  },
  props.allowed,
)
const client = createShareClient(token, allowed)
function load() {
  const cursor = next.value
  return read(
    (s) => client.history(cursor, s),
    (page) => {
      // 获取记录期间可能刚发生发布，旧工作区不能再作为线上版参与比对。
      if (page.items.some((row) => row.revision > props.revision)) emit('outdated')
      rows.value = cursor ? [...rows.value, ...page.items] : page.items
      next.value = page.next
      loaded.value = true
    },
    loaded.value,
  )
}
function review(row: ShareRelease, rollback: boolean) {
  return read(
    (s) => client.release(row.revision, s),
    (result) => emit('review', result, rollback),
    true,
  )
}
const format = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
onMounted(load)
</script>
<template>
  <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" notice-only />
  <div v-if="!loaded" class="panel empty-box">
    <h2>{{ busy ? '正在读取发布记录…' : '暂时无法读取发布记录' }}</h2>
    <button v-if="!busy" class="btn" @click="load">重试</button>
  </div>
  <div v-else-if="!rows.length" class="panel empty-box">
    <h2>还没有发布记录</h2>
    首次发布前使用包内默认配置。
  </div>
  <section v-else class="panel form-grid history-panel">
    <h2>发布记录</h2>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>版本</th>
            <th>发布时间</th>
            <th>操作人</th>
            <th>原因</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in rows" :key="row.revision">
            <td>
              第 {{ row.revision }} 版
              <span v-if="row.revision === revision" class="badge ok">线上</span>
            </td>
            <td :title="row.publishedAt">
              {{ format.format(new Date(row.publishedAt)).replace('/', '-') }}
            </td>
            <td>{{ row.operator }}</td>
            <td>{{ row.reason }}</td>
            <td>
              <div class="actions">
                <button
                  class="link"
                  :data-check="i"
                  :disabled="busy || locked"
                  @click="review(row, false)"
                >
                  {{ row.revision === revision ? '查看详情' : '对比线上' }}
                </button>
                <button
                  v-if="row.revision < revision && canRollback"
                  class="link"
                  :data-restore="i"
                  :disabled="busy || locked || dirty || !row.restorable || !row.assetValid"
                  @click="review(row, true)"
                >
                  回滚到此版
                </button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="next" class="link" :disabled="busy" @click="load">加载更多</button>
    <p class="note">
      {{
        dirty
          ? '请先保存或撤销编辑，再选择回滚。'
          : '回滚会产生一个新版本，历史记录保留。未发布的草稿须重新核对。'
      }}
    </p>
  </section>
</template>
