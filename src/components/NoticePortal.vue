<script setup lang="ts">
import { useNoticesStore } from '@/stores/notices'
const notices = useNoticesStore()
</script>
<template>
  <Teleport :to="notices.dialogHeader ?? notices.workspaceRegion ?? 'body'"><slot /></Teleport>
</template>
