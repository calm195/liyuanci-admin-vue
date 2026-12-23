<script setup lang="ts">
import '@/assets/styles/learning-workspace.css'
import FloatingNotice from '@/components/FloatingNotice.vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElButton } from 'element-plus'
import { menu, canAccessMenu } from '@/router'
import { useAdminStore } from '@/stores/admin'
import { useNoticesStore } from '@/stores/notices'
import { pageInfo, sections } from '@/router/navigation'
import WorkspaceTabs from './WorkspaceTabs.vue'
import AppBreadcrumb from './AppBreadcrumb.vue'
import ThemeSwitcher from './ThemeSwitcher.vue'

const admin = useAdminStore()
const notices = useNoticesStore()
const header = useTemplateRef<HTMLElement>('header')
const content = useTemplateRef<HTMLElement>('content')
const headerHeight = ref(76)
watch(
  header,
  (element, _, cleanup) => {
    if (!element) return
    const measure = () => {
      if (element.offsetHeight > 0) headerHeight.value = element.offsetHeight
      notices.headerHeight = headerHeight.value
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    cleanup(() => {
      observer?.disconnect()
      notices.headerHeight = 0
    })
  },
  { flush: 'post' },
)
const route = useRoute()
const router = useRouter()
const menuOpen = ref(false)
const sidebar = useTemplateRef<HTMLElement>('sidebar')
let menuTrigger: HTMLElement | null = null
async function toggleMenu(event: MouseEvent) {
  menuOpen.value = !menuOpen.value
  if (!menuOpen.value) return
  menuTrigger = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  if (event.detail === 0) {
    // 手机菜单在开关之前展开，键盘操作直接进入菜单。
    await nextTick()
    sidebar.value?.querySelector<HTMLAnchorElement>('nav a')?.focus()
  }
}
function escapeMenu() {
  if (!menuOpen.value) return
  menuOpen.value = false
  menuTrigger?.focus({ preventScroll: true })
}
const manuallyCollapsed = new Set<string>()
const expandedGroups = ref(new Set<string>())
const expandedLeaves = ref(new Set<string>())
const error = ref('')
const current = computed(() => pageInfo(route))
const symbols = [
  'M3 10 12 3l9 7v9a2 2 0 0 1-2 2h-5v-7h-4v7H5a2 2 0 0 1-2-2Z',
  'M14 7.5a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1M17 4a4 4 0 0 1 0 7m2 4q3 1 3 5',
  'M2 8 12 3l10 5v10l-10 4-10-4ZM2 8l10 4 10-4M12 12v10M7 5.5l10 4.5v4',
  'M3 7h18v4H3zM5 11v9h14v-9M12 7v13m0-13H8a2 2 0 1 1 2-2Zm0 0h4a2 2 0 1 0-2-2Z',
  'm2 9 10-5 10 5-10 5Zm4 2v6q6 5 12 0v-6m4-2v7',
  'M3 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
  'm12 2.6 3 6.1 6.8 1-4.9 4.7 1.2 6.7-6.1-3.2-6.1 3.2 1.2-6.7-4.9-4.7 6.8-1Z',
  'M21 11.5a9 8.5 0 0 1-13 7.6L3 21l1.4-5a9 8.5 0 1 1 16.6-4.5ZM8 12h.1M12 12h.1M16 12h.1',
  'M12 6q-4-2.5-10-1v14q6-1.5 10 1 4-2.5 10-1V5q-6-1.5-10 1Zm0 0v14',
  'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18M8 3v4m8-4v4M8 15h2m4 0h2',
  'M12 2q4 3 8 3v7q0 6-8 10-8-4-8-10V5q4 0 8-3ZM8.5 12l2.5 2.5 4.5-5',
  'M9.5 4.3 10 2h4l.5 2.3 2.7 1.4 2.3-.6 2 3.5-1.7 1.7v3.4l1.7 1.7-2 3.5-2.3-.6-2.7 1.4L14 22h-4l-.5-2.3-2.7-1.4-2.3.6-2-3.5 1.7-1.7v-3.4L2.5 8.6l2-3.5 2.3.6ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
]
const visibleGroups = computed(() => {
  const allowed = new Set(menu.filter(canAccessMenu).map((item) => item.path))
  return sections
    .map(([title, entries], index) => {
      const items = entries.filter(([path]) => allowed.has(path))
      const children = items
        .map(([path, label, parent]) => ({
          path,
          title: parent ?? label,
          children: parent ? items.filter((entry) => entry[2] === parent) : [],
        }))
        .filter((item) => !item.children.length || item.children[0]?.[0] === item.path)
      return { title, children, symbol: symbols[index + 1] }
    })
    .filter((group) => group.children.length)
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
watch(
  current,
  ({ group, parent }) => {
    if (group && !manuallyCollapsed.has(group)) expandedGroups.value.add(group)
    if (parent) expandedLeaves.value.add(parent)
  },
  { immediate: true },
)
watch(
  () => route.fullPath,
  async () => {
    if (!menuOpen.value) return
    menuOpen.value = false
    await nextTick()
    content.value?.focus({ preventScroll: true })
  },
)
async function logout() {
  try {
    await admin.logout()
    await router.replace('/login')
  } catch {
    error.value = '退出后的页面跳转未完成，请重新进入登录页'
  }
}
</script>

<template>
  <div class="admin-shell" :style="{ '--workspace-header-height': `${headerHeight}px` }">
    <a class="skip-link" href="#workspace-content">跳到页面内容</a>
    <aside
      id="workspace-sidebar"
      ref="sidebar"
      class="workspace-sidebar"
      :class="{ 'is-open': menuOpen }"
      @keydown.esc="escapeMenu"
    >
      <RouterLink class="workspace-brand" to="/" aria-label="鲤源池管理端首页">
        <img src="@/assets/brand-koi.png" alt="" width="38" height="38" />
        <span>鲤源池<strong>管理端</strong></span>
      </RouterLink>
      <nav class="workspace-navigation" aria-label="管理菜单">
        <RouterLink class="navigation-root-link" to="/"
          ><svg
            width="19"
            height="19"
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path :d="symbols[0]" /></svg
          >首页</RouterLink
        >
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
              <svg
                width="19"
                height="19"
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path :d="group.symbol" /></svg
              >{{ group.title }}
              <span aria-hidden="true">{{ expandedGroups.has(group.title) ? '▾' : '▸' }}</span>
            </button>
          </h2>
          <div :id="`navigation-group-${index}`" :hidden="!expandedGroups.has(group.title)">
            <template v-for="item in group.children" :key="item.path">
              <template v-if="item.children.length">
                <button
                  class="navigation-folder"
                  :aria-expanded="expandedLeaves.has(item.title)"
                  @click="toggleLeaf(item.title)"
                >
                  {{ item.title }}
                  <span aria-hidden="true">{{ expandedLeaves.has(item.title) ? '▾' : '▸' }}</span>
                </button>
                <div class="navigation-submenu" :hidden="!expandedLeaves.has(item.title)">
                  <RouterLink
                    v-for="[path, label] in item.children"
                    :key="path"
                    :to="path"
                    :class="{ 'is-current': current.path === path }"
                    >{{ label }}</RouterLink
                  >
                </div>
              </template>
              <RouterLink
                v-else
                :to="item.path"
                :class="{ 'is-current': current.path === item.path }"
                >{{ item.title }}</RouterLink
              >
            </template>
          </div>
        </section>
      </nav>
    </aside>
    <div class="workspace-body">
      <header ref="header" class="workspace-header">
        <ElButton
          class="mobile-menu-toggle"
          aria-controls="workspace-sidebar"
          :aria-expanded="menuOpen"
          @click="toggleMenu"
        >
          {{ menuOpen ? '收起菜单' : '展开菜单' }}
        </ElButton>
        <AppBreadcrumb />
        <div class="workspace-tools">
          <ThemeSwitcher />
          <span class="account-name" :title="admin.session?.account.login_name">{{
            admin.session?.account.login_name
          }}</span>
          <RouterLink class="change-password" to="/password">更改密码</RouterLink
          ><ElButton @click="logout">退出登录</ElButton>
        </div>
      </header>
      <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
      <div class="workspace-main-pane">
        <div id="workspace-content" ref="content" class="workspace-content" tabindex="-1">
          <WorkspaceTabs /><slot />
        </div>
      </div>
      <slot name="footer" />
    </div>
  </div>
</template>
