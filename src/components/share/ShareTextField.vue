<script setup lang="ts">
const value = defineModel<string>({ required: true })
defineProps<{
  id: string
  label: string
  max: number
  disabled: boolean
  error?: string | undefined
  compact?: boolean
}>()
</script>
<template>
  <label class="field">
    <span v-if="!compact" class="horizontal"
      >{{ label }}<small class="counter">{{ [...value.trim()].length }} / {{ max }}</small></span
    >
    <textarea
      v-if="id === 'intro'"
      :id="id"
      v-model="value"
      rows="2"
      :aria-label="label"
      :aria-invalid="!!error"
      :aria-describedby="'err-' + id"
      :disabled="disabled"
    />
    <input
      v-else
      :id="id"
      v-model="value"
      :aria-label="label"
      :aria-invalid="!!error"
      :aria-describedby="'err-' + id"
      :disabled="disabled"
    />
    <span :id="'err-' + id" class="form-error">{{ error }}</span></label
  >
</template>
