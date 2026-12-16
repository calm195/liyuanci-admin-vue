<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { ElBreadcrumb, ElBreadcrumbItem } from 'element-plus'

import { pageInfo } from '@/router/navigation'
const route = useRoute()

const page = computed(() => pageInfo(route))
</script>
<template>
  <ElBreadcrumb separator="/" aria-label="面包屑导航">
    <ElBreadcrumbItem v-if="route.path !== '/'"
      ><RouterLink to="/">首页</RouterLink></ElBreadcrumbItem
    >
    <ElBreadcrumbItem v-if="page.group">{{ page.group }}</ElBreadcrumbItem>
    <ElBreadcrumbItem v-if="page.parent">{{ page.parent }}</ElBreadcrumbItem>
    <ElBreadcrumbItem
      ><span aria-current="page">{{ page.title }}</span></ElBreadcrumbItem
    >
  </ElBreadcrumb>
</template>
