<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import NumberedPagination from '@/components/NumberedPagination.vue'
import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { useDictionariesStore } from '@/stores/dictionaries'
import FloatingNotice from '@/components/FloatingNotice.vue'
import PageSizeSelect from '@/components/PageSizeSelect.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import { onBeforeRouteLeave } from 'vue-router'
import { computed, onMounted, ref, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { ApiError } from '@/services/admin'
import { createAccountsClient } from '@/services/accounts'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { communityPermissions, communityPermissionNames, roles } from '@/types/admin'
import type { AdminAccount, CommunityPermission, Role } from '@/types/admin'

const pageSize = ref(10)
const admin = useAdminStore()
const owner = admin.session
const items = ref<AdminAccount[]>([])
const cursor = ref<string | null>(null)
const nextCursor = ref<string | null>(null)
const history = ref<(string | null)[]>([])
const editorOpen = ref(false)
const selected = ref<AdminAccount | null>(null)
const loginName = ref('')
const selectedRoles = ref<Role[]>([])
const permissionMode = ref(false)
const selectedPermissions = ref<CommunityPermission[]>([])
const reason = ref('')
const busy = ref(false)
const pageNumber = ref(1)
const total = ref<number | null>(null)
const error = ref('')
const notice = ref('')
const confirming = ref(false)
const uncertain = ref(false)
const formDirty = computed(
  () =>
    editorOpen.value &&
    (!!loginName.value ||
      !!reason.value ||
      (permissionMode.value
        ? JSON.stringify([...selectedPermissions.value].sort()) !==
          JSON.stringify([...(selected.value?.community_permissions ?? [])].sort())
        : JSON.stringify([...selectedRoles.value].sort()) !==
          JSON.stringify([...(selected.value?.roles ?? [])].sort()))),
)
let attempt: { fingerprint: string; key: string } | null = null
const dictionaries = useDictionariesStore()
function communityPermissionLabel(permission: CommunityPermission) {
  return communityPermissionNames[permission]
}
function resetForm() {
  editorOpen.value = false
  selected.value = null
  loginName.value = ''
  selectedRoles.value = []
  selectedPermissions.value = []
  permissionMode.value = false
  reason.value = ''
  confirming.value = false
  attempt = null
  uncertain.value = false
}
function clear() {
  items.value = []
  cursor.value = null
  nextCursor.value = null
  history.value = []
  resetForm()
  error.value = ''
  notice.value = ''
  busy.value = false
}
const workspace = useAdminWorkspace(clear, 'super_admin')
const client = createAccountsClient(
  owner?.token ?? '',
  workspace.allowed,
  globalThis.fetch,
  () => pageSize.value,
)
const valid = computed(
  () => (selected.value !== null || !!loginName.value.trim()) && !!reason.value.trim(),
)
const canOperate = () => workspace.allowed() && !busy.value
watch(
  [loginName, selectedRoles, selectedPermissions, reason],
  () => {
    confirming.value = false
  },
  { deep: true },
)
function create() {
  if (!canOperate() || uncertain.value) return
  workspace.cancel()
  resetForm()
  editorOpen.value = true
  error.value = ''
  notice.value = ''
}
function closeEditor() {
  if (busy.value || uncertain.value) return
  resetForm()
}
function edit(account: AdminAccount, permissions = false) {
  if (!canOperate() || uncertain.value) return
  workspace.cancel()
  resetForm()
  selected.value = { ...account, roles: [...account.roles] }
  selectedRoles.value = [...account.roles]
  selectedPermissions.value = [...(account.community_permissions ?? [])]
  permissionMode.value = permissions
  editorOpen.value = true
  error.value = ''
  notice.value = ''
}
async function load(
  target: string | null = null,
  previous: (string | null)[] = [],
  numbered = 1,
  automatic = false,
) {
  if (!canOperate() || uncertain.value) return
  workspace.cancel()
  busy.value = !automatic
  if (!automatic) {
    error.value = ''
    resetForm()
  }
  await workspace.run(
    (signal) =>
      numbered > 1 ? client.list(target, signal, numbered) : client.list(target, signal),
    (page) => {
      if (automatic && editorOpen.value) return
      error.value = ''
      items.value = page.items
      total.value = page.total ?? null
      pageNumber.value = page.page ?? previous.length + 1
      cursor.value = target
      nextCursor.value = page.next_cursor
      history.value = previous
    },
    (cause) => {
      error.value = reviewErrorMessage(cause)
    },
    () => {
      busy.value = false
    },
  )
}
function turn(target: number) {
  return load(null, [], target)
}
function resizePage(size: number) {
  pageSize.value = size
  return load()
}
async function nextPage() {
  if (nextCursor.value !== null) await load(nextCursor.value, [...history.value, cursor.value])
}
async function previousPage() {
  if (history.value.length) await load(history.value.at(-1) ?? null, history.value.slice(0, -1))
}
function confirm() {
  if (canOperate() && valid.value) confirming.value = true
}
async function submit() {
  if (!canOperate() || !valid.value || !confirming.value) return
  const target = selected.value
  const editPermissions = permissionMode.value
  const permissions = [...selectedPermissions.value]
  const input = { roles: [...selectedRoles.value], reason: reason.value.trim() }
  const fingerprint = JSON.stringify([
    target?.id ?? null,
    target?.version ?? null,
    loginName.value,
    input,
    editPermissions ? permissions : undefined,
  ])
  if (attempt?.fingerprint !== fingerprint)
    attempt = { fingerprint, key: globalThis.crypto.randomUUID() }
  const key = attempt.key
  busy.value = true
  error.value = ''
  let refresh = false
  await workspace.run(
    (signal) => {
      if (!target) return client.create({ ...input, login_name: loginName.value }, key, signal)
      if (editPermissions)
        return client.replaceCommunityPermissions(
          target.id,
          { permissions, reason: input.reason, expected_version: target.version },
          key,
          signal,
        )
      return client.replaceRoles(
        target.id,
        { ...input, expected_version: target.version },
        key,
        signal,
      )
    },
    (account) => {
      notice.value = target
        ? `账号 ${account.login_name} 的${editPermissions ? '运营授权' : '角色'}已更新`
        : `账号 ${account.login_name} 已创建；初始口令请通过管理员指定渠道获取`
      resetForm()
      if (account.id === owner?.account.id) {
        owner.account = account
        if (!admin.authenticated) admin.clear('后台账号不可用，请重新登录')
        else if (!admin.can('super_admin')) admin.forbidden++
      }
      refresh = true
    },
    (cause) => {
      uncertain.value = !(
        cause instanceof ApiError &&
        cause.status < 500 &&
        ![408, 429].includes(cause.status)
      )
      confirming.value = uncertain.value
      if (cause instanceof ApiError && (cause.status === 409 || cause.status === 404)) {
        error.value =
          '账号版本、状态或操作标识发生冲突；请核对刷新后的列表，重新选择目标并确认，不会自动重试'
        // 创建冲突时保留相同输入的操作标识，不能盲目换键再次创建。
        if (target) resetForm()
        refresh = true
      } else error.value = reviewErrorMessage(cause)
    },
    () => {
      busy.value = false
    },
  )
  if (refresh && workspace.allowed()) {
    const savedError = error.value
    const savedAttempt = attempt
    const savedName = loginName.value
    const savedRoles = [...selectedRoles.value]
    const savedReason = reason.value
    await load()
    if (workspace.allowed() && savedError) {
      error.value = savedError + (error.value ? `；列表刷新失败：${error.value}` : '')
      if (!target) {
        editorOpen.value = true
        loginName.value = savedName
        selectedRoles.value = savedRoles
        reason.value = savedReason
        attempt = savedAttempt
      }
    }
  }
}
onBeforeRouteLeave(
  async () =>
    !busy.value &&
    !uncertain.value &&
    (!formDirty.value || (await confirmDiscardChanges('离开将放弃尚未保存的账号修改。'))),
)
onMounted(() => {
  void load()
})
const { feedback: readFeedback } = useOperationFeedback(() => Boolean(error.value))
useAutomaticRefresh(
  () => load(cursor.value, history.value, cursor.value === null ? pageNumber.value : 1, true),
  () => workspace.allowed() && !busy.value && !editorOpen.value && !uncertain.value,
)
</script>

<template>
  <FloatingNotice
    v-if="readFeedback.message"
    :message="readFeedback.message"
    :tone="readFeedback.tone"
    :revision="readFeedback.revision"
  />
  <main class="experience-page" aria-label="后台账号管理">
    <WorkspaceHeading title="后台账号" description="创建后台账号，维护角色及社区运营授权。"
      ><button class="business-primary" :disabled="busy || editorOpen" @click="create">
        创建后台账号
      </button></WorkspaceHeading
    >
    <template v-if="workspace.allowed()">
      <FloatingNotice v-if="notice" :message="notice" tone="info">{{ notice }}</FloatingNotice>
      <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
      <section
        class="experience-panel experience-table-panel"
        aria-label="后台账号列表"
        :aria-busy="busy"
      >
        <div class="experience-toolbar">
          <span class="experience-muted">账号、角色与当前版本</span>
        </div>
        <p v-if="busy && !items.length" role="status">正在处理…</p>
        <p v-else-if="!items.length" class="experience-empty">暂无后台账号</p>
        <div v-if="items.length" class="business-table">
          <table>
            <caption>
              账号、角色与当前版本
            </caption>
            <thead>
              <tr>
                <th scope="col">账号</th>
                <th scope="col">状态</th>
                <th scope="col">角色</th>
                <th scope="col">社区运营授权</th>
                <th scope="col">版本</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="account in items" :key="account.id">
                <th scope="row">
                  {{ account.login_name
                  }}<span v-if="account.id === owner?.account.id">（本人）</span>
                </th>
                <td>{{ account.active ? '启用' : '停用' }}</td>
                <td>
                  {{
                    account.roles
                      .map((role) => dictionaries.label('admin_role', role))
                      .join('、') || '无角色'
                  }}
                </td>
                <td>
                  {{
                    account.roles.includes('super_admin')
                      ? '全部'
                      : account.community_permissions?.map(communityPermissionLabel).join('、') ||
                        '无授权'
                  }}
                </td>
                <td>{{ account.version }}</td>
                <td>
                  <button
                    :disabled="busy || editorOpen"
                    :aria-label="`修改 ${account.login_name} 的角色`"
                    @click="edit(account)"
                  >
                    修改角色
                  </button>
                  <button
                    v-if="
                      account.community_permissions !== undefined &&
                      !account.roles.includes('super_admin')
                    "
                    :disabled="busy || editorOpen"
                    :aria-label="`修改 ${account.login_name} 的运营授权`"
                    @click="edit(account, true)"
                  >
                    修改运营授权
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          v-if="total !== null"
          :page="pageNumber"
          :page-size="pageSize"
          :total="total"
          :disabled="busy || editorOpen"
          @turn="turn"
          @resize="resizePage"
        />
        <div v-else class="business-pagination" role="group" aria-label="分页操作">
          <PageSizeSelect v-model="pageSize" :disabled="busy || editorOpen" @change="load()" />
          <button :disabled="busy || editorOpen || !history.length" @click="previousPage">
            上一页
          </button>
          <button :disabled="busy || editorOpen || nextCursor === null" @click="nextPage">
            下一页
          </button>
        </div>
      </section>
      <WorkspaceDrawer
        :guard-route="false"
        presentation="dialog"
        :open="editorOpen"
        :dirty="formDirty"
        :title="permissionMode ? '修改运营授权' : selected ? '修改账号角色' : '创建后台账号'"
        :busy="busy || uncertain"
        @close="closeEditor"
      >
        <section aria-label="账号操作表单">
          <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
          <p v-if="uncertain" class="experience-inline-error">
            提交结果尚未确认，表单已锁定；请原样重试取得回执。
          </p>
          <p v-if="selected">
            目标：{{ selected.login_name }} · 版本 {{ selected.version }}；账号名不能在此修改。
          </p>
          <p v-else>初始口令通过既有渠道另行提供。</p>
          <form id="account-editor" class="experience-editor" @submit.prevent="confirm">
            <fieldset :disabled="busy || confirming">
              <legend>
                {{ permissionMode ? '社区运营授权' : selected ? '完整替换角色' : '新账号资料' }}
              </legend>
              <template v-if="!selected"
                ><label for="account-login">后台账号名</label
                ><input id="account-login" v-model="loginName" autocomplete="off" required
              /></template>
              <template v-if="permissionMode">
                <label
                  v-for="permission in communityPermissions"
                  :key="permission"
                  class="experience-toggle"
                >
                  <input v-model="selectedPermissions" type="checkbox" :value="permission" />
                  {{ communityPermissionLabel(permission) }}
                </label>
              </template>
              <template v-else>
                <label v-for="role in roles" :key="role" class="experience-toggle"
                  ><input v-model="selectedRoles" type="checkbox" :value="role" />{{
                    dictionaries.label('admin_role', role)
                  }}</label
                >
              </template>
              <label for="account-reason">{{ selected ? '修改理由' : '创建理由' }}</label>
              <textarea id="account-reason" v-model="reason" required />
            </fieldset>
          </form>
          <section v-if="confirming" aria-label="确认账号操作">
            <h3>确认{{ permissionMode ? '更新运营授权' : selected ? '替换角色' : '创建账号' }}</h3>
            <p>账号：{{ selected?.login_name ?? loginName }}</p>
            <p v-if="permissionMode">
              当前授予：{{
                selectedPermissions.map(communityPermissionLabel).join('、') || '无授权'
              }}
            </p>
            <p v-else>
              新角色：{{
                selectedRoles.map((role) => dictionaries.label('admin_role', role)).join('、') ||
                '无角色'
              }}
            </p>
            <p>理由：{{ reason }}</p>
            <p v-if="!permissionMode && selected?.id === owner?.account.id">
              正在修改本人角色；移除超管后将立即离开账号管理。
            </p>
          </section>
        </section>
        <template #footer
          ><div class="drawer-actions">
            <button data-overlay-close :disabled="busy || uncertain" @click="closeEditor">
              取消并关闭
            </button>
            <button v-if="confirming" :disabled="busy || uncertain" @click="confirming = false">
              返回修改
            </button>
            <button v-if="confirming" class="business-primary" :disabled="busy" @click="submit">
              {{ uncertain ? '原样重试' : '确认提交' }}
            </button>
            <button
              v-else
              class="business-primary"
              type="submit"
              form="account-editor"
              :disabled="busy || !valid"
            >
              核对并继续
            </button>
          </div></template
        >
      </WorkspaceDrawer>
    </template>
  </main>
</template>

<style scoped>
table {
  width: 100%;
  border-collapse: collapse;
  overflow-wrap: anywhere;
}
th,
td {
  text-align: left;
  padding: 0.5rem;
  border-bottom: 1px solid var(--border-color);
}
textarea {
  display: block;
  width: 100%;
  min-height: 5rem;
}
</style>
