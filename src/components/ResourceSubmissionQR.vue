<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { ref, shallowRef } from 'vue'
import { storeToRefs } from 'pinia'
import FileSelector from './FileSelector.vue'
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
import { useSubmissionQRUpload } from '@/stores/submission-qr'
import { resourceRoles } from '@/types/resources'

const open = ref(false)
const current = shallowRef<SubmissionQR | null>(null)
const selection = shallowRef<File | null>(null)
const upload = useSubmissionQRUpload()
const { pending } = storeToRefs(upload)
const unconfirmed = '上传结果尚未确认，请使用原图片重试。'
const reading = ref(false)
const writing = ref(false)
const stale = ref(false)
const error = ref('')
const success = ref('')
const imageError = ref(false)
const imageRevision = ref(0)
const workspace = useAdminWorkspace(reset, resourceRoles)
const client = createSubmissionQRClient(useAdminStore().session?.token ?? '', workspace.allowed)
function reset() {
  open.value = false
  current.value = null
  selection.value = null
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
      imageRevision.value++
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
  if (pending.value) {
    selection.value = pending.value.file
    error.value = unconfirmed
  } else await load()
}
function close() {
  workspace.cancel()
  open.value = false
  reading.value = false
  if (!pending.value) selection.value = null
}
function choose(file: File) {
  if (reading.value || writing.value || stale.value || pending.value || !current.value) return
  selection.value = null
  error.value = submissionImageError(file)
  success.value = ''
  if (!error.value) selection.value = file
}
async function save() {
  if (reading.value || writing.value || stale.value || !workspace.allowed()) return
  if (!pending.value) {
    if (!current.value || !selection.value) return
    pending.value = {
      version: current.value.version,
      file: selection.value,
      key: globalThis.crypto.randomUUID(),
    }
  }
  const command = pending.value
  writing.value = true
  error.value = ''
  success.value = ''
  await workspace.run(
    (signal) => client.save(command.version, command.file, command.key, signal),
    (result) => {
      current.value = result
      upload.clear()
      selection.value = null
      imageRevision.value++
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
        error.value = unconfirmed
        return
      }
      upload.clear()
      selection.value = null
      // 跨页核实没有加载旧图片。明确拒绝后先取当前版本，才能重新选图。
      stale.value = cause.status === 409 || !current.value
      error.value =
        cause.status === 409
          ? '二维码版本已变化，更新后请核对再上传。'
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
  <span v-if="pending && !open" role="status">二维码上传待核实</span>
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
        :key="imageRevision"
        :src="current.imageUrl"
        class="submission-qr-image"
        alt="当前资料投稿二维码"
        @error="imageError = true"
      />
      <p v-else>尚未设置资料投稿二维码。</p>
      <p v-if="imageError" role="alert">当前图片加载失败，请等待数据更新。</p>
    </template>
    <FileSelector
      :file="selection"
      name="resource-qr-file"
      button-label="选择二维码图片"
      hint="支持 PNG、JPEG，最大 2 MiB、400 万像素。"
      accept="image/png,image/jpeg"
      :disabled="!current || reading || writing || stale || !!pending"
      @select="choose"
    />
    <FloatingNotice v-if="success" :message="success" tone="success" />
    <p v-if="error" role="alert">{{ error }}</p>
    <template #footer>
      <AutomaticRead v-if="(stale || imageError) && !reading" @read="load" />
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
