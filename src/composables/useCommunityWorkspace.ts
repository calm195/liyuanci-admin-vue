import { computed, reactive, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { useAdminStore } from '@/stores/admin'
import type { NoticeTone } from '@/stores/notices'
import { reviewErrorMessage, useAdminWorkspace } from './useAdminWorkspace'
import { useOperationFeedback } from './useOperationFeedback'

/** 将查询和结果未知的原写请求留在当前工作区，避免换号或撤权后回填页面。 */
export function useCommunityWorkspace(clear: () => void, permitted: () => boolean) {
  const admin = useAdminStore()
  const busy = ref(false)
  const error = ref('')
  const stale = ref(false)
  const attempt = shallowRef<(() => Promise<void>) | null>(null)
  const awaiting = computed(() => attempt.value !== null)
  const notice = reactive<{
    message: string
    tone: NoticeTone
    revision: number
    verifyLabel: string
  }>({
    message: '',
    tone: 'info',
    revision: 0,
    verifyLabel: '',
  })
  const workspace = useAdminWorkspace(() => {
    clear()
    attempt.value = null
    error.value = ''
    notice.message = ''
    busy.value = false
    stale.value = false
  }, permitted)
  const {
    feedback,
    run: runRead,
    reset: resetRead,
  } = useOperationFeedback(
    () => !!error.value,
    () => error.value,
  )
  onBeforeRouteLeave(() => !awaiting.value)

  function notify(text: string, tone: NoticeTone) {
    notice.message = text
    notice.tone = tone
    notice.revision++
  }

  function begin() {
    busy.value = true
    error.value = ''
  }

  async function read<T>(
    task: (signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void,
    interactive: boolean | 'failure-only' = false,
    onFailure?: (cause: unknown) => void,
  ) {
    if (busy.value || awaiting.value) return
    if (interactive) notice.message = ''
    const load = async () => {
      begin()
      await workspace.run(
        task,
        (value) => {
          apply(value)
          stale.value = false
        },
        (cause) => {
          error.value = reviewErrorMessage(cause)
          onFailure?.(cause)
        },
        () => {
          busy.value = false
        },
      )
    }
    if (interactive) await runRead(load)
    else await load()
  }

  async function write<T>(
    task: (key: string, signal: AbortSignal) => Promise<T>,
    apply: (value: T) => void | Promise<void>,
    success: string | ((value: T, verified: boolean) => string),
    messages?: {
      pending?: string
      invalid?: string
      missing?: string
      action?: string
      verifyLabel?: string
      refreshFailure?: string
      requireReceipt?: boolean
      recovery?: {
        key: string
        restored: boolean
        complete: () => Promise<void>
      }
    },
  ) {
    if (busy.value || awaiting.value || stale.value) return
    const recovery = messages?.recovery
    const key = recovery?.key ?? globalThis.crypto.randomUUID()
    const action = messages?.action ?? '保存本次修改'
    notice.verifyLabel = messages?.verifyLabel ?? '核实上次操作'
    let needsConfirmation = recovery?.restored === true
    async function finish() {
      try {
        if (recovery) await recovery.complete()
      } catch {
        needsConfirmation = true
        if (workspace.allowed())
          notify('已收到回复，但本机未能更新审核记录。请再次核实本次决定。', 'uncertain')
        return false
      }
      if (!workspace.allowed()) return false
      attempt.value = null
      return true
    }
    attempt.value = async () => {
      begin()
      resetRead()
      notify(messages?.pending ?? '正在保存，请稍候…', 'pending')
      await workspace.run(
        (signal) => task(key, signal),
        async (value) => {
          if (!(await finish())) return
          busy.value = false
          const message = typeof success === 'string' ? success : success(value, needsConfirmation)
          try {
            await apply(value)
          } catch (cause) {
            if (workspace.allowed()) error.value = reviewErrorMessage(cause)
          }
          if (!workspace.allowed()) return
          if (error.value) {
            const warning =
              messages?.refreshFailure ?? '操作已完成，列表暂时未更新。请稍后重新读取。'
            error.value = warning
            notify(warning, 'warning')
          } else notify(message, 'success')
        },
        async (cause) => {
          const authoritative =
            cause instanceof ApiError &&
            (recovery
              ? cause.hasServerEnvelope &&
                ((cause.status === 409 && cause.serverErrorCode === 'VERSION_CONFLICT') ||
                  (cause.status === 404 && cause.serverErrorCode === 'NOT_FOUND') ||
                  (!needsConfirmation &&
                    !!cause.serverErrorCode &&
                    ((cause.status === 409 &&
                      (cause.serverErrorCode === 'ASSET_NOT_READY' ||
                        cause.serverErrorCode.startsWith('GUIDE_IMAGE_'))) ||
                      [400, 422].includes(cause.status))))
              : !messages?.requireReceipt ||
                (cause.hasServerEnvelope &&
                  (!needsConfirmation || cause.status === 404) &&
                  cause.serverErrorCode !== 'IDEMPOTENCY_CONFLICT'))
          if (
            !recovery &&
            !needsConfirmation &&
            cause instanceof ApiError &&
            cause.serverErrorCode === 'BANNER_IMAGE_UNAVAILABLE'
          ) {
            attempt.value = null
            notify('暂时无法验证图片，请稍后重试或改选其他素材。', 'warning')
          } else if (
            !recovery &&
            !needsConfirmation &&
            cause instanceof ApiError &&
            cause.serverErrorCode === 'BANNER_IMAGE_INVALID'
          ) {
            attempt.value = null
            notify('所选图片已不可用，请改选其他素材。', 'error')
          } else if (authoritative && cause.status === 409) {
            if (!(await finish())) return
            stale.value = true
            notify(
              cause.serverErrorCode === 'ASSET_NOT_READY' ||
                cause.serverErrorCode?.startsWith('GUIDE_IMAGE_')
                ? '配图尚未就绪，请重新读取材料。'
                : '版本或状态已变化，请重新核对最新记录。',
              'warning',
            )
          } else if (authoritative && [400, 404, 422].includes(cause.status)) {
            if (!(await finish())) return
            stale.value = cause.status === 404
            notify(
              cause.status === 404
                ? (messages?.missing ?? '目标已不可用，请刷新。')
                : (messages?.invalid ?? '未能保存，请核对当前输入。'),
              'error',
            )
          } else if (
            !recovery &&
            cause instanceof ApiError &&
            cause.hasServerEnvelope &&
            cause.status === 429 &&
            !needsConfirmation
          ) {
            attempt.value = null
            notify('操作过于频繁，请稍后再试。', 'warning')
          } else {
            needsConfirmation = true
            notify(describeUnconfirmedOperation(cause, action), 'uncertain')
          }
        },
        () => {
          busy.value = false
        },
      )
    }
    if (recovery?.restored) {
      resetRead()
      notify('上次提交的审核决定尚未核实。请先按原决定核实，再处理新的任务。', 'uncertain')
      return
    }
    await attempt.value()
  }

  let checkingPermissions = false
  async function retry() {
    if (checkingPermissions || busy.value || !attempt.value) return
    checkingPermissions = true
    try {
      await admin.refreshPermissions()
      if (!workspace.allowed() || busy.value) return
      if (admin.refreshError) notify(admin.refreshError, 'uncertain')
      else await attempt.value?.()
    } finally {
      checkingPermissions = false
    }
  }

  return {
    token: admin.session?.token ?? '',
    allowed: workspace.allowed,
    busy,
    error,
    stale,
    awaiting,
    notice,
    feedback,
    read,
    write,
    retry,
  }
}
