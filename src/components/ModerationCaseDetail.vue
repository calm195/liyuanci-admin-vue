<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import CommentReviewNickname from './CommentReviewNickname.vue'
import ContentImages from '@/components/ContentImages.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import WordlistEvidence from '@/components/WordlistEvidence.vue'
import type { ModerationCase } from '@/types/moderation'
defineProps<{
  detail: ModerationCase | null
  selectedId: string
  loading: boolean
  retryable?: boolean
  error: string
  status: string
}>()
defineEmits<{ retry: []; revoked: []; ready: [boolean] }>()
</script>
<template>
  <section aria-label="案件详情" :aria-busy="loading">
    <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
    <p v-if="loading" role="status">正在读取案件…</p>
    <AutomaticRead v-if="retryable && selectedId && !detail && !loading" @read="$emit('retry')" />
    <template v-if="detail">
      <p>
        案件版本 {{ detail.version }} · 正文版本
        {{ detail.content_version }}
      </p>
      <p v-if="detail.school_related === true" class="banner">
        本版本命中涉校审核规则。<span v-if="!detail.wordlist_evidence"
          >此案件未提供词库命中明细。</span
        >
      </p>
      <p v-else-if="detail.school_related === undefined">
        此响应未提供涉校标记，不据此判断是否涉校。
      </p>
      <p v-if="detail.task_box_event_id" class="experience-muted">
        任务盒 · 永久有效。心愿在停收期间审过不自动发布，已收任务仍按原时间开盒。
      </p>
      <h3 v-if="detail.title">{{ detail.title }}</h3>
      <p v-if="detail.reward_text">报答方式 {{ detail.reward_text }}</p>
      <CommentReviewNickname
        v-if="detail.kind === 'wish_comment'"
        :review="detail.commentReview"
        @retry="$emit('retry')"
      />
      <blockquote class="workflow-body">{{ detail.body }}</blockquote>
      <section v-if="detail.images?.length" aria-label="待审图片">
        <h3>同版本图片</h3>
        <p>审核决定同时覆盖当前正文与以下图片。</p>
        <ContentImages
          require-decode
          :images="detail.images"
          @revoked="$emit('revoked')"
          @ready="$emit('ready', $event)"
        />
      </section>
      <WordlistEvidence
        v-if="detail.wordlist_evidence"
        :positions-only="detail.kind === 'wish_comment'"
        :evidence="detail.wordlist_evidence"
        :body="detail.body"
        :title="detail.title"
        :reward-text="detail.reward_text"
      />
      <p>{{ status }}</p>
      <p v-if="detail.status !== 'human_required'">当前状态只读，不能直接再次操作。</p>
    </template>
    <p v-else-if="!loading && !selectedId">选择案件，按需读取精确版本正文。</p>
  </section>
</template>

<style scoped>
img {
  display: block;
  max-width: 100%;
  max-height: 320px;
  object-fit: contain;
}
figure {
  margin: 12px 0;
}
</style>
