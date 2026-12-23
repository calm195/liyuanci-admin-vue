import { onBeforeUnmount, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import type { Role } from '@/types/admin'
import { ApiError } from '@/services/admin'

export function reviewErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return '资源不存在或已不可访问，请稍后再试'
    if (error.serverErrorCode === 'GUIDE_RANK_CHANGED') return '排行已变化，正在重新读取第一页'
    if (error.status === 409) return '资源版本或状态已变化，更新后请重新核对'
    if (error.status === 429) return '操作过于频繁，请稍后重试'
    if (error.status === 503) return '服务暂不可用，请稍后重试'
  }
  return '操作未完成，请重试；写入结果不明确时请先核对操作结果'
}
/** 将工作区请求绑定到进入页面时的会话，退出、换页或取消后拒绝旧响应。 */
export function useAdminWorkspace(
  clear: () => void,
  role: Role | readonly Role[] | (() => boolean) | null = 'review_operator',
) {
  const admin = useAdminStore()
  const owner = admin.session
  const hasRole = () =>
    role === null
      ? admin.authenticated
      : typeof role === 'string'
        ? admin.can(role)
        : typeof role === 'function'
          ? role()
          : role.some((value) => admin.can(value))
  let active = true
  const allowed = () => active && admin.session === owner && hasRole()
  let controller = new AbortController()
  function cancel() {
    controller.abort()
    controller = new AbortController()
  }
  function invalidate() {
    cancel()
    clear()
  }
  async function run<T>(
    task: (signal: AbortSignal) => Promise<T>,
    success: (value: T) => void | Promise<void>,
    failure: (error: unknown) => void | Promise<void>,
    settled: () => void,
  ) {
    if (!allowed()) {
      invalidate()
      return
    }
    const current = controller
    const valid = () => active && controller === current && !current.signal.aborted && allowed()
    try {
      const result = await task(current.signal)
      if (valid()) await success(result)
    } catch (error) {
      if (!valid()) return
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        active = false
        invalidate()
        if (error.status === 401) admin.clear('会话已失效，请重新登录')
        else void admin.rejectAccess()
      } else await failure(error)
    } finally {
      if (valid()) settled()
    }
  }
  watch(
    () => [admin.session, hasRole()],
    () => {
      if (!allowed()) invalidate()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    active = false
    invalidate()
  })
  return { allowed, cancel, run }
}
