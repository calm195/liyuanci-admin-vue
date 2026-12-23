import { createRouter, createWebHistory } from 'vue-router'
import type { RouteLocation } from 'vue-router'
import { useUserNavigation } from '@/stores/userNavigation'
import { useAdminStore } from '@/stores/admin'
import { isRole } from '@/types/admin'
import type { CommunityPermission, Role } from '@/types/admin'
import { safetyRoles } from '@/types/safety'
import { userRoles } from '@/types/users'
import { resourceRoles } from '@/types/resources'
import { crisisRoles } from '@/types/crisis'
import { matchmakingRoles } from '@/types/matchmaking'
import { taskBoxGroup, taskBoxPages } from './navigation'

export interface MenuItem {
  path: string
  title: string
  group: string
  role?: Role
  roles?: readonly Role[]
  anyPermission?: readonly CommunityPermission[]
  permission?: CommunityPermission
  eventProcessor?: boolean
}
export function canAccessMenu(item: MenuItem): boolean {
  const admin = useAdminStore()
  return (
    (!item.role || admin.can(item.role)) &&
    (!item.roles || item.roles.some((role) => admin.can(role))) &&
    (!item.permission || admin.canOperateCommunity(item.permission)) &&
    (!item.anyPermission || item.anyPermission.some(admin.canOperateCommunity)) &&
    (!item.eventProcessor || admin.canProcessEventSubmissions())
  )
}
const learningPages = [
  {
    path: '/learning/applications',
    title: '课程信息补充审核',
    group: '学习平台',
    section: 'applications',
  },
  { path: '/learning/courses', title: '课程管理', group: '学习平台', section: 'courses' },
  { path: '/learning/teachers', title: '教师与学院', group: '学习平台', section: 'teachers' },
  { path: '/learning/offerings', title: '开课管理', group: '学习平台', section: 'offerings' },
  { path: '/learning/topics', title: '学习专题', group: '学习平台', section: 'topics' },
  { path: '/learning/shortcuts', title: '快捷分区', group: '资料管理', section: 'shortcuts' },
] as const
export const menu: MenuItem[] = [
  { path: '/content/stories', group: '心愿管理', title: '还愿故事', role: 'review_operator' },
  { path: '/care-resources', group: '安全管理', title: '关怀援助配置', role: 'super_admin' },
  { path: '/random-profiles/nicknames', group: '用户管理', title: '昵称配置', role: 'super_admin' },
  { path: '/users/receipt', group: '用户管理', title: '注销回执查询', role: 'super_admin' },
  { path: '/crisis/cleanup', group: '安全管理', title: '证据清理', role: 'super_admin' },
  { path: '/matchmaking/traits', group: '包分配', title: '特质标签', roles: matchmakingRoles },
  { path: '/matchmaking', group: '包分配', title: '活动维护', roles: matchmakingRoles },
  {
    path: '/matchmaking/task-library',
    group: '包分配',
    title: '每日任务库',
    roles: matchmakingRoles,
  },
  { path: '/report-types', group: '系统管理', title: '举报类型', role: 'super_admin' },
  { path: '/dictionaries', group: '系统管理', title: '展示字典', role: 'super_admin' },
  {
    path: '/content-publishing-policy',
    group: '系统管理',
    title: '发布认证限制',
    role: 'super_admin',
  },
  { path: '/random-profiles', group: '系统管理', title: '随机资料', role: 'super_admin' },
  { path: '/resources', group: '资料管理', title: '资料列表', roles: resourceRoles },
  { path: '/resource-categories', group: '资料管理', title: '资料分类', roles: resourceRoles },
  ...learningPages.map((page) => ({ ...page, roles: resourceRoles })),
  { path: '/users', group: '用户管理', title: '平台用户', roles: userRoles },
  { path: '/', group: '总览', title: '首页' },
  { path: '/password', group: '系统管理', title: '本人改密' },
  { path: '/module-guide', group: '系统管理', title: '模块使用说明', role: 'super_admin' },
  { path: '/accounts', group: '系统管理', title: '后台账号管理', role: 'super_admin' },
  { path: '/identity', group: '用户管理', title: '身份审核', role: 'review_operator' },
  { path: '/feedback', group: '用户管理', title: '反馈建议', role: 'review_operator' },
  { path: '/content/wishes', group: '内容管理', title: '心愿管理', role: 'review_operator' },
  { path: '/content/whispers', group: '内容管理', title: '悄悄话管理', role: 'review_operator' },
  {
    path: '/learning/comment-reviews',
    group: '学习平台',
    title: '课程评论复核',
    role: 'review_operator',
  },
  { path: '/moderation', group: '内容治理', title: '内容审核', role: 'review_operator' },
  { path: '/guides/reviews', group: '校园攻略', title: '攻略审核', role: 'review_operator' },
  { path: '/guides/governance', group: '校园攻略', title: '攻略与评论管理', roles: crisisRoles },
  {
    path: '/guides/recommendations',
    group: '校园攻略',
    title: '首页推荐',
    permission: 'guide_recommendations',
  },
  {
    path: '/operations/home-hero',
    group: '活动运营',
    title: '固定首图',
    permission: 'banner_configuration',
  },
  {
    path: '/operations/home-banners',
    group: '活动运营',
    title: '首页轮播',
    permission: 'banner_configuration',
  },
  {
    path: '/operations/banner-assets',
    group: '活动运营',
    title: '轮播素材',
    permission: 'banner_configuration',
  },
  {
    path: '/operations/share-config',
    title: '分享配置',
    group: '活动运营',
    anyPermission: ['share_configuration', 'share_history'],
  },
  {
    path: '/operations/events',
    group: '活动运营',
    title: '征集活动',
    permission: 'activity_configuration',
  },
  ...Object.values(taskBoxPages).map((entry) => ({ ...entry, group: taskBoxGroup })),
  { path: '/operations/submissions', group: '活动运营', title: '稿件处理', eventProcessor: true },
  { path: '/whispers/reviews', group: '内容治理', title: '悄悄话审核', role: 'review_operator' },
  { path: '/wordlists', group: '内容治理', title: '词库管理', role: 'review_operator' },
  { path: '/whispers/reports', group: '安全治理', title: '悄悄话举报', roles: safetyRoles },
  { path: '/safety/reports', group: '安全治理', title: '举报管理', roles: safetyRoles },
  { path: '/safety/appeals', group: '安全治理', title: '申诉管理', roles: safetyRoles },
  { path: '/whispers/crises', group: '安全治理', title: '悄悄话危机', roles: crisisRoles },
  { path: '/crisis', group: '安全治理', title: '危机工作台', roles: crisisRoles },
  { path: '/deletion-receipts', group: '隐私管理', title: '删除任务与回执', role: 'super_admin' },
]
export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior(to, from, savedPosition) {
    if (!document.scrollingElement) return false
    return savedPosition ?? (to.path === from.path ? false : { top: 0 })
  },
  routes: [
    {
      path: '/content/stories',
      component: () => import('@/views/StoriesView.vue'),
      meta: { role: 'review_operator' },
    },
    {
      path: '/care-resources',
      component: () => import('@/views/CareResourcesView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/users/receipt',
      component: () => import('@/views/DeletionReceiptsView.vue'),
      props: { mode: 'receipt' },
      meta: { role: 'super_admin' },
    },
    {
      path: '/crisis/cleanup',
      component: () => import('@/views/DeletionReceiptsView.vue'),
      props: { mode: 'tasks' },
      meta: { role: 'super_admin' },
    },
    {
      path: '/random-profiles/nicknames',
      component: () => import('@/views/system/RandomProfilesView.vue'),
      props: { mode: 'names' },
      meta: { role: 'super_admin' },
    },
    ...learningPages.map((page) => ({
      path: page.path,
      component: () => import('@/views/LearningView.vue'),
      props: { section: page.section },
      meta: { roles: resourceRoles },
    })),
    {
      path: '/matchmaking/traits',
      component: () => import('@/views/MatchmakingTraitsView.vue'),
      meta: { roles: matchmakingRoles },
    },
    {
      path: '/matchmaking',
      component: () => import('@/views/MatchmakingView.vue'),
      meta: { roles: matchmakingRoles },
    },
    {
      path: '/matchmaking/task-library',
      component: () => import('@/views/MatchmakingTaskLibraryView.vue'),
      meta: { roles: matchmakingRoles },
    },
    {
      path: '/report-types',
      component: () => import('@/views/system/ReportTypesView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/dictionaries',
      component: () => import('@/views/system/DictionariesView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/content-publishing-policy',
      component: () => import('@/views/system/ContentPublishingPolicyView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/random-profiles',
      props: { mode: 'avatars' },
      component: () => import('@/views/system/RandomProfilesView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/resources',
      component: () => import('@/views/ResourcesView.vue'),
      meta: { roles: resourceRoles },
    },
    {
      path: '/resource-categories',
      component: () => import('@/views/ResourceCategoriesView.vue'),
      meta: { roles: resourceRoles },
    },
    {
      path: '/users',
      component: () => import('@/views/UsersView.vue'),
      meta: { roles: userRoles },
    },
    {
      path: '/login',
      meta: { title: '后台登录' },
      component: () => import('@/views/LoginView.vue'),
    },
    { path: '/', component: () => import('@/views/DashboardView.vue') },
    { path: '/guides/reviews', component: () => import('@/views/community/GuideReviewsView.vue') },
    {
      path: '/guides/governance',
      component: () => import('@/views/community/GuideGovernanceView.vue'),
    },
    {
      path: '/guides/recommendations',
      component: () => import('@/views/community/GuideRecommendationsView.vue'),
    },
    {
      path: '/operations/home-hero',
      component: () => import('@/views/community/HomeHeroView.vue'),
    },
    {
      path: '/operations/home-banners',
      component: () => import('@/views/community/HomeBannersView.vue'),
    },
    {
      path: '/operations/banner-assets',
      component: () => import('@/views/community/BannerAssetsView.vue'),
    },
    {
      path: '/operations/share-config',
      component: () => import('@/views/community/ShareConfigView.vue'),
    },
    {
      path: '/operations/events',
      component: () => import('@/views/community/EventConfigurationView.vue'),
    },
    {
      path: taskBoxPages.events.path,
      component: () => import('@/views/community/TaskBoxEventsView.vue'),
    },
    {
      path: taskBoxPages.history.path,
      component: () => import('@/views/community/TaskBoxHistoryView.vue'),
      props: { section: 'history' },
    },
    {
      path: taskBoxPages.wishes.path,
      component: () => import('@/views/community/TaskBoxHistoryView.vue'),
      props: { section: 'wishes' },
    },
    {
      path: taskBoxPages.reviews.path,
      component: () => import('@/views/community/TaskBoxReviewsView.vue'),
      meta: { role: 'review_operator' },
    },
    {
      path: '/operations/task-box-events',
      redirect: (to: RouteLocation) => ({
        path: taskBoxPages.events.path,
        query: to.query,
        hash: to.hash,
      }),
    },
    {
      path: '/operations/task-box-history',
      redirect: (to: RouteLocation) => ({
        path:
          typeof to.query['event'] === 'string' && to.query['event']
            ? taskBoxPages.wishes.path
            : taskBoxPages.history.path,
        query: to.query,
        hash: to.hash,
      }),
    },
    {
      path: '/task-box-reviews',
      redirect: (to: RouteLocation) => ({
        path: taskBoxPages.reviews.path,
        query: to.query,
        hash: to.hash,
      }),
    },
    {
      path: '/operations/submissions',
      component: () => import('@/views/community/EventSubmissionsView.vue'),
    },
    { path: '/password', component: () => import('@/views/PasswordView.vue') },
    {
      path: '/identity',
      component: () => import('@/views/IdentityView.vue'),
      meta: { role: 'review_operator' },
    },
    {
      path: '/identity/history',
      redirect: { path: '/identity', query: { tab: 'processed' } },
    },
    {
      path: '/feedback',
      component: () => import('@/views/FeedbackView.vue'),
      meta: { role: 'review_operator' },
    },
    {
      path: '/content/wishes',
      component: () => import('@/views/ContentManagementView.vue'),
      props: { kind: 'wishes' },
      meta: { role: 'review_operator' },
    },
    {
      path: '/content/whispers',
      component: () => import('@/views/ContentManagementView.vue'),
      props: { kind: 'whispers' },
      meta: { role: 'review_operator' },
    },
    {
      path: '/learning/comment-reviews',
      component: () => import('@/views/CommentGovernanceView.vue'),
      props: { kind: 'comments' },
      meta: { role: 'review_operator' },
    },
    {
      path: '/moderation',
      component: () => import('@/views/CommentGovernanceView.vue'),
      props: { kind: 'comments' },
      meta: { role: 'review_operator' },
    },
    {
      path: '/whispers/reviews',
      component: () => import('@/views/WhisperReviewsView.vue'),
      meta: { role: 'review_operator' },
    },
    {
      path: '/wordlists',
      component: () => import('@/views/WordlistLayout.vue'),
      meta: { role: 'review_operator' },
      children: [
        { path: '', name: 'wordlist-list', component: () => import('@/views/WordlistsView.vue') },
        {
          path: 'builtin',
          name: 'wordlist-builtin',
          component: () => import('@/views/BuiltinWordlistsView.vue'),
          meta: { title: '内置词库', parentTitle: '词库管理', parentPath: '/wordlists' },
        },
        {
          path: 'history',
          name: 'wordlist-history',
          component: () => import('@/views/WordlistHistoryView.vue'),
          meta: { title: '发布记录', parentTitle: '词库管理', parentPath: '/wordlists' },
        },
        {
          path: 'drafts/new',
          name: 'wordlist-draft',
          redirect: { name: 'wordlist-list' },
        },
        {
          path: ':id',
          name: 'wordlist-detail',
          redirect: (to: RouteLocation) => ({
            name: 'wordlist-list',
            query: { version: to.params['id'] },
          }),
        },
      ],
    },
    {
      path: '/module-guide',
      component: () => import('@/views/ModuleGuideView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/accounts',
      component: () => import('@/views/AccountsView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/safety',
      component: () => import('@/views/SafetyView.vue'),
      redirect: '/safety/reports',
      meta: { roles: safetyRoles, group: '安全治理' },
      children: [
        {
          path: 'reports',
          component: () => import('@/views/CommentGovernanceView.vue'),
          props: { kind: 'comment-reports' },
          meta: { title: '举报管理' },
        },
        {
          path: 'penalties',
          redirect: (to: RouteLocation) => {
            const report = to.query['report']
            return {
              path: '/safety/reports',
              query: {
                status: 'resolved',
                report: typeof report === 'string' ? report : undefined,
              },
            }
          },
        },
        {
          path: 'appeals',
          component: () => import('@/views/AppealsView.vue'),
          meta: { title: '申诉管理' },
        },
      ],
    },
    {
      path: '/whispers/reports',
      component: () => import('@/views/WhisperReportsView.vue'),
      meta: { roles: safetyRoles },
    },
    {
      path: '/whispers/crises',
      component: () => import('@/views/WhisperCrisesView.vue'),
      meta: { roles: crisisRoles },
    },
    {
      path: '/whispers/evidence',
      component: () => import('@/views/WhisperEvidenceView.vue'),
      meta: {
        role: 'super_admin',
        title: '悄悄话证据',
        group: '隐私管理',
        parentTitle: '悄悄话危机',
        parentPath: '/whispers/crises',
      },
    },
    {
      path: '/crisis',
      component: () => import('@/views/CrisisView.vue'),
      meta: { roles: crisisRoles },
    },
    {
      path: '/evidence-deletion',
      component: () => import('@/views/EvidenceDeletionView.vue'),
      meta: {
        role: 'super_admin',
        title: '证据删除',
        group: '隐私管理',
        parentTitle: '危机工作台',
        parentPath: '/crisis',
      },
    },
    {
      path: '/deletion-receipts',
      props: { mode: 'choose' },
      component: () => import('@/views/DeletionReceiptsView.vue'),
      meta: { role: 'super_admin' },
    },
    {
      path: '/403',
      meta: { title: '无权访问' },
      component: () => import('@/views/ForbiddenView.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      meta: { title: '页面不存在' },
      component: () => import('@/views/NotFoundView.vue'),
    },
  ].map((route) => {
    const item = menu.find((entry) => entry.path === route.path)
    return item
      ? { ...route, meta: { ...route.meta, title: item.title, group: item.group } }
      : route
  }),
})
router.beforeEach(async (to) => {
  if (to.path === taskBoxPages.reviews.path && !to.query['type']) {
    return { path: to.path, query: { ...to.query, type: 'wish' }, hash: to.hash, replace: true }
  }
  if (
    to.path === '/moderation' &&
    (to.query['source'] === 'task-box' || to.query['source'] === 'task-box-comment')
  ) {
    return {
      path: taskBoxPages.reviews.path,
      query: {
        type: to.query['source'] === 'task-box' ? 'wish' : 'comment',
        case: to.query['case'],
      },
      replace: true,
    }
  }
  if (to.path !== '/users' && !to.path.startsWith('/safety/')) useUserNavigation().target = null
  const admin = useAdminStore()
  await admin.restore()
  if (admin.restoreError) return true
  if (to.path === '/login') return admin.authenticated ? '/' : true
  if (!admin.authenticated)
    return to.path === taskBoxPages.reviews.path
      ? { path: '/login', query: { review: to.fullPath } }
      : '/login'
  if (to.path !== '/403') await admin.refreshPermissions(true)
  if (!admin.authenticated)
    return to.path === taskBoxPages.reviews.path
      ? { path: '/login', query: { review: to.fullPath } }
      : '/login'
  return canAccessRoute(to) || '/403'
})

export function canAccessRoute(to: RouteLocation): boolean {
  const admin = useAdminStore()
  const entry = menu.find((item) => to.matched.some((record) => record.path === item.path))
  if (entry && !canAccessMenu(entry)) return false
  if (to.meta['role'] === 'review_operator' && !admin.can('review_operator')) return false
  if (to.meta['role'] === 'super_admin' && !admin.can('super_admin')) return false
  const requiredRoles = to.meta['roles']
  if (
    requiredRoles !== undefined &&
    (!Array.isArray(requiredRoles) ||
      !requiredRoles.every(isRole) ||
      !requiredRoles.some((role) => admin.can(role)))
  )
    return false
  return true
}
