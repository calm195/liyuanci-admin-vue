<script setup lang="ts">
import type { LearningConflictChoices, LearningFieldConflict } from '@/utils/learning-merge'

defineProps<{ conflicts: LearningFieldConflict[] }>()
const choices = defineModel<LearningConflictChoices>({ required: true })
</script>

<template>
  <div v-if="conflicts.length" class="learning-conflicts">
    <p>以下字段已被双方修改。请选择每项要保留的值。</p>
    <fieldset v-for="field in conflicts" :key="field.key">
      <legend>{{ field.label }}</legend>
      <label>
        <input v-model="choices[field.key]" type="radio" :name="field.key" value="remote" />
        <span>服务器值：{{ field.remote || '空' }}</span>
      </label>
      <label>
        <input v-model="choices[field.key]" type="radio" :name="field.key" value="local" />
        <span>本地值：{{ field.local || '空' }}</span>
      </label>
    </fieldset>
  </div>
  <p v-else>服务器与本地的改动可以合并，请应用后核对表单。</p>
</template>

<style scoped>
.learning-conflicts label {
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
.learning-conflicts span {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
