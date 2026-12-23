<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useWorkspaceFocus } from '@/composables/useWorkspaceFocus'
import { pageInfo, reviewReturnPath } from '@/router/navigation'
import { useDictionariesStore } from '@/stores/dictionaries'
import FloatingNotice from '@/components/FloatingNotice.vue'
import { watch, ref, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElConfigProvider } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import { useAdminStore } from '@/stores/admin'
import { canAccessRoute } from '@/router'
import AdminLayout from '@/components/AdminLayout.vue'
import SiteFooter from '@/components/SiteFooter.vue'
import ThemeSwitcher from '@/components/ThemeSwitcher.vue'
import './assets/styles/layout.css'
import './assets/styles/experience.css'

useWorkspaceFocus()
const dictionaries = useDictionariesStore()
let lastDictionaryRefresh = 0
function refreshDictionaries() {
  if (Date.now() - lastDictionaryRefresh < 30000) return
  lastDictionaryRefresh = Date.now()
  void dictionaries.load()
}
onMounted(() => {
  refreshDictionaries()
  globalThis.addEventListener('focus', refreshDictionaries)
  globalThis.addEventListener('focus', refreshPermissionsOnFocus)
})
onBeforeUnmount(() => {
  globalThis.removeEventListener('focus', refreshDictionaries)
  globalThis.removeEventListener('focus', refreshPermissionsOnFocus)
})
const admin = useAdminStore()
const router = useRouter()
const route = useRoute()
watch(() => route.path, refreshDictionaries)
const navigationError = ref('')
function refreshPermissionsOnFocus() {
  void refreshPermissions()
}
async function refreshPermissions() {
  const path = route.fullPath
  await admin.refreshPermissions()
  if (admin.authenticated && route.fullPath === path && !canAccessRoute(route)) navigate('/403')
}
async function retryRestore() {
  await admin.restore()
  if (!admin.restoreError)
    await router.replace({ path: route.path, query: route.query, hash: route.hash, force: true })
}
function navigate(path: string) {
  void router.replace(path).catch(() => {
    navigationError.value = '页面跳转未完成，请稍后再试'
  })
}
watch(
  () => admin.authenticated,
  (active) => {
    if (!active) navigate('/login')
    else if (route.path === '/login') navigate(reviewReturnPath(route.query['review']))
  },
)
watch(
  () => admin.forbidden,
  () => {
    void admin.refreshPermissions()
    navigate('/403')
  },
)
watch(
  () => pageInfo(route).title,
  (title) => {
    globalThis.document.title = `${typeof title === 'string' ? title : '管理端'} · 鲤源池`
  },
  { immediate: true },
)
</script>

<template>
  <ElConfigProvider :locale="zhCn">
    <FloatingNotice v-if="admin.refreshError" :message="admin.refreshError" tone="warning">
      {{ admin.refreshError }}
      <AutomaticRead @read="refreshPermissions" />
    </FloatingNotice>
    <FloatingNotice
      v-if="admin.authenticated && admin.loginNoticeRevision"
      message="登录成功"
      tone="success"
      :revision="admin.loginNoticeRevision"
      @dismiss="admin.dismissLoginNotice"
    />
    <FloatingNotice v-if="dictionaries.error" :message="dictionaries.error" tone="warning"
      ><p>{{ dictionaries.error }}</p>
      <AutomaticRead :disabled="dictionaries.busy" @read="dictionaries.load"
    /></FloatingNotice>
    <FloatingNotice v-if="navigationError" :message="navigationError" tone="error">{{
      navigationError
    }}</FloatingNotice>
    <main v-if="admin.restoreError" class="panel" aria-label="恢复登录">
      <FloatingNotice :message="admin.restoreError" tone="error">{{
        admin.restoreError
      }}</FloatingNotice>
      <AutomaticRead :disabled="admin.restoring" @read="retryRestore" />
    </main>
    <p v-else-if="admin.restoring" role="status">正在恢复登录…</p>
    <AdminLayout v-else-if="admin.authenticated">
      <RouterView :key="route.path" />
      <template #footer><SiteFooter /></template>
    </AdminLayout>
    <div v-else class="public-shell">
      <div class="public-tools"><ThemeSwitcher /></div>
      <RouterView />
    </div>
    <SiteFooter v-if="!admin.authenticated || admin.restoring || admin.restoreError" />
  </ElConfigProvider>
</template>
