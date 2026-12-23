<script setup lang="ts">
import { sections, type ShareConfig } from '@/types/share-config'
import wish from '@/assets/icons/fish.svg'
import story from '@/assets/icons/heart.svg'
import guide from '@/assets/icons/book.svg'
import whisper from '@/assets/icons/chat.svg'
import ShareIcon from './ShareIcon.vue'
const icons = { wish, story, guide, whisper }
defineProps<{ config: ShareConfig; hero: string; full: boolean }>()
</script>
<template>
  <div class="sample shell">
    <div class="wxnav">
      <b>鲤愿池</b><span class="wxcap"><span>•••</span>◉</span>
    </div>
    <div
      class="mhero"
      :style="{
        backgroundImage: 'linear-gradient(90deg,#fff8e9be,transparent 96%),url(' + hero + ')',
      }"
    >
      <h3>鲤愿池</h3>
      <strong>{{ config.slogan }}</strong>
    </div>
    <p class="intro">{{ config.intro }}</p>
    <div class="catalog">
      <div v-for="s in config.sections.filter((v) => v.enabled)" :key="s.key" class="slot">
        <div class="mark" :class="s.key">
          <img :src="icons[s.key]" alt="" width="19" height="19" />
        </div>
        <div>
          <b>{{ sections[s.key] }}</b
          ><small>{{ s.description }}</small>
        </div>
        <ShareIcon v-if="full" name="chevron" :size="14" />
      </div>
    </div>
    <div v-if="full" class="mpair">
      <div class="mbutton">{{ config.home_label }}</div>
      <div class="mshare">
        <img width="16" height="16" src="@/assets/icons/send.svg" alt="" />分享
      </div>
    </div>
    <div v-else class="intro">点击微信的「前往小程序」继续浏览。</div>
  </div>
</template>
