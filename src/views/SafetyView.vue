<script setup lang="ts">
import { useRoute } from 'vue-router'
const route = useRoute()
</script>
<template>
  <!-- 锚点前进、后退只移动焦点，不能重建案件编辑器并丢弃草稿。 -->
  <RouterView :key="route.fullPath.replace(/#.*$/u, '')" />
</template>
