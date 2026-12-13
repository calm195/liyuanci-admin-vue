<script setup lang="ts">
import { ref, useId } from 'vue'

withDefaults(
  defineProps<{
    file: File | null
    buttonLabel?: string
    hint?: string
    accept?: string
    name?: string
    disabled?: boolean
  }>(),
  { buttonLabel: '选择文件', hint: '', accept: '', name: '' },
)
const emit = defineEmits<{ select: [file: File] }>()
const input = ref<HTMLInputElement | null>(null)
const id = useId()

function choose() {
  if (input.value && !input.value.matches(':disabled')) input.value.click()
}
function selectFile() {
  const control = input.value
  if (!control || control.matches(':disabled')) return
  const selected = control.files?.[0]
  // 业务状态保留文件，清空原生控件让同名文件也能再次触发选择。
  control.value = ''
  if (selected) emit('select', selected)
}
</script>

<template>
  <div class="file-selector">
    <div class="file-selector-controls">
      <button
        type="button"
        :disabled="disabled"
        :aria-describedby="hint ? `${id}-hint ${id}-filename` : `${id}-filename`"
        @click="choose"
      >
        {{ buttonLabel }}
      </button>
      <span :id="`${id}-filename`" class="file-selector-name" role="status">{{ file?.name }}</span>
    </div>
    <small v-if="hint" :id="`${id}-hint`">{{ hint }}</small>
    <input
      ref="input"
      type="file"
      hidden
      :name="name || undefined"
      :aria-label="buttonLabel"
      :accept="accept || undefined"
      :disabled="disabled"
      @change="selectFile"
    />
  </div>
</template>

<style scoped>
.file-selector {
  display: grid;
  width: 100%;
  min-width: 0;
  gap: 6px;
}
.file-selector-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}
.file-selector-name {
  min-width: 0;
  flex: 1 1 10rem;
  color: var(--text-primary);
  overflow-wrap: anywhere;
}
.file-selector-name:empty {
  flex: 0 0 0;
}
.file-selector small {
  color: var(--text-secondary);
}
</style>
