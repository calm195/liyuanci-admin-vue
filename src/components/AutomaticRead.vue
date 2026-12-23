<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'

// 仅在读取失败的分支挂载。沿用父级的取消、权限和过期版本保护，不自动重放命令。
const props = defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ read: [] }>()
useAutomaticRefresh(
  () => emit('read'),
  () => !props.disabled,
)
</script>
<template><span role="status">等待自动更新</span></template>
