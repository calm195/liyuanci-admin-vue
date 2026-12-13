<script setup lang="ts">
import { computed } from 'vue'
import pond from '@/assets/illustrations/home-pond.jpg'
import { defaultHeroCrop } from '@/services/event-operations'
import type { HeroCrop } from '@/services/event-operations'
import BannerAssetImage from './BannerAssetImage.vue'

const props = defineProps<{
  title?: string
  image?: string
  privateImage?: string
  fixed?: boolean
  customCopy?: { kicker: string; title: string; subtitle: string }
  crop?: HeroCrop
}>()
defineEmits<{ availability: [ready: boolean, path: string] }>()
const cropStyle = computed(() => {
  const { x, y, scale } = props.crop ?? defaultHeroCrop
  const position = `${x}% ${y}%`
  return {
    '--banner-position': position,
    '--banner-zoom': scale,
  }
})
</script>

<template>
  <figure class="banner-preview" :class="{ fixed }" :style="cropStyle">
    <BannerAssetImage
      v-if="privateImage"
      :key="privateImage"
      :path="privateImage"
      @availability="(ready, path) => $emit('availability', ready, path)"
    />
    <img v-else-if="fixed || image" :src="image || pond" alt="" referrerpolicy="no-referrer" />
    <figcaption v-if="fixed">
      <span>{{ customCopy?.kicker ?? '鲤愿池 · 把善意交给彼此' }}</span>
      <strong>{{ customCopy?.title ?? '小小心愿，\n也值得被看见。' }}</strong>
      <span>{{ customCopy?.subtitle ?? '许愿有人应，悄悄话有人听。' }}</span>
    </figcaption>
    <figcaption v-else-if="title">
      <strong>{{ title }}</strong>
    </figcaption>
  </figure>
</template>

<style scoped>
.banner-preview {
  position: relative;
  width: min(100%, 390px);
  aspect-ratio: 670 / 340;
  isolation: isolate;
  margin: 0;
  border-radius: 4.48% / 8.82%;
  overflow: hidden;
  background: #c5d9ec;
  color: #091d3d;
  container-type: inline-size;
}
.banner-preview :deep(img) {
  position: absolute;
  z-index: -2;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: var(--banner-position);
  transform-origin: var(--banner-position);
  transform: scale(var(--banner-zoom));
  user-select: none;
  pointer-events: none;
}
.banner-preview figcaption {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  padding: 3.58cqw 3.58cqw 7.16cqw;
  background: linear-gradient(transparent, #172035cc);
  color: white;
  min-width: 0;
}
.banner-preview strong {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  word-break: break-word;
  font-size: 4.78cqw;
  font-weight: 650;
  line-height: 1.35;
  white-space: pre-wrap;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
}
.banner-preview.fixed :deep(img) {
  opacity: 0.72;
}
.banner-preview.fixed {
  background: #ffecdb;
}
.banner-preview.fixed figcaption {
  position: relative;
  padding: 5.97cqw 4.78cqw;
  background: transparent;
  color: #091d3d;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.banner-preview.fixed strong {
  font-size: 6.87cqw;
  line-height: 1.35;
  font-weight: 700;
  margin: 0;
}
.banner-preview.fixed span {
  display: -webkit-box;
  overflow: hidden;
  font-size: 2.99cqw;
  line-height: 1.5;
  margin-bottom: 1.79cqw;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
}
.banner-preview.fixed span:last-child {
  font-size: 3.58cqw;
  margin: 2.69cqw 0 0;
}
</style>
