<script setup lang="ts">
import { computed, ref } from 'vue'
import ShareDialog from './ShareDialog.vue'
import { differences, summary, textIssue } from '@/utils/share-config'
import type { ShareWorkspace, ShareConfig } from '@/types/share-config'
const props = defineProps<{
  workspace: ShareWorkspace
  review: {
    mode: 'publish' | 'rollback' | 'rebase' | 'detail' | 'diff'
    target: ShareConfig
    revision: number
    invalid?: boolean
  }
  conflict: boolean
}>()
const emit = defineEmits<{ close: []; submit: [reason: string] }>()
const title = computed(
  () =>
    ({
      publish: '确认发布',
      rollback: '回滚到第 ' + props.review.revision + ' 版',
      rebase: '核对草稿与线上版',
      detail: '查看第 ' + props.review.revision + ' 版',
      diff: '对比线上版',
    })[props.review.mode],
)
const action = computed(
  () =>
    ({ publish: '确认发布', rollback: '确认回滚', rebase: '比对后重存草稿', detail: '', diff: '' })[
      props.review.mode
    ],
)
const reason = ref(''),
  problem = ref('')
const required = computed(() => ['publish', 'rollback'].includes(props.review.mode))
const changes = computed(() => differences(props.workspace.published, props.review.target))
const concurrent = computed(() =>
  props.review.mode === 'rebase' && props.conflict && props.workspace.draft
    ? differences(props.workspace.draft.config, props.review.target)
    : [],
)
function submit() {
  if (required.value) {
    problem.value = textIssue(reason.value, 100)
    if (problem.value) return
  }
  emit('submit', reason.value.trim())
}
</script>
<template>
  <ShareDialog :title="title" @close="emit('close')">
    <div class="review">
      <template v-if="review.mode === 'detail'"
        ><div v-for="(v, key) in summary(review.target)" :key="key" class="delta">
          <strong>{{ key }}</strong
          ><span>{{ v }}</span>
        </div></template
      >
      <template v-else>
        <p class="hint">逐项显示线上内容与目标内容，绿色为目标值。</p>
        <div v-for="row in changes" :key="row.label" class="delta">
          <strong>{{ row.label }}</strong>
          <div>
            <small>{{ row.first }}</small
            ><b>{{ row.second }}</b>
          </div>
        </div>
        <p v-if="!changes.length">与线上配置相同。</p>
        <template v-if="concurrent.length">
          <p class="note">草稿已更新，重存将覆盖以下草稿内容。请先确认其他人的改动。</p>
          <div v-for="row in concurrent" :key="row.label" class="delta">
            <strong>{{ row.label }}</strong>
            <div>
              <small>{{ row.first }}</small
              ><b>{{ row.second }}</b>
            </div>
          </div>
        </template>
      </template>
      <p v-if="review.invalid" class="form-error">此版素材已不可用，无法恢复。</p>
      <template v-if="required"
        ><p class="note">
          将发布为第 {{ workspace.revision + 1 }} 版。已经转发的图片不会更改。{{
            review.mode === 'rollback' ? '未发布草稿将保留，重新比对后才能发布。' : ''
          }}
        </p>
        <label class="field"
          >操作原因<input
            id="reason"
            v-model="reason"
            placeholder="填写本次变更原因"
            aria-describedby="problem"
            @input="problem = ''" /></label
      ></template>
      <p id="problem" class="form-error" role="alert">{{ problem }}</p>
    </div>
    <template #footer
      ><button class="btn" @click="emit('close')">{{ action ? '取消' : '关闭' }}</button
      ><button
        v-if="action"
        id="execute"
        class="btn primary"
        :disabled="review.invalid"
        @click="submit"
      >
        {{ action }}
      </button></template
    >
  </ShareDialog>
</template>
