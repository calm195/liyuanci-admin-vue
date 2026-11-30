<script setup lang="ts">
import '@/assets/styles/learning-workspace.css'
import FloatingNotice from '@/components/FloatingNotice.vue'
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElButton } from 'element-plus'
import { menu, canAccessMenu } from '@/router'
import { useAdminStore } from '@/stores/admin'
import AppBreadcrumb from './AppBreadcrumb.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'

const admin = useAdminStore()
const route = useRoute()
const router = useRouter()
const learningLayout = computed(
  () => route.meta['group'] === '学习平台' || route.meta['group'] === '资料管理',
)
const menuOpen = ref(false)
const manuallyCollapsed = new Set<string>()
const expandedGroups = ref(new Set<string>())
const expandedLeaves = ref(new Set<string>())
const error = ref('')
const visibleGroups = computed(() => {
  const visible = menu.filter(canAccessMenu)
  return [
    '用户管理',
    '包分配',
    '学习平台',
    '资料管理',
    '内容管理',
    '内容治理',
    '安全治理',
    '隐私管理',
    '系统管理',
  ]
    .filter((title) => visible.some((item) => item.group === title))
    .map((title) => ({
      title,
      items: visible.filter((item) => item.group === title),
    }))
})
function toggleGroup(title: string) {
  if (expandedGroups.value.has(title)) {
    expandedGroups.value.delete(title)
    manuallyCollapsed.add(title)
  } else {
    expandedGroups.value.add(title)
    manuallyCollapsed.delete(title)
  }
}
function toggleLeaf(path: string) {
  if (expandedLeaves.value.has(path)) expandedLeaves.value.delete(path)
  else expandedLeaves.value.add(path)
}
const wordlistChildren = [
  { path: '/wordlists/builtin', title: '内置词库' },
  { path: '/wordlists/history', title: '发布记录' },
]
watch(
  () => route.path,
  (path) => {
    menuOpen.value = false
    const active = visibleGroups.value.find((group) =>
      group.items.some((item) => item.path === path || path.startsWith(item.path + '/')),
    )
    if (active && !manuallyCollapsed.has(active.title)) expandedGroups.value.add(active.title)
    if (path.startsWith('/wordlists/')) expandedLeaves.value.add('/wordlists')
  },
  { immediate: true },
)
async function logout() {
  try {
    await admin.logout()
    await router.replace('/login')
  } catch {
    error.value = '退出后的页面跳转未完成，请刷新页面'
  }
}
</script>

<template>
  <div class="admin-shell" :class="{ 'learning-admin-shell': learningLayout }">
    <a class="skip-link" href="#workspace-content">跳到页面内容</a>
    <aside id="workspace-sidebar" class="workspace-sidebar" :class="{ 'is-open': menuOpen }">
      <RouterLink class="workspace-brand" to="/" aria-label="鲤源池管理端首页">
        <span class="brand-mark" aria-hidden="true">鲤</span>
        <span>鲤源池<strong>管理端</strong></span>
      </RouterLink>
      <nav class="workspace-navigation" aria-label="管理菜单">
        <RouterLink class="navigation-root-link" to="/">首页</RouterLink>
        <section
          v-for="(group, index) in visibleGroups"
          :key="group.title"
          class="navigation-group"
        >
          <h2>
            <button
              class="navigation-group-toggle"
              type="button"
              :aria-controls="`navigation-group-${index}`"
              :aria-expanded="expandedGroups.has(group.title)"
              @click="toggleGroup(group.title)"
            >
              {{ group.title }}
              <span aria-hidden="true">{{ expandedGroups.has(group.title) ? '▾' : '▸' }}</span>
            </button>
          </h2>
          <div :id="`navigation-group-${index}`" :hidden="!expandedGroups.has(group.title)">
            <div v-for="item in group.items" :key="item.path" class="navigation-entry">
              <div class="navigation-entry-heading">
                <RouterLink :to="item.path">{{ item.title }}</RouterLink>
                <button
                  v-if="item.path === '/wordlists'"
                  type="button"
                  class="navigation-leaf-toggle"
                  aria-label="展开或收起词库子菜单"
                  aria-controls="wordlist-submenu"
                  :aria-expanded="expandedLeaves.has(item.path)"
                  @click="toggleLeaf(item.path)"
                >
                  <span aria-hidden="true">{{ expandedLeaves.has(item.path) ? '▾' : '▸' }}</span>
                </button>
              </div>
              <div
                v-if="item.path === '/wordlists'"
                id="wordlist-submenu"
                class="navigation-submenu"
                :hidden="!expandedLeaves.has(item.path)"
              >
                <RouterLink v-for="child in wordlistChildren" :key="child.path" :to="child.path">{{
                  child.title
                }}</RouterLink>
              </div>
            </div>
          </div>
        </section>
      </nav>
    </aside>
    <div class="workspace-body">
      <header class="workspace-header">
        <ElButton
          class="mobile-menu-toggle"
          aria-controls="workspace-sidebar"
          :aria-expanded="menuOpen"
          @click="menuOpen = !menuOpen"
        >
          {{ menuOpen ? '收起菜单' : '展开菜单' }}
        </ElButton>
        <AppBreadcrumb />
        <div class="workspace-tools">
          <ThemeSwitcher />
          <span class="account-name">{{ admin.session?.account.login_name }}</span>
          <ElButton @click="logout">退出登录</ElButton>
        </div>
      </header>
      <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
      <div id="workspace-content" class="workspace-content" tabindex="-1"><slot /></div>
    </div>
  </div>
</template>
