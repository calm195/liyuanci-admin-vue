import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { mount, flushPromises } from '@vue/test-utils'
import App from '@/App.vue'
import { router } from '@/router'
import { useAdminStore } from '@/stores/admin'
import { restoreAdmin } from '@/services/admin'
import type * as AdminServices from '@/services/admin'
vi.mock('@/services/admin', async (original) => {
  const services = await original<typeof AdminServices>()
  return { ...services, restoreAdmin: vi.fn(() => Promise.reject(new services.ApiError(401))) }
})

let pinia: ReturnType<typeof createPinia>
let wrapper: ReturnType<typeof mount> | undefined
beforeEach(async () => {
  pinia = createPinia()
  setActivePinia(pinia)
  localStorage.clear()
  await router.replace('/login')
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  disposePinia(pinia)
  vi.restoreAllMocks()
})
function login() {
  useAdminStore().session = {
    token: 'synthetic',
    account: {
      id: 'a',
      login_name: '合成运营',
      version: 1,
      active: true,
      roles: ['review_operator'],
    },
  }
}
function render(attachTo?: HTMLElement) {
  wrapper = mount(App, {
    ...(attachTo ? { attachTo } : {}),
    global: { plugins: [pinia, router], stubs: { RouterView: true } },
  })
  return wrapper
}
it('恢复登录重试后保留深链中的案件、内容来源和锚点', async () => {
  const admin = useAdminStore()
  admin.initialized = false
  vi.mocked(restoreAdmin).mockRejectedValueOnce(new Error('临时网络错误'))
  const target = '/moderation?source=learning-comments&case=case-a#detail'
  await router.push(target)
  const view = render()
  const retry = view.findAll('button').find((button) => button.text() === '重试恢复登录')
  if (!retry) throw new Error('未显示恢复登录按钮')
  vi.mocked(restoreAdmin).mockResolvedValueOnce({
    token: 'synthetic',
    account: {
      id: 'a',
      login_name: '合成运营',
      version: 1,
      active: true,
      roles: ['review_operator'],
    },
  })
  await retry.trigger('click')
  await flushPromises()
  expect(view.find('main[aria-label="恢复登录"]').exists()).toBe(false)
  expect(router.currentRoute.value.fullPath).toBe(target)
})
it('REQ-019 登录页提供主题切换，不显示受保护的导航', async () => {
  const view = render()
  expect(view.find('nav[aria-label="管理菜单"]').exists()).toBe(false)
  await view.get('input[value="dark"]').setValue(true)
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(localStorage.getItem('liyuanci-theme')).toBe('dark')
})
it('REQ-019 显示当前页面面包屑、标题及按角色过滤的菜单', async () => {
  login()
  await router.push('/identity')
  const view = render()
  const breadcrumb = view.get('[aria-label="面包屑导航"]')
  expect(breadcrumb.text()).toContain('首页')
  expect(breadcrumb.text()).toContain('用户管理')
  expect(breadcrumb.get('[aria-current="page"] .el-breadcrumb__inner').text()).toBe('身份审核')
  expect(document.title).toBe('身份审核 · 鲤源池')
  const navigation = view.get('nav[aria-label="管理菜单"]')
  expect(navigation.find('a[href="/accounts"]').exists()).toBe(false)
  expect(navigation.get('a[href="/users"]').text()).toBe('用户列表')
  expect(navigation.get('a[href="/resources"]').text()).toBe('资料列表')
  expect(navigation.get('a[href="/resource-categories"]').text()).toBe('分类管理')
  const matchmaking = navigation.get('a[href="/matchmaking"]')
  expect(matchmaking.text()).toBe('活动列表')
  expect(matchmaking.element.closest('.navigation-group')?.textContent).toContain('包分配')
  const taskLibrary = navigation.get('a[href="/matchmaking/task-library"]')
  expect(taskLibrary.text()).toBe('每日任务库')
  expect(taskLibrary.element.closest('.navigation-group')).toBe(
    matchmaking.element.closest('.navigation-group'),
  )
  expect(navigation.find('a[href="/crisis"]').exists()).toBe(false)
  const identity = navigation.get('a[href="/identity"]')
  expect(identity.element.closest('.navigation-group')?.textContent).toContain('用户管理')
  expect(identity.attributes('aria-current')).toBe('page')
  await breadcrumb.get('a[href="/"]').trigger('click')
  await flushPromises()
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/'))
  expect(view.get('[aria-label="面包屑导航"] .el-breadcrumb__inner').text()).toBe('首页')
})
it('身份审核旧历史入口高亮合并后的菜单并沿用审核岗位权限', async () => {
  login()
  await router.push('/identity/history')
  const view = render()
  expect(router.currentRoute.value.fullPath).toBe('/identity?tab=processed')
  const link = view.get('nav a[href="/identity"]')
  expect(link.element.closest('.navigation-group')?.textContent).toContain('用户管理')
  expect(link.attributes('aria-current')).toBe('page')
  expect(view.find('nav a[href="/identity/history"]').exists()).toBe(false)
  expect(
    view.get('[aria-label="面包屑导航"] [aria-current="page"] .el-breadcrumb__inner').text(),
  ).toBe('身份审核')

  const session = useAdminStore().session
  if (!session) throw new Error('缺少会话')
  session.account.roles = ['crisis_operator']
  await router.push('/users')
  await router.push('/identity/history')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/403')
  expect(view.find('nav a[href="/identity"]').exists()).toBe(false)
})
it('REQ-019 移动端菜单切换，页面变化后收起，拒绝页也有明确面包屑', async () => {
  login()
  await router.push('/')
  const view = render()
  const toggle = view.get('button[aria-controls="workspace-sidebar"]')
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  await router.push('/accounts')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/403')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(view.get('[aria-current="page"] .el-breadcrumb__inner').text()).toBe('无权访问')
  await router.push('/unknown-page')
  await flushPromises()
  expect(document.title).toBe('页面不存在 · 鲤源池')
})
it('词库与学习、资料共用同一工作台和页脚，手机切页后焦点进入正文', async () => {
  login()
  await router.push('/wordlists')
  const view = render(document.body)
  const shell = view.get('.admin-shell').element
  const content = view.get('#workspace-content')
  const footer = view.get('.workspace-body > footer.site-footer').element
  const toggle = view.get('button[aria-controls="workspace-sidebar"]')
  for (const path of ['/learning/courses', '/resources', '/users', '/wordlists/builtin']) {
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await router.push(path)
    await flushPromises()
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(content.element)
    expect(view.get('.admin-shell').element).toBe(shell)
    expect(view.get('.workspace-body > footer.site-footer').element).toBe(footer)
    expect(view.findAll('footer.site-footer')).toHaveLength(1)
  }
})
it('REQ-019 会话失效时移除工作区及菜单，返回登录', async () => {
  login()
  await router.push('/')
  const view = render()
  useAdminStore().clear('会话已失效')
  await flushPromises()
  expect(router.currentRoute.value.path).toBe('/login')
  expect(view.find('nav[aria-label="管理菜单"]').exists()).toBe(false)
})

