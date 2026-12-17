<script setup lang="ts">
const size = defineModel<number>({ default: 10 })
defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ change: [] }>()
function change(event: Event) {
  const select = event.target
  if (!(select instanceof HTMLSelectElement)) return
  const next = Number(select.value)
  // 父级可能先询问是否放弃草稿，始终显示已经生效的页长。
  select.value = String(size.value)
  size.value = next
  emit('change')
}
</script>
<template>
  <label class="page-size-select"
    >每页数量
    <select :value="size" :disabled="disabled" @change="change">
      <option :value="10">10</option>
      <option :value="20">20</option>
      <option :value="50">50</option>
    </select>
  </label>
</template>
<style scoped>
.page-size-select {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
}
select {
  font: inherit;
  padding: 0.4rem;
}
</style>
