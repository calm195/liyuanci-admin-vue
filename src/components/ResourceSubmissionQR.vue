<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import FloatingNotice from './FloatingNotice.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { ApiError } from '@/services/admin'
import {
  createSubmissionQRClient,
  submissionImageError,
  type SubmissionQR,
} from '@/services/resource-submission-qr'
import { useAdminStore } from '@/stores/admin'
import { resourceRoles } from '@/types/resources'

const open = ref(false)
const current = shallowRef<SubmissionQR | null>(null)
const selection = shallowRef<File | null>(null)
const pending = shallowRef<{ version: number; file: File; key: string } | null>(null)
const reading = ref(false)
const writing = ref(false)
const stale = ref(false)
const error = ref('')
const success = ref('')
const imageError = ref(false)
const inputRevision = ref(0)
const workspace = useAdminWorkspace(reset, resourceRoles)
const client = createSubmissionQRClient(useAdminStore().session?.token ?? '', workspace.allowed)
function reset() {
  open.value = false
  current.value = null
  selection.value = null
  pending.value = null
  reading.value = false
  writing.value = false
  stale.value = false
  imageError.value = false
  error.value = ''
  success.value = ''
}
async function load() {
  if (reading.value || writing.value || pending.value) return
  reading.value = true
  stale.value = true
  error.value = ''
  await workspace.run(
    (signal) => client.read(signal),
    (result) => {
      current.value = result
      selection.value = null
      imageError.value = false
      inputRevision.value++
      stale.value = false
    },
    (cause) => {
      error.value = reviewErrorMessage(cause)
    },
    () => {
      reading.value = false
    },
  )
}
async function show() {
  open.value = true
  success.value = ''
  if (!pending.value) await load()
}
function close() {
  workspace.cancel()
  open.value = false
  reading.value = false
  if (!pending.value) selection.value = null
}
function choose(event: Event) {
  if (!(event.target instanceof HTMLInputElement) || pending.value) return
  const file = event.target.files?.[0]
  selection.value = null
  error.value = file ? submissionImageError(file) : ''
  success.value = ''
  if (file && !error.value) selection.value = file
}
async function save() {
  if (reading.value || writing.value || stale.value || !current.value || !selection.value) return
  const command = pending.value ?? {
    version: current.value.version,
    file: selection.value,
    key: globalThis.crypto.randomUUID(),
  }
  pending.value = command
  writing.value = true
  error.value = ''
  success.value = ''
  await workspace.run(
    (signal) => client.save(command.version, command.file, command.key, signal),
    (result) => {
      current.value = result
      pending.value = null
      selection.value = null
      inputRevision.value++
      imageError.value = false
      success.value =
        result.version === command.version + 1
          ? '资料投稿二维码已更新'
          : '原上传已确认，当前显示后续更换的最新二维码。'
    },
    (cause) => {
      if (
        !(cause instanceof ApiError) ||
        cause.status >= 500 ||
        [408, 429].includes(cause.status)
      ) {
        error.value = '上传结果尚未确认，请使用原图片重试。'
        return
      }
      pending.value = null
      stale.value = cause.status === 409
      error.value = stale.value
        ? '二维码版本已变化，请重新读取，核对后再上传。'
        : [400, 413, 415, 422].includes(cause.status)
          ? '图片未通过校验，请重新选择 PNG 或 JPEG 图片，最大 2 MiB、400 万像素。'
          : reviewErrorMessage(cause)
    },
    () => {
      writing.value = false
    },
  )
}
</script>
<template>
  <button type="button" @click="show">投稿二维码</button>
  <WorkspaceDrawer
    :open="open"
    title="资料投稿二维码"
    presentation="dialog"
    :busy="writing"
    :dirty="!!selection && !pending"
    @close="close"
  >
    <p v-if="reading" role="status">正在读取二维码…</p>
    <template v-if="current">
      <img
        v-if="current.imageUrl"
        :key="inputRevision"
        :src="current.imageUrl"
        class="submission-qr-image"
        alt="当前资料投稿二维码"
        @error="imageError = true"
      />
      <p v-else>尚未设置资料投稿二维码。</p>
      <p v-if="imageError" role="alert">当前图片加载失败，请重新读取。</p>
    </template>
    <label
      >选择二维码图片<input
        :key="inputRevision"
        type="file"
        accept="image/png,image/jpeg"
        :disabled="!current || reading || writing || stale || !!pending"
        @change="choose"
    /></label>
    <p class="experience-muted">支持 PNG、JPEG，最大 2 MiB、400 万像素。</p>
    <FloatingNotice v-if="success" :message="success" tone="success" />
    <p v-if="error" role="alert">{{ error }}</p>
    <template #footer>
      <button v-if="(stale || imageError) && !reading" type="button" @click="load">重新读取</button>
      <button
        class="business-primary"
        type="button"
        :disabled="!selection || reading || writing || stale"
        @click="save"
      >
        {{
          writing
            ? '正在上传…'
            : pending
              ? '用原图片重试'
              : current?.imageUrl
                ? '更换二维码'
                : '上传二维码'
        }}
      </button>
    </template>
  </WorkspaceDrawer>
</template>
<style scoped>
.submission-qr-image {
  display: block;
  width: auto;
  max-width: min(100%, 280px);
  max-height: 280px;
  object-fit: contain;
  margin-bottom: 16px;
}
</style>
