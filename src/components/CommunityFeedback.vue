<script setup lang="ts">
import { computed } from 'vue'
import FloatingNotice from './FloatingNotice.vue'
import type { NoticeTone } from '@/stores/notices'

const props = defineProps<{
  notice: { message: string; tone: NoticeTone; revision: number; verifyLabel?: string }
  feedback: { message: string; tone: NoticeTone; revision: number }
  error: string
  awaiting: boolean
  busy: boolean
  inlineOnly?: boolean
  noticeOnly?: boolean
}>()
defineEmits<{ retry: [] }>()
const banner = computed(() => (props.notice.message ? props.notice : props.feedback))
</script>

<template>
  <FloatingNotice
    v-if="!inlineOnly"
    :retain="false"
    :message="banner.message"
    :tone="banner.tone"
    :revision="banner.revision"
  />
  <p v-if="!noticeOnly && error" class="experience-inline-error" role="alert">{{ error }}</p>
  <p v-if="!noticeOnly && awaiting && !busy" class="experience-inline-error" role="status">
    {{ notice.message }}
    <button type="button" @click="$emit('retry')">
      {{ notice.verifyLabel || '核实上次操作' }}
    </button>
  </p>
</template>
