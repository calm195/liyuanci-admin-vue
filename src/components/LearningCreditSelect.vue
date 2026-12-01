<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  emptyLabel: string
  caption?: string
  original?: number | null
}>()
const credits = defineModel<string>({ required: true })
const custom = ref(false)
const quickOptions = Array.from({ length: 15 }, (_, index) => String(index + 1))
const options = computed(() => {
  const existing = [String(props.original ?? ''), credits.value]
  return [
    ...quickOptions,
    ...new Set(
      existing.filter((value) => /^[1-9]\d*$/u.test(value) && !quickOptions.includes(value)),
    ),
  ]
})

function select(event: Event) {
  if (!(event.target instanceof HTMLSelectElement)) return
  custom.value = event.target.value === 'other'
  if (!custom.value) credits.value = event.target.value
}
</script>

<template>
  <div class="learning-credit-select">
    <label>
      <span v-if="caption">{{ caption }}</span>
      <select :aria-label="caption || '学分'" :value="custom ? 'other' : credits" @change="select">
        <option value="">{{ emptyLabel }}</option>
        <option v-for="value in options" :key="value" :value="value">{{ value }}学分</option>
        <option value="other">其他学分</option>
      </select>
    </label>
    <input
      v-if="custom"
      v-model.trim="credits"
      aria-label="其他学分"
      inputmode="numeric"
      placeholder="输入正整数"
    />
  </div>
</template>
