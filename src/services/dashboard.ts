import { ApiError } from './admin'
import { record } from '@/types/admin'

export const dashboardMetrics = {
  registered_users: '注册用户',
  verified_users: '认证用户',
  new_users: '新增用户',
  resources: '资料数目',
  wishes: '心愿数目',
  fulfilled_wishes: '达成愿望数目',
} as const
export type Metric = keyof typeof dashboardMetrics
export type DashboardCounts = Record<Metric, number>
export interface Dashboard {
  range: 'month' | 'year'
  timezone: string
  generated_at: string
  summary: DashboardCounts
  series: (DashboardCounts & { date: string })[]
  history_note: string
}
function counts(value: unknown): DashboardCounts {
  if (!record(value)) throw new Error('统计数据格式不正确')
  const result: DashboardCounts = {
    registered_users: 0,
    verified_users: 0,
    new_users: 0,
    resources: 0,
    wishes: 0,
    fulfilled_wishes: 0,
  }
  for (const key of Object.keys(result) as Metric[]) {
    const count = value[key]
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0)
      throw new Error('统计数量格式不正确')
    result[key] = count
  }
  return result
}
export function parseDashboard(value: unknown): Dashboard {
  if (!record(value) || value['code'] !== 0 || !record(value['data']))
    throw new Error('统计响应格式不正确')
  const data = value['data']
  if (
    (data['range'] !== 'month' && data['range'] !== 'year') ||
    data['timezone'] !== 'Asia/Shanghai' ||
    typeof data['generated_at'] !== 'string' ||
    !Number.isFinite(Date.parse(data['generated_at'])) ||
    typeof data['history_note'] !== 'string' ||
    !Array.isArray(data['series'])
  )
    throw new Error('统计响应字段不完整')
  return {
    range: data['range'],
    timezone: data['timezone'],
    generated_at: data['generated_at'],
    history_note: data['history_note'],
    summary: counts(data['summary']),
    series: data['series'].map((point: unknown) => {
      if (
        !record(point) ||
        typeof point['date'] !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(point['date'])
      )
        throw new Error('统计日期格式不正确')
      return { ...counts(point), date: point['date'] }
    }),
  }
}
/** 仅读取后台聚合统计，不在浏览器拼接用户或审核明细。 */
export async function readDashboard(token: string, range: 'month' | 'year', signal: AbortSignal) {
  const response = await fetch(`/api/v1/admin/dashboard?range=${range}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new ApiError(response.status)
  const result = parseDashboard(await response.json())
  if (result.range !== range) throw new Error('统计时间范围不匹配')
  return result
}

export type HotKind = 'wish' | 'whisper'

export interface HotItem {
  id: string
  title: string
  body: string
  heatScore: number
  supportCount?: number
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function parseHotItems(value: unknown, kind: HotKind): HotItem[] {
  if (!record(value) || value['code'] !== 0 || !record(value['data']))
    throw new Error('热点响应格式不正确')
  const items = value['data']['items']
  if (!Array.isArray(items) || items.length > 10) throw new Error('热点条数不正确')
  return items.map((item: unknown) => {
    if (
      !record(item) ||
      typeof item['id'] !== 'string' ||
      typeof item['title'] !== 'string' ||
      typeof item['body'] !== 'string' ||
      !isCount(item['heat_score'])
    )
      throw new Error('热点字段不完整')
    const supportCount = item['support_count']
    if (kind === 'wish' && !isCount(supportCount)) throw new Error('心愿支持数格式不正确')
    return {
      id: item['id'],
      title: item['title'],
      body: item['body'],
      heatScore: item['heat_score'],
      ...(kind === 'wish' && isCount(supportCount) ? { supportCount } : {}),
    }
  })
}

/** 使用有效后台会话读取公开周榜的运营投影。 */
export async function readHotItems(token: string, kind: HotKind, signal: AbortSignal) {
  const response = await fetch(`/api/v1/admin/content/hot?kind=${kind}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new ApiError(response.status)
  return parseHotItems(await response.json(), kind)
}

export type Period = 'month' | 'year'
export type Overview = ReturnType<typeof parseOverview>
function count(obj: Record<string, unknown>, key: string) {
  const n = obj[key]
  if (!isCount(n)) throw new Error('统计数值异常')
  return n
}
/** 北京时间确定窗口，月度序列固定取月初日期。 */
export function parseOverview(value: unknown, range: Period) {
  if (!record(value) || value['code'] !== 0 || !record(value['data']))
    throw new Error('统计响应异常')
  const data = value['data'],
    generated = data['generated_at'],
    points = data['series'],
    s = data['summary']
  const daily = range === 'month'
  if (
    data['range'] !== range ||
    typeof generated !== 'string' ||
    !/(Z|[+-]\d\d:\d\d)$/.test(generated) ||
    !Number.isFinite(Date.parse(generated)) ||
    !record(s) ||
    !Array.isArray(points) ||
    points.length !== (daily ? 30 : 12)
  )
    throw new Error('统计窗口异常')
  const now = new Date(Date.parse(generated) + 8 * 3600000)
  const series = points.map((p: unknown, i) => {
    const offset = i - points.length + 1
    const date = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth() + (daily ? 0 : offset),
        daily ? now.getUTCDate() + offset : 1,
      ),
    )
      .toISOString()
      .slice(0, 10)
    if (!record(p) || p['date'] !== date) throw new Error('统计日期异常')
    return {
      date,
      users: [count(p, 'new_registered_users'), count(p, 'first_verified_users')],
      content: [
        count(p, 'new_wishes'),
        count(p, 'new_whispers'),
        count(p, 'new_guides'),
        count(p, 'new_resources'),
      ],
    }
  })
  const users = [
    count(s, 'registered_users'),
    count(s, 'verified_users'),
    count(s, 'today_registered_users'),
    count(s, 'today_verified_users'),
  ]
  if (daily && series.at(-1)?.users.some((n, i) => n !== users[i + 2]))
    throw new Error('当日统计不一致')
  return {
    range,
    generated: now.toISOString().slice(0, 19).replace('T', ' '),
    series,
    users,
    content: [count(s, 'wishes'), count(s, 'whispers'), count(s, 'guides'), count(s, 'resources')],
  }
}
export async function readOverview(token: string, range: Period, signal: AbortSignal) {
  const response = await fetch(`/api/v1/admin/dashboard/overview?range=${range}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  })
  if (!response.ok) throw new ApiError(response.status)
  return parseOverview(await response.json(), range)
}
