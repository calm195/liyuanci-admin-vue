<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import CommentReviewNickname from './CommentReviewNickname.vue'
import { whisperStatusLabels } from '@/utils/dictionary-labels'
import { computed } from 'vue'

import FloatingNotice from '@/components/FloatingNotice.vue'
import ContentImages from '@/components/ContentImages.vue'
import WordlistEvidence from '@/components/WordlistEvidence.vue'
import type { ReviewDetail } from '@/types/whispers'
import { whisperKindLabels } from '@/composables/useWhisperReviews'
const props = defineProps<{
  detail: ReviewDetail | null
  selectedId: string
  loading: boolean
  error: string
  locked: boolean
  canDecide: boolean
  canEscalate: boolean
}>()
const visibleImages = computed(
  () => props.detail?.images?.filter((image) => image.scan_state === 'approved') ?? [],
)
defineEmits<{
  retry: []
  close: []
  process: [task: 'decision' | 'crisis']
  imagesReady: [value: boolean]
}>()
</script>
<template>
  <section aria-label="悄悄话案件详情" :aria-busy="loading">
    <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
    <p v-if="loading" role="status">正在读取案件…</p>
    <AutomaticRead
      v-if="error && selectedId && !loading"
      :disabled="locked"
      @read="$emit('retry')"
    />
    <template v-if="detail">
      <p>{{ whisperKindLabels[detail.source.kind] }} · {{ whisperStatusLabels(detail.status) }}</p>
      <p>
        案件版本 {{ detail.version }} · 正文版本
        {{ detail.source.content_version }}
      </p>
      <p v-if="detail.source.kind === 'whisper_capsule'" class="banner">
        私密胶囊：仅因当前安全命中案件授权读取，请勿复制或传播正文。审核通过仍需满足解锁时间与安全条件。
      </p>
      <p v-if="detail.source.kind === 'whisper_nickname'">以下为当前命中版本的候选昵称。</p>
      <p v-if="detail.school_related" class="banner">
        本版本命中涉校审核规则。<span v-if="!detail.wordlist_evidence"
          >此案件未提供词库命中明细。</span
        >
      </p>
      <p v-if="detail.privacy_recheck" class="banner">
        本案件需要隐私复核，内容通过不能替代隐私屏障检查。
      </p>
      <h3 v-if="detail.title">{{ detail.title }}</h3>
      <p
        v-if="detail.profile_nickname && detail.source.kind !== 'whisper_comment'"
        class="profile-nickname"
      >
        待审核署名 {{ detail.profile_nickname }}
      </p>
      <CommentReviewNickname
        v-if="detail.source.kind === 'whisper_comment'"
        :review="detail.commentReview"
        @retry="$emit('retry')"
      />
      <blockquote
        class="workflow-body"
        :class="{ 'profile-nickname': detail.source.kind === 'whisper_nickname' }"
      >
        {{ detail.body }}
      </blockquote>
      <template v-if="detail.images?.length">
        <h3>帖子配图</h3>
        <ContentImages
          v-if="visibleImages.length && !locked"
          :images="visibleImages"
          thumbnail="thumbnail"
          @ready="$emit('imagesReady', $event)"
        />
        <p v-if="visibleImages.length !== detail.images.length" class="banner">
          有图片未通过媒体检测，暂不能通过内容审核。
        </p>
      </template>
      <WordlistEvidence
        v-if="detail.wordlist_evidence"
        :positions-only="detail.source.kind === 'whisper_comment'"
        :evidence="detail.wordlist_evidence"
        :body="detail.body"
        :title="detail.title"
      />
      <p v-if="!canDecide && !canEscalate">当前案件只读，没有可执行的处理动作。</p>
    </template>
    <p v-else-if="!loading && !selectedId">选择案件，按需读取当前命中版本正文。</p>
  </section>
</template>

<style scoped>
.profile-nickname {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
