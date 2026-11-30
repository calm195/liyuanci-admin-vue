<script setup lang="ts">
import LearningCatalog from '@/components/LearningCatalog.vue'
import LearningEntries from '@/components/LearningEntries.vue'
import type { LearningSection } from '@/types/learning'
defineProps<{ section: LearningSection }>()
</script>
<template>
  <LearningEntries
    v-if="section === 'topics' || section === 'shortcuts'"
    :key="section"
    :section="section"
  />
  <LearningCatalog v-else :key="section" :section="section" />
</template>