it('REQ-019 词库子路由继承权限，详情保留菜单高亮与列表面包屑', async () => {
  await router.push('/wordlists/drafts/new')
  expect(router.currentRoute.value.path).toBe('/login')
  login()
  await router.push('/wordlists/example')
  const view = render()
  expect(document.title).toBe('敏感词库 · 鲤源池')
  expect(router.currentRoute.value.query['version']).toBe('example')
  expect(view.get('nav[aria-label="管理菜单"] a[href="/wordlists"]').classes()).toContain(
    'router-link-active',
  )
  await view.get('nav[aria-label="管理菜单"] a[href="/wordlists"]').trigger('click')
  await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/wordlists'))
  const session = useAdminStore().session
  if (!session) throw new Error('缺少合成会话')
  session.account.roles = ['crisis_operator']
  await router.push('/wordlists/drafts/new')
  expect(router.currentRoute.value.path).toBe('/403')
  await router.push('/wordlists/example')
  expect(router.currentRoute.value.path).toBe('/403')
})

it('REQ-019 举报管理与申诉管理各自高亮，旧处罚入口显示举报页面标题', async () => {
  login()
  await router.push('/safety/penalties')
  const view = render()
  expect(router.currentRoute.value.path).toBe('/safety/reports')
  expect(router.currentRoute.value.query).toEqual({ status: 'resolved' })
  expect(view.find('nav[aria-label="管理菜单"] a[href="/safety/penalties"]').exists()).toBe(false)
  for (const [path, title] of [
    ['reports', '举报列表'],
    ['appeals', '申诉管理'],
  ]) {
    await router.push(`/safety/${path}`)
    await flushPromises()
    expect(document.title).toBe(`${title} · 鲤源池`)
    const current = view.get('[aria-label="面包屑导航"] [aria-current="page"]')
    expect(current.text()).toContain(title)
    const menu = view.get('nav[aria-label="管理菜单"]')
    expect(menu.findAll('a.router-link-exact-active').map((item) => item.text())).toEqual([title])
    expect(menu.get(`a[href="/safety/${path}"]`).attributes('aria-current')).toBe('page')
  }
})

it('登录后默认进入顶层首页，业务分组均默认收起', async () => {
  vi.spyOn(useAdminStore(), 'login').mockImplementation(() => {
    login()
    return Promise.resolve()
  })
  wrapper = mount(App, { global: { plugins: [pinia, router] } })
  await flushPromises()
  await wrapper.get('#login-name').setValue('登录回归')
  await wrapper.get('#login-password').setValue('临时输入')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(useAdminStore().authenticated).toBe(true)
  expect(router.currentRoute.value.path).toBe('/')
  expect(wrapper.find('#login-password').exists()).toBe(false)
  expect(wrapper.get('main').attributes('aria-label')).toBe('首页')
  const navigation = wrapper.get('nav[aria-label="管理菜单"]')
  const workbench = navigation.get('a[href="/"]')
  expect(workbench.element.parentElement).toBe(navigation.element)
  expect(workbench.attributes('aria-current')).toBe('page')
  for (const toggle of navigation.findAll('.navigation-group-toggle')) {
    expect(toggle.attributes('aria-expanded')).toBe('false')
  }
})

