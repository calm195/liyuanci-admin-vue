<script setup lang="ts">
import { useNoticesStore } from '@/stores/notices'
const notices = useNoticesStore()
</script>
<template>
  <Teleport :to="notices.workspaceRegion ?? 'body'"><slot /></Teleport>
</template>
