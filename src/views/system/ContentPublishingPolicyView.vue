<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, reactive, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import FloatingNotice from '@/components/FloatingNotice.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import {
  readContentPublishingPolicy,
  saveContentPublishingPolicy,
} from '@/services/content-publishing-policy'
import type {
  ContentPublishingPolicy,
  ContentPublishingRequirements,
  SaveContentPublishingPolicy,
} from '@/services/content-publishing-policy'
import { useAdminStore } from '@/stores/admin'
import type { NoticeTone } from '@/stores/notices'

const fields = [
  { key: 'whisper_requires_verification', label: '发布悄悄话' },
  { key: 'wish_requires_verification', label: '发布心愿' },
  { key: 'comment_requires_verification', label: '发布评论' },
  { key: 'guide_requires_verification', label: '提交校园攻略' },
] as const

const admin = useAdminStore()
const snapshot = shallowRef<ContentPublishingPolicy | null>(null)
const draft = ref<ContentPublishingRequirements | null>(null)
const attempt = shallowRef<{ input: SaveContentPublishingPolicy; key: string } | null>(null)
const busy = ref(false)
const needsRefresh = ref(false)
const readFailed = ref(false)
const notice = reactive<{ message: string; tone: NoticeTone; revision: number }>({
  message: '',
  tone: 'info',
  revision: 0,
})
const {
  feedback,
  run: runRead,
  reset: resetReadFeedback,
} = useOperationFeedback(() => readFailed.value)
const workspace = useAdminWorkspace(() => {
  snapshot.value = null
  draft.value = null
  attempt.value = null
  busy.value = false
  needsRefresh.value = false
  readFailed.value = false
  notice.message = ''
}, 'super_admin')

const dirty = computed(() => {
  const source = snapshot.value
  const changes = draft.value
  return !!source && !!changes && fields.some(({ key }) => changes[key] !== source[key])
})
const editable = computed(() => !busy.value && !needsRefresh.value && !attempt.value)
const availableFields = computed(() =>
  fields.filter(({ key }) => snapshot.value?.[key] !== undefined),
)

function notify(message: string, tone: NoticeTone) {
  notice.message = message
  notice.tone = tone
  notice.revision++
}

function applySnapshot(value: ContentPublishingPolicy) {
  snapshot.value = value
  // 核对线上配置时仍保留结果未知请求的原始选项和幂等键。
  if (!attempt.value) {
    draft.value = {
      whisper_requires_verification: value.whisper_requires_verification,
      wish_requires_verification: value.wish_requires_verification,
      comment_requires_verification: value.comment_requires_verification,
      ...(value.guide_requires_verification === undefined
        ? {}
        : { guide_requires_verification: value.guide_requires_verification }),
    }
  }
  needsRefresh.value = false
}

async function load() {
  if (busy.value) return
  busy.value = true
  readFailed.value = false
  await workspace.run(
    (signal) => readContentPublishingPolicy(admin.session?.token ?? '', signal),
    applySnapshot,
    (failure) => {
      readFailed.value = true
      notify(reviewErrorMessage(failure), 'error')
    },
    () => {
      busy.value = false
    },
  )
}

async function refresh() {
  if (busy.value) return
  if (dirty.value && editable.value && !(await confirmDiscardChanges())) return
  notice.message = ''
  await runRead(load)
}

function toggle(key: keyof ContentPublishingRequirements) {
  if (editable.value && draft.value) draft.value[key] = !draft.value[key]
}

async function save() {
  if (busy.value || needsRefresh.value) return
  const current = snapshot.value
  if (!attempt.value) {
    if (!current || !draft.value || !dirty.value) return
    attempt.value = {
      key: globalThis.crypto.randomUUID(),
      input: { ...draft.value, expected_version: current.version },
    }
  }
  const request = attempt.value
  busy.value = true
  resetReadFeedback()
  notify('正在保存发布认证限制…', 'pending')
  await workspace.run(
    (signal) =>
      saveContentPublishingPolicy(admin.session?.token ?? '', request.input, request.key, signal),
    (value) => {
      attempt.value = null
      applySnapshot(value)
      notify('已确认当前生效的发布认证限制', 'success')
    },
    (failure) => {
      if (failure instanceof ApiError && failure.status === 409) {
        attempt.value = null
        needsRefresh.value = true
        notify('设置版本或请求状态已变化，请核对当前生效设置后重新选择。', 'warning')
      } else if (failure instanceof ApiError && [400, 404, 422].includes(failure.status)) {
        attempt.value = null
        notify(reviewErrorMessage(failure), 'error')
      } else {
        notify(describeUnconfirmedOperation(failure, '保存发布认证限制'), 'uncertain')
      }
    },
    () => {
      busy.value = false
    },
  )
}

onBeforeRouteLeave(() => {
  if (attempt.value) return false
  return needsRefresh.value || !dirty.value || confirmDiscardChanges()
})
onMounted(() => {
  void load()
})
useAutomaticRefresh(
  () => load(),
  () => workspace.allowed() && !busy.value && !dirty.value && !attempt.value,
)
</script>

<template>
  <main class="experience-page" aria-label="发布认证限制">
    <WorkspaceHeading
      title="发布认证限制"
      description="关闭某项限制后，已登录且可发言的用户提交该类内容时无需学生认证。"
    >
    </WorkspaceHeading>
    <FloatingNotice
      v-if="notice.message || feedback.message"
      v-bind="notice.message ? notice : feedback"
    />
    <button
      v-if="readFailed || needsRefresh || attempt"
      type="button"
      :disabled="busy"
      @click="refresh"
    >
      {{ attempt ? '核对当前设置' : '重试读取设置' }}
    </button>
    <form v-if="snapshot && draft" class="experience-panel policy-form" @submit.prevent="save">
      <div v-for="field in availableFields" :key="field.key" class="policy-option">
        <div>
          <strong>{{ field.label }}</strong>
          <p v-if="field.key === 'comment_requires_verification'">
            心愿评论、悄悄话暖评、攻略评论及其回复。
          </p>
          <p v-if="field.key === 'guide_requires_verification'">适用于首次送审及重新送审。</p>
          <p>当前生效：{{ snapshot[field.key] ? '需要学生认证' : '无需学生认证' }}</p>
        </div>
        <button
          class="inline-switch"
          type="button"
          role="switch"
          :aria-checked="draft[field.key]"
          :aria-label="`${field.label}需要学生认证`"
          :disabled="!editable"
          @click="toggle(field.key)"
        >
          <span aria-hidden="true"></span>
        </button>
      </div>
      <p v-if="attempt && !busy" class="experience-muted">请先核实本次保存，再继续编辑。</p>
      <div class="policy-actions">
        <button v-if="attempt" class="business-primary" type="submit" :disabled="busy">
          {{ busy ? '正在保存' : '核实本次保存' }}
        </button>
        <button v-else class="business-primary" type="submit" :disabled="!editable || !dirty">
          保存设置
        </button>
      </div>
    </form>
    <p v-else-if="busy" class="experience-muted">正在读取当前生效设置…</p>
  </main>
</template>

<style scoped>
.policy-form {
  width: min(100%, 640px);
}
.policy-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px 0;
  border-bottom: 1px solid var(--control-border);
}
.policy-option:first-child {
  padding-top: 0;
}
.policy-option p {
  margin: 4px 0 0;
  color: var(--text-secondary);
  font-size: 13px;
}
.policy-option button {
  flex: 0 0 auto;
}
.policy-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
</style>
