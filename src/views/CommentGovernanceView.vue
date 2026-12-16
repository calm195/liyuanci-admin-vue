<script setup lang="ts">
import { useRoute } from 'vue-router'
import ModerationView from './ModerationView.vue'
import ReportsView from './ReportsView.vue'
import LearningCommentQueue from '@/components/LearningCommentQueue.vue'
import type { QueueKind } from '@/services/learning-comments'
defineProps<{ kind: QueueKind }>()
const route = useRoute()
</script>
<template>
  <LearningCommentQueue
    v-if="route.query['source'] === 'learning-comments'"
    :key="kind"
    :kind="kind"
  />
  <ModerationView v-else-if="kind === 'comments'" />
  <ReportsView v-else />
</template>
