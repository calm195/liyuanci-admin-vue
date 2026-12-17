<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { destination } from '@/router/navigation'
import { useAdminStore } from '@/stores/admin'
const route = useRoute()
const admin = useAdminStore()
type Tab = [path: string, title: string]
const tabs = computed<Tab[]>(() => {
  switch (destination(route)) {
    case '/wordlists':
      return [
        ['/wordlists', '自定义词库'],
        ['/wordlists/builtin', '内置词库'],
        ['/wordlists/history', '发布记录'],
      ]
    case '/crisis': {
      if (['/whispers/evidence', '/evidence-deletion'].includes(route.path)) return []
      const list: Tab[] = [
        ['/crisis', '常规'],
        ['/whispers/crises', '悄悄话'],
      ]
      if (admin.can('super_admin')) list.push(['/crisis/cleanup', '证据清理'])
      return list
    }
    case '/operations/home-hero':
      return [
        ['/operations/home-hero', '固定首图'],
        ['/operations/home-banners', '普通轮播'],
      ]
    case '/learning/courses':
      return [
        ['/learning/courses', '课程列表'],
        ['/moderation?source=learning-comments', '授课体验评论复核'],
      ]
    case '/safety/reports':
      return [
        ['/safety/reports', '常规'],
        ['/whispers/reports', '悄悄话'],
        ['/safety/reports?source=course-comments', '课程评论'],
        ['/safety/reports?source=learning-comments', '授课体验评论'],
      ]
    default:
      return []
  }
})
const selected = computed(
  () =>
    route.path +
    (route.path === '/safety/reports' && route.query['source'] === 'course-comments'
      ? '?source=course-comments'
      : route.query['source'] === 'learning-comments' &&
          ['/moderation', '/safety/reports'].includes(route.path)
        ? '?source=learning-comments'
        : ''),
)
</script>
<template>
  <nav v-if="tabs.length" class="workspace-tabs" aria-label="业务视图">
    <RouterLink
      v-for="[path, label] in tabs"
      :key="path"
      v-slot="{ href, navigate }"
      :to="path"
      custom
    >
      <a :href="href" :aria-current="selected === path ? 'page' : undefined" @click="navigate">{{
        label
      }}</a>
    </RouterLink>
  </nav>
</template>
