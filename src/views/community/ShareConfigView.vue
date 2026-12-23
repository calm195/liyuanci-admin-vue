<script setup lang="ts">
import { computed } from 'vue'
import { useAdminStore } from '@/stores/admin'
import ShareEditor from '@/components/share/ShareEditor.vue'
const admin = useAdminStore()
// 权限降级后销毁整个编辑上下文，禁止保留旧草稿及素材预览。
const access = computed(() =>
  [
    admin.can('super_admin'),
    admin.canOperateCommunity('share_configuration'),
    admin.canOperateCommunity('share_history'),
    admin.canOperateCommunity('banner_configuration'),
  ].join('/'),
)
</script>
<template><ShareEditor :key="access" /></template>
