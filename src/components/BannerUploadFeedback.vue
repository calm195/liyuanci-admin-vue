<script setup lang="ts">
import { computed } from 'vue'
import FloatingNotice from './FloatingNotice.vue'
import { useBannerUploads } from '@/stores/bannerUploads'
import type { BannerUploadSource } from '@/stores/bannerUploads'

const props = defineProps<{
  source: BannerUploadSource
  inlineOnly?: boolean
  noticeOnly?: boolean
}>()
defineEmits<{ verify: [] }>()
const uploads = useBannerUploads()
const attempt = computed(() => uploads.attempts.get(props.source))
const outcome = computed(() => uploads.outcomes.get(props.source))
</script>

<template>
  <FloatingNotice
    v-if="!inlineOnly"
    :message="attempt?.busy ? '正在审核图片…' : (outcome?.message ?? '')"
    :tone="attempt?.busy ? 'pending' : (outcome?.tone ?? 'info')"
    :retain="false"
  />
  <p v-if="!noticeOnly && attempt" class="experience-inline-error" role="status">
    {{ attempt.busy ? '图片正在审核。' : outcome?.message || '请核实上次上传是否已受理。' }}
    <button type="button" :disabled="attempt.busy" @click="$emit('verify')">核实上次上传</button>
  </p>
  <p
    v-else-if="!noticeOnly && outcome && outcome.tone !== 'success'"
    class="experience-inline-error"
    role="status"
  >
    {{ outcome.message }}
  </p>
</template>
