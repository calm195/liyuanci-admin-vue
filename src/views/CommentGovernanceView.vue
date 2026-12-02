<script setup lang="ts">
import { useRoute, RouterLink } from 'vue-router'
import ModerationView from './ModerationView.vue'
import ReportsView from './ReportsView.vue'
import LearningCommentQueue from '@/components/LearningCommentQueue.vue'
import type { QueueKind } from '@/services/learning-comments'
defineProps<{ kind: QueueKind }>()
const route = useRoute()
</script>
<template>
  <nav class="source-switch" aria-label="治理内容来源">
    <RouterLink
      :to="{ path: route.path }"
      :aria-current="route.query['source'] !== 'learning-comments' ? 'page' : undefined"
      >常规内容</RouterLink
    >
    <RouterLink
      :to="{ path: route.path, query: { source: 'learning-comments' } }"
      :aria-current="route.query['source'] === 'learning-comments' ? 'page' : undefined"
      >授课体验评论</RouterLink
    >
  </nav>
  <LearningCommentQueue
    v-if="route.query['source'] === 'learning-comments'"
    :key="kind"
    :kind="kind"
  />
  <ModerationView v-else-if="kind === 'comments'" />
  <ReportsView v-else />
</template>
<style scoped>
.source-switch {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 15px;
}
.source-switch a {
  padding: 6px 12px;
  border: 1px solid transparent;
  border-radius: 7px;
  color: var(--text-secondary);
  text-decoration: none;
}
.source-switch a[aria-current='page'] {
  border-color: var(--border-color);
  color: var(--accent-color);
  background: var(--surface-muted);
  font-weight: 600;
}
</style>
