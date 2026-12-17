<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import ModerationView from './ModerationView.vue'
import ReportsView from './ReportsView.vue'
import LearningCommentQueue from '@/components/LearningCommentQueue.vue'
import type { QueueKind } from '@/services/learning-comments'
defineProps<{ kind: QueueKind }>()
const route = useRoute()
const combined = computed(
  () =>
    route.path === '/learning/comment-reviews' ||
    (route.path === '/safety/reports' && route.query['source'] === 'course-comments'),
)
</script>
<template>
  <LearningCommentQueue
    v-if="combined || route.query['source'] === 'learning-comments'"
    :key="kind + (combined ? '-all' : '-legacy')"
    :initial-source="combined ? 'all' : 'offering'"
    :kind="kind"
  />
  <ModerationView v-else-if="kind === 'comments'" />
  <ReportsView v-else />
</template>
