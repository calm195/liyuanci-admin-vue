import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  ApiError,
  adminRequest,
  loginAdmin,
  restoreAdmin,
  revokeAdmin,
  changeAdminPassword,
} from '@/services/admin'
import type {
  AdminSession,
  Role,
  CommunityPermission,
  AdminLoginInput,
  AdminPasswordInput,
} from '@/types/admin'
import type { RandomProfileCommand } from '@/types/random-profiles'
import { forgetMediaUpload } from '@/services/media-upload'

/** 访问令牌仅保存在内存中，启动时通过服务端 Cookie 恢复有效会话。 */
export const useAdminStore = defineStore('admin-session', () => {
  const session = ref<AdminSession | null>(null)
  const notice = ref('')
  const loginNoticeRevision = ref(0)
  const forbidden = ref(0)
  const authenticated = computed(() => session.value?.account.active === true)
  const pendingRandomProfile = shallowRef<{ key: string; command: RandomProfileCommand } | null>(
    null,
  )
  watch(
    [session, forbidden, () => can('super_admin')],
    () => {
      pendingRandomProfile.value = null
    },
    { flush: 'sync' },
  )
  watch(
    pendingRandomProfile,
    (_, previous) => {
      if (previous && 'file' in previous.command)
        forgetMediaUpload(previous.command.file, previous.key)
    },
    { flush: 'sync' },
  )
  const initialized = ref(false)
  const restoring = ref(false)
  const restoreError = ref('')
  let justRestored = false
  let checkedSession: AdminSession | null = null
  let refreshPending: Promise<void> | null = null
  const refreshError = ref('')
  let restorePending: Promise<void> | null = null
  function restore() {
    if (session.value) {
      restoreError.value = ''
      initialized.value = true
      return Promise.resolve()
    }
    if (initialized.value) return Promise.resolve()
    if (restorePending) return restorePending
    const current = generation
    restoring.value = true
    restoreError.value = ''
    restorePending = (async () => {
      try {
        const result = await restoreAdmin()
        if (generation !== current) return
        session.value = { ...result }
        checkedSession = session.value
        justRestored = true
        initialized.value = true
      } catch (cause) {
        if (generation !== current) return
        if (cause instanceof ApiError && cause.status === 401) initialized.value = true
        else restoreError.value = '暂时无法恢复登录，请检查网络后重试'
      } finally {
        restoring.value = false
        restorePending = null
      }
    })()
    return restorePending
  }
  let generation = 0
  function clear(message = '') {
    generation++
    initialized.value = true
    restoreError.value = ''
    justRestored = false
    checkedSession = null
    refreshPending = null
    refreshError.value = ''
    loginNoticeRevision.value = 0
    session.value = null
    notice.value = message
  }
  async function login(input: AdminLoginInput, signal?: AbortSignal) {
    const current = ++generation
    const result = await loginAdmin(input, signal)
    signal?.throwIfAborted()
    if (current !== generation) throw new Error('登录操作已失效，请重新登录')
    session.value = { ...result }
    initialized.value = true
    restoreError.value = ''
    checkedSession = session.value
    justRestored = false
    refreshError.value = ''
    notice.value = ''
    loginNoticeRevision.value = current
  }
  function dismissLoginNotice(revision: number) {
    if (loginNoticeRevision.value === revision) loginNoticeRevision.value = 0
  }
  /** 重新读取本人岗位，共用正在进行的查询并保留同一会话的工作区。 */
  function refreshPermissions(onNavigation = false) {
    const owner = session.value
    if (!owner || owner !== checkedSession) return Promise.resolve()
    if (refreshPending) return refreshPending
    if (onNavigation && justRestored) {
      justRestored = false
      return Promise.resolve()
    }
    justRestored = false
    const current = generation
    const valid = () => current === generation && owner === session.value
    const pending = Promise.resolve()
      .then(() => restoreAdmin())
      .then((result) => {
        if (!valid()) return
        if (result.token !== owner.token || result.account.id !== owner.account.id) {
          clear('登录账号已变化，请重新登录')
          return
        }
        if (!result.account.active) {
          clear('当前账号已停用，请重新登录')
          return
        }
        owner.account = result.account
        refreshError.value = ''
      })
      .catch((cause: unknown) => {
        if (!valid()) return
        if (cause instanceof ApiError && cause.status === 401) {
          clear('会话已失效，请重新登录')
        } else refreshError.value = '暂时无法更新岗位权限，请重试'
      })
      .finally(() => {
        if (refreshPending === pending) refreshPending = null
      })
    refreshPending = pending
    return pending
  }
  function rejectAccess() {
    forbidden.value++
    return refreshPermissions()
  }
  let passwordBusy = false
  async function changePassword(input: AdminPasswordInput, key: string, signal?: AbortSignal) {
    if (passwordBusy) throw new Error('改密正在提交，请勿重复操作')
    const owner = session.value
    const currentGeneration = generation
    if (!owner) throw new ApiError(401)
    const current = () => session.value === owner && generation === currentGeneration
    passwordBusy = true
    try {
      await changeAdminPassword(owner.token, input, key, signal)
      signal?.throwIfAborted()
      if (!current()) throw new Error('会话已变更，请重新操作')
      clear('口令已修改，请重新登录')
    } catch (cause) {
      if (current() && cause instanceof ApiError && cause.status === 401) clear(cause.message)
      // 本人旧口令错误不属于角色越权，不触发全局拒绝页。
      throw cause
    } finally {
      passwordBusy = false
    }
  }
  function can(role: Role) {
    return (
      authenticated.value &&
      (session.value?.account.roles.includes('super_admin') === true ||
        session.value?.account.roles.includes(role) === true)
    )
  }
  function canOperateCommunity(permission: CommunityPermission) {
    return (
      authenticated.value &&
      (can('super_admin') ||
        session.value?.account.community_permissions?.includes(permission) === true)
    )
  }
  function canProcessEventSubmissions() {
    const account = session.value?.account
    return (
      account?.active === true &&
      (account.roles.length > 0 ||
        account.community_permissions?.some(
          (permission) =>
            permission === 'guide_recommendations' ||
            permission === 'banner_configuration' ||
            permission === 'activity_configuration',
        ) === true)
    )
  }
  async function request(path: `/admin/${string}`, init?: RequestInit) {
    const current = session.value
    const currentGeneration = generation
    if (!current) {
      clear('请先登录后台')
      throw new ApiError(401)
    }
    try {
      const result = await adminRequest(path, current.token, init)
      if (session.value !== current || generation !== currentGeneration)
        throw new Error('会话已变更，请重新操作')
      return result
    } catch (error) {
      if (
        session.value === current &&
        generation === currentGeneration &&
        error instanceof ApiError &&
        error.status === 401
      )
        clear(error.message)
      if (
        session.value === current &&
        generation === currentGeneration &&
        error instanceof ApiError &&
        error.status === 403
      )
        void rejectAccess()
      throw error
    }
  }
  async function logout() {
    const token = session.value?.token
    clear()
    const current = generation
    if (token) {
      try {
        await revokeAdmin(token)
        if (current === generation) notice.value = '已退出登录'
      } catch {
        // 旧退出请求的结果不得覆盖后续登录的提示。
        if (current === generation)
          notice.value = '本地会话已清除；服务端撤销未确认，请联系管理员核验。'
      }
    }
  }
  return {
    session,
    notice,
    loginNoticeRevision,
    dismissLoginNotice,
    forbidden,
    pendingRandomProfile,
    authenticated,
    initialized,
    restoring,
    restoreError,
    restore,
    refreshPermissions,
    refreshError,
    rejectAccess,
    can,
    canOperateCommunity,
    canProcessEventSubmissions,
    login,
    changePassword,
    clear,
    request,
    logout,
  }
})
