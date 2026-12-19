import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import { forgetMediaUpload } from '@/services/media-upload'
import { resourceRoles } from '@/types/resources'
import { useAdminStore } from './admin'

/** 跨页面保留未核实的原图片和命令，仅在拥有资料权限的当前会话内有效。 */
export const useSubmissionQRUpload = defineStore('submission-qr-upload', () => {
  const admin = useAdminStore()
  const pending = shallowRef<{ version: number; file: File; key: string } | null>(null)
  function clear() {
    const command = pending.value
    if (command) forgetMediaUpload(command.file, command.key)
    pending.value = null
  }
  watch(
    [
      () => admin.session,
      () => admin.session?.token,
      () => admin.session?.account.id,
      () => admin.forbidden,
      () => resourceRoles.some((role) => admin.can(role)),
    ],
    clear,
    { flush: 'sync' },
  )
  return { pending, clear }
})
