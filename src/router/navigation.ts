import type { RouteLocationNormalizedLoaded } from 'vue-router'

type Entry = [path: string, title: string, parent?: string]
type Group = [title: string, entries: Entry[]]

export const taskBoxGroup = '任务盒'
export const taskBoxPages = {
  events: { path: '/task-box/events', title: '活动列表', permission: 'task_box_configuration' },
  history: { path: '/task-box/history', title: '操作历史', permission: 'task_box_history' },
  wishes: { path: '/task-box/wishes', title: '关联心愿盒', permission: 'task_box_history' },
  reviews: { path: '/task-box/reviews', title: '任务盒审核', role: 'review_operator' },
} as const

// 登录后只恢复站内审核页，重新经过路由鉴权。
export function reviewReturnPath(value: unknown) {
  return typeof value === 'string' &&
    (value === taskBoxPages.reviews.path || value.startsWith(taskBoxPages.reviews.path + '?'))
    ? value
    : '/'
}

// 地址保持稳定，分组只负责显示。授权由路由注册表与后台分别核对。
export const sections: Group[] = [
  [
    '用户管理',
    [
      ['/users', '用户列表'],
      ['/identity', '身份审核'],
      ['/random-profiles', '头像列表', '随机资料'],
      ['/random-profiles/nicknames', '昵称配置', '随机资料'],
      ['/feedback', '反馈建议'],
      ['/users/receipt', '注销回执查询'],
    ],
  ],
  [
    '包分配',
    [
      ['/matchmaking', '活动列表'],
      ['/matchmaking/task-library', '每日任务库'],
      ['/matchmaking/traits', '特质标签图云'],
    ],
  ],
  [taskBoxGroup, Object.values(taskBoxPages).map(({ path, title }) => [path, title])],
  [
    '学习平台',
    [
      ['/learning/courses', '课程列表'],
      ['/learning/teachers', '学院老师'],
      ['/learning/offerings', '任课关系'],
      ['/learning/topics', '专题入口'],
      ['/learning/applications', '课程信息补充审核'],
      ['/learning/comment-reviews', '课程评论复核'],
    ],
  ],
  [
    '资料管理',
    [
      ['/resources', '资料列表'],
      ['/resource-categories', '分类管理'],
      ['/learning/shortcuts', '专题入口'],
    ],
  ],
  [
    '心愿管理',
    [
      ['/content/wishes', '心愿列表'],
      ['/content/stories', '还愿故事'],
      ['/moderation', '审核管理'],
    ],
  ],
  [
    '悄悄话管理',
    [
      ['/content/whispers', '悄悄话列表'],
      ['/whispers/reviews', '审核管理'],
    ],
  ],
  [
    '攻略管理',
    [
      ['/guides/governance', '攻略列表'],
      ['/guides/recommendations', '首页推荐列表'],
      ['/guides/reviews', '审核管理'],
    ],
  ],
  [
    '活动管理',
    [
      ['/operations/events', '活动列表'],
      ['/operations/submissions', '活动投稿'],
      ['/operations/banner-assets', '素材管理'],
      ['/operations/home-hero', '轮播配置'],
      ['/operations/share-config', '分享配置'],
    ],
  ],
  [
    '安全管理',
    [
      ['/wordlists', '敏感词库'],
      ['/safety/reports', '举报列表', '举报管理'],
      ['/report-types', '举报类型', '举报管理'],
      ['/safety/appeals', '申诉管理'],
      ['/care-resources', '关怀援助配置'],
      ['/crisis', '危机处置'],
    ],
  ],
  [
    '系统管理',
    [
      ['/content-publishing-policy', '认证限制配置'],
      ['/module-guide', '模块使用说明'],
      ['/accounts', '后台账号管理'],
      ['/dictionaries', '展示字典'],
    ],
  ],
]
export function destination(route: RouteLocationNormalizedLoaded) {
  const path = route.path
  if (path === '/moderation' && route.query['source'] === 'learning-comments')
    return '/learning/courses'
  if (path.startsWith('/wordlists/')) return '/wordlists'
  if (path === '/operations/home-banners') return '/operations/home-hero'
  if (path === '/whispers/reports') return '/safety/reports'
  if (
    ['/crisis/cleanup', '/whispers/crises', '/whispers/evidence', '/evidence-deletion'].includes(
      path,
    )
  )
    return '/crisis'
  return path
}
export function pageInfo(route: RouteLocationNormalizedLoaded) {
  const path = destination(route)
  for (const [group, entries] of sections) {
    const item = entries.find(([url]) => url === path)
    if (item) return { group, title: item[1], parent: item[2], path }
  }
  const { title, group } = route.meta
  return {
    group: typeof group === 'string' && group !== '总览' && route.path !== '/password' ? group : '',
    title:
      route.path === '/password' ? '更改密码' : typeof title === 'string' ? title : '页面不存在',
    path,
    parent: undefined,
  }
}
