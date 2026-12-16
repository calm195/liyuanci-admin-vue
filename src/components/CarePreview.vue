<script setup lang="ts">
import type { CareDraft } from '@/services/care-resources'
defineProps<{ data: CareDraft; personal: boolean }>()
</script>
<template>
  <section class="care-preview">
    <h3>{{ personal ? '本人关怀卡' : '公共援助目录' }}</h3>
    <small
      >{{ personal ? '仅发给接收者本人' : '游客和登录用户均可查看' }} · 核验日期
      {{ data.verified_on || '待填写' }}</small
    >
    <p v-if="personal" class="care-copy">{{ data.notice || '待填写关怀文案' }}</p>
    <article
      v-for="(channel, i) in data.channels.filter((c) => !personal || c.use !== 'public')"
      :key="i"
    >
      <strong>{{
        personal
          ? channel.use === 'appointment'
            ? '校心理中心预约'
            : '24 小时援助渠道'
          : channel.label || '待填写名称'
      }}</strong>
      <p>{{ channel.contact || '待填写联系方式' }}</p>
      <small>来源 · {{ channel.source_url || '待核验' }}</small>
    </article>
  </section>
</template>
<style scoped>
.care-preview {
  display: grid;
  gap: 12px;
  overflow-wrap: anywhere;
  background: color-mix(in srgb, var(--accent-color) 6%, var(--surface));
  padding: 16px;
  border-radius: 12px;
}
.care-preview article {
  background: var(--surface);
  padding: 14px;
  border-radius: 10px;
  line-height: 1.65;
}
.care-preview small {
  font-size: 12px;
  color: var(--text-secondary);
}
.care-preview :is(p, h3) {
  margin: 0;
  white-space: pre-line;
}
.care-copy {
  font-size: 14px;
}
</style>
