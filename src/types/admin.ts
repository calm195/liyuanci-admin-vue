/** 后台角色独立于学生会话，禁止接受学生身份。 */
export const roles = ['review_operator', 'crisis_operator', 'super_admin'] as const
export type Role = (typeof roles)[number]
export const communityPermissions = [
  'guide_recommendations',
  'banner_configuration',
  'share_configuration',
  'share_history',
  'activity_configuration',
  'task_box_configuration',
  'task_box_history',
] as const
export type CommunityPermission = (typeof communityPermissions)[number]
export const communityPermissionNames: Record<CommunityPermission, string> = {
  guide_recommendations: '攻略推荐',
  banner_configuration: '轮播配置',
  share_configuration: '分享配置',
  share_history: '分享历史查阅',
  activity_configuration: '活动配置',
  task_box_configuration: '任务盒配置',
  task_box_history: '任务盒历史查阅',
}
export interface AdminAccount {
  id: string
  login_name: string
  version: number
  roles: Role[]
  active: boolean
  community_permissions?: CommunityPermission[]
}
export interface AdminLoginInput {
  login_name: string
  password: string
}
export interface AdminPasswordInput {
  current_password: string
  new_password: string
}
export interface AdminSession {
  token: string
  account: AdminAccount
}
export function isRole(value: unknown): value is Role {
  return roles.some((role) => role === value)
}
export function isCommunityPermission(value: unknown): value is CommunityPermission {
  return communityPermissions.some((permission) => permission === value)
}
export function parseCommunityPermissions(value: unknown) {
  if (value === undefined) return {}
  if (!Array.isArray(value) || !value.every(isCommunityPermission))
    throw new Error('运营授权响应格式不符合契约')
  return { community_permissions: [...value] }
}
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
/** 仅提取后台会话所需的非敏感字段，拒绝学生会话及格式异常的响应。 */
export function parseAdminSession(value: unknown): AdminSession {
  if (
    !record(value) ||
    value['code'] !== 0 ||
    typeof value['message'] !== 'string' ||
    typeof value['request_id'] !== 'string' ||
    !record(value['data'])
  )
    throw new Error('后台响应格式不符合契约')
  const { token, account } = value['data']
  if (
    typeof token !== 'string' ||
    !token.trim() ||
    !record(account) ||
    typeof account['id'] !== 'string' ||
    !account['id'] ||
    typeof account['login_name'] !== 'string' ||
    !account['login_name'].trim() ||
    typeof account['version'] !== 'number' ||
    !Number.isInteger(account['version']) ||
    account['version'] < 1 ||
    typeof account['active'] !== 'boolean' ||
    !Array.isArray(account['roles']) ||
    !account['roles'].every(isRole)
  )
    throw new Error('后台会话格式不符合契约')
  if (!account['active']) throw new Error('后台账号不可用')
  return {
    token,
    account: {
      id: account['id'],
      login_name: account['login_name'],
      version: account['version'],
      active: account['active'],
      roles: [...account['roles']],
      ...parseCommunityPermissions(account['community_permissions']),
    },
  }
}

/** 仅保留登录协议字段，不接受角色选择作为授权参数，也不改写口令空白。 */
export function adminLoginInput(input: AdminLoginInput): AdminLoginInput {
  if (!input.login_name.trim() || !input.password.length) throw new Error('请填写后台账号和口令')
  return { login_name: input.login_name, password: input.password }
}
export function adminPasswordInput(input: AdminPasswordInput): AdminPasswordInput {
  if (!input.current_password.length || !input.new_password.length)
    throw new Error('请填写当前口令和新口令')
  return { current_password: input.current_password, new_password: input.new_password }
}
