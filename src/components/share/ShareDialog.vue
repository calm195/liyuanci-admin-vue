<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
import ShareIcon from './ShareIcon.vue'
defineProps<{ title: string }>()
defineEmits<{ close: [] }>()
const modal = ref<HTMLDialogElement>()
onMounted(() => modal.value?.showModal())
onBeforeUnmount(() => modal.value?.close())
</script>
<template>
  <dialog ref="modal" aria-labelledby="share-heading" @cancel.prevent="$emit('close')">
    <div class="modalhead">
      <h2 id="share-heading">{{ title }}</h2>
      <button class="round" aria-label="关闭" @click="$emit('close')">
        <ShareIcon name="close" :size="18" />
      </button>
    </div>
    <div class="modalbody"><slot /></div>
    <div class="modalfoot"><slot name="footer" /></div>
  </dialog>
</template>
