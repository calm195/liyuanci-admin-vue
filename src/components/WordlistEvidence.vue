<script setup lang="ts">
import WordlistMatches from '@/components/WordlistMatches.vue'
import type { WordlistEvidence } from '@/types/wordlists'

defineProps<{
  positionsOnly?: boolean
  evidence: WordlistEvidence
  body: string
  title?: string | undefined
  rewardText?: string | undefined
}>()
</script>

<template>
  <section v-if="evidence.topic_version?.topics.length" aria-label="本版本的话题">
    <h3>本版本的话题</h3>
    <ol class="review-topics">
      <li v-for="topic in evidence.topic_version.topics" :key="topic">{{ topic }}</li>
    </ol>
  </section>
  <p v-if="evidence.wechat_manual_review">微信文本检测要求人工复核。</p>
  <details>
    <summary>词库命中详情（{{ evidence.matches.length }} 条）</summary>
    <dl>
      <dt>匹配策略</dt>
      <dd>{{ evidence.engine_version }}</dd>
      <template v-if="evidence.builtin_version">
        <dt>内置词库版本</dt>
        <dd>{{ evidence.builtin_version }}</dd>
      </template>
      <dt>自定义词库版本</dt>
      <dd>危机 {{ evidence.crisis_version }}</dd>
      <dd>涉校 {{ evidence.school_version }}</dd>
      <dd>普通违规 {{ evidence.ordinary_version }}</dd>
    </dl>
    <p v-if="evidence.truncated">命中数量超过保存上限，此处展示已保存的记录。</p>
    <WordlistMatches
      :positions-only="positionsOnly"
      :matches="evidence.matches"
      :body="body"
      :title="title"
      :reward-text="rewardText"
      :topics="evidence.topic_version?.topics"
    />
  </details>
</template>
<style scoped>
.review-topics {
  padding-inline-start: 1.75em;
  overflow-wrap: anywhere;
}
</style>
