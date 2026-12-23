<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import type { CommentReview } from '@/types/comment-review'
defineProps<{ review: CommentReview | undefined }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="!review || review.state === 'blocked'" class="banner" role="status">
    署名核对依据不完整，暂不能通过或驳回。
    <AutomaticRead @read="$emit('retry')" />
  </div>
  <section v-else-if="'nickname' in review" class="review-nickname" aria-label="待审署名">
    <span>待审署名</span>
    <strong>{{ review.nickname }}</strong>
    <span class="result">{{ review.state === 'masked' ? '已替换' : '无需替换' }}</span>
  </section>
</template>
<style scoped>
.review-nickname {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 10px 12px;
  margin-block: 12px;
  border: 1px solid var(--el-border-color);
  border-radius: 8px;
}
.review-nickname > span {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.review-nickname strong {
  max-width: 12em;
  font-size: 16px;
  color: var(--text-primary);
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.review-nickname .result {
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9);
}
@media (max-width: 600px) {
  .review-nickname {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .review-nickname strong {
    grid-row: 2;
    grid-column: 1/-1;
  }
}
</style>
