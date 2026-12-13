import type { AdminAccount, CommunityPermission, Role } from './admin'
export interface AccountInput {
  login_name: string
  roles: Role[]
  reason: string
}
export interface RolesInput {
  roles: Role[]
  reason: string
  expected_version: number
}
export interface CommunityPermissionsInput {
  permissions: CommunityPermission[]
  reason: string
  expected_version: number
}
export interface AccountPage {
  items: AdminAccount[]
  next_cursor: string | null
  page?: number
  page_size?: number
  total?: number
}
export interface AccountsClient {
  list(cursor: string | null, signal: AbortSignal, page?: number): Promise<AccountPage>
  create(input: AccountInput, key: string, signal: AbortSignal): Promise<AdminAccount>
  replaceRoles(
    id: string,
    input: RolesInput,
    key: string,
    signal: AbortSignal,
  ): Promise<AdminAccount>
  replaceCommunityPermissions(
    id: string,
    input: CommunityPermissionsInput,
    key: string,
    signal: AbortSignal,
  ): Promise<AdminAccount>
}