it('深链展开当前分组，保留用户主动折叠的其他分组', async () => {
  login()
  await router.push('/identity')
  const view = render()
  const toggle = view
    .findAll('.navigation-group-toggle')
    .find((button) => button.text().includes('资料管理'))
  if (!toggle) throw new Error('缺少资料管理分组')
  const link = view.get('a[href="/resources"]')
  const identity = view.get('a[href="/identity"]')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(link.isVisible()).toBe(false)
  expect(identity.isVisible()).toBe(true)
  await toggle.trigger('click')
  expect(toggle.attributes('aria-expanded')).toBe('true')
  expect(identity.isVisible()).toBe(true)
  await toggle.trigger('click')
  expect(link.isVisible()).toBe(false)
  await router.push('/resources')
  expect(toggle.attributes('aria-expanded')).toBe('false')
  expect(link.isVisible()).toBe(false)
  await view.get(`button[aria-controls="${toggle.attributes('aria-controls')}"]`).trigger('click')
  expect(
    view
      .get(`button[aria-controls="${toggle.attributes('aria-controls')}"]`)
      .attributes('aria-expanded'),
  ).toBe('true')
  expect(view.get('a[href="/resources"]').element.closest('[hidden]')).toBeNull()
  expect(view.get('a[href="/resources"]').attributes('aria-current')).toBe('page')
})

it('超管导航严格对应全部业务入口，合并页经标签进入，改密只在顶栏', async () => {
  login()
  const session = useAdminStore().session
  if (!session) throw new Error('缺少会话')
  session.account.roles = ['super_admin']
  await router.push('/whispers/crises')
  const view = render()
  const nav = view.get('nav[aria-label="管理菜单"]')
  const links = nav.findAll('a')
  expect(new Set(links.map((link) => link.attributes('href'))).size).toBe(41)
  expect(links.map((link) => link.text())).toEqual([
    '首页',
    '用户列表',
    '身份审核',
    '头像列表',
    '昵称配置',
    '反馈建议',
    '注销回执查询',
    '活动列表',
    '每日任务库',
    '特质标签图云',
    '课程列表',
    '学院老师',
    '任课关系',
    '专题入口',
    '课程信息补充审核',
    '课程评论复核',
    '资料列表',
    '分类管理',
    '专题入口',
    '心愿列表',
    '还愿故事',
    '审核管理',
    '悄悄话列表',
    '审核管理',
    '攻略列表',
    '首页推荐列表',
    '审核管理',
    '活动列表',
    '活动投稿',
    '素材管理',
    '轮播配置',
    '敏感词库',
    '举报列表',
    '举报类型',
    '申诉管理',
    '关怀援助配置',
    '危机处置',
    '认证限制配置',
    '模块使用说明',
    '后台账号管理',
    '展示字典',
  ])
  expect(nav.get('a.is-current').text()).toBe('危机处置')
  expect(view.get('.workspace-tabs [aria-current]').text()).toBe('悄悄话')
  expect(view.get('.workspace-tabs a[href="/crisis/cleanup"]').text()).toBe('证据清理')
  expect(view.get('.workspace-tools a[href="/password"] + button').text()).toBe('退出登录')
  await router.push('/learning/comment-reviews')
  expect(nav.get('a.is-current').text()).toBe('课程评论复核')
  await router.push('/safety/reports?source=course-comments')
  expect(view.get('.workspace-tabs [aria-current]').text()).toBe('课程评论')
  await router.push('/safety/reports?source=learning-comments')
  expect(view.get('.workspace-tabs [aria-current]').text()).toBe('授课体验评论')
  expect(nav.get('a.is-current').isVisible()).toBe(true)
  await router.push('/moderation?source=learning-comments')
  expect(nav.get('a.is-current').text()).toBe('课程列表')
})

it('危机岗不获得清理、关怀配置、随机资料和故事读取权', async () => {
  login()
  const session = useAdminStore().session
  if (!session) throw new Error('缺少会话')
  session.account.roles = ['crisis_operator']
  await router.push('/crisis')
  const view = render()
  expect(view.find('.workspace-tabs a[href="/crisis/cleanup"]').exists()).toBe(false)
  for (const path of [
    '/users/receipt',
    '/crisis/cleanup',
    '/care-resources',
    '/random-profiles/nicknames',
    '/content/stories',
  ]) {
    expect(view.find('a[href="' + path + '"]').exists()).toBe(false)
    await router.push(path)
    expect(router.currentRoute.value.path).toBe('/403')
  }
})
