import { describe, expect, it } from 'vitest'
import { parseDashboard, parseHotItems, parseOverview } from './dashboard'
const counts = {
  registered_users: 5,
  verified_users: 2,
  new_users: 3,
  resources: 0,
  wishes: 4,
  fulfilled_wishes: 1,
}
const sample = {
  code: 0,
  data: {
    range: 'month',
    timezone: 'Asia/Shanghai',
    generated_at: '2026-11-07T12:00:00Z',
    summary: counts,
    series: [{ ...counts, date: '2026-11-07' }],
    history_note: '仅统计保留记录',
  },
}
describe('首页聚合数据边界', () => {
  it('消费真实零值与历史口径，不从曲线推算指标卡', () => {
    const result = parseDashboard({
      ...sample,
      data: { ...sample.data, series: [{ ...counts, new_users: 1, date: '2026-11-07' }] },
    })
    expect(result.summary.new_users).toBe(3)
    expect(result.series[0]?.new_users).toBe(1)
    expect(result.summary.resources).toBe(0)
    expect(result.history_note).toBe('仅统计保留记录')
  })
  it.each([-1, 1.5, '5', null])('拒绝非法计数 %s', (registered_users) => {
    expect(() =>
      parseDashboard({
        ...sample,
        data: { ...sample.data, summary: { ...counts, registered_users } },
      }),
    ).toThrow()
  })
})

describe('首页热点榜单数据边界', () => {
  const item = { id: 'hot-1', title: '合成标题', body: '公开摘要', heat_score: 1 }
  const response = (items: unknown[]) => ({ code: 0, data: { items } })

  it('保留服务端顺序和心愿零支持数', () => {
    const next = { ...item, id: 'hot-2', heat_score: 2 }
    expect(
      parseHotItems(
        response([
          { ...item, support_count: 0 },
          { ...next, support_count: 1 },
        ]),
        'wish',
      ),
    ).toMatchObject([
      { id: 'hot-1', supportCount: 0 },
      { id: 'hot-2', supportCount: 1 },
    ])
  })

  it('悄悄话只投影公开榜单字段', () => {
    expect(parseHotItems(response([{ ...item, identity: '合成身份' }]), 'whisper')).toEqual([
      { id: item.id, title: item.title, body: item.body, heatScore: 1 },
    ])
  })

  it('拒绝超长榜单和缺失的心愿支持数', () => {
    expect(() =>
      parseHotItems(response(Array.from({ length: 11 }, () => item)), 'whisper'),
    ).toThrow()
    expect(() => parseHotItems(response([item]), 'wish')).toThrow()
  })
})

describe('首次公开增量首页', () => {
  function overview(range: 'year' | 'month') {
    const daily = range === 'month'
    const series = Array.from({ length: daily ? 30 : 12 }, (_, i) => ({
      date: new Date(daily ? Date.UTC(2026, 11, i + 3) : Date.UTC(2026, i + 1, 1))
        .toISOString()
        .slice(0, 10),
      new_registered_users: 0,
      first_verified_users: 0,
      new_wishes: 0,
      new_whispers: 0,
      new_guides: 0,
      new_resources: i,
    }))
    return {
      code: 0,
      data: {
        range,
        generated_at: '2026-12-31T16:30:00Z',
        series,
        summary: {
          registered_users: 200,
          verified_users: 100,
          today_registered_users: 0,
          today_verified_users: 0,
          wishes: 1,
          whispers: 2,
          guides: 3,
          resources: 900,
        },
      },
    }
  }
  it.each(['month', 'year'] as const)('按北京时间跨年并独立保留卡片与各期新增 %s', (range) => {
    const data = overview(range)
    const result = parseOverview(data, range)
    expect(result.content).toEqual([1, 2, 3, 900])
    expect(result.generated).toBe('2027-01-01 00:30:00')
    expect(result.series.at(-1)).toEqual({
      date: '2027-01-01',
      users: [0, 0],
      content: [0, 0, 0, range === 'month' ? 29 : 11],
    })
    data.data.series.pop()
    expect(() => parseOverview(data, range)).toThrow()
  })
  it('拒绝错误周期、当日增量冲突、负数与错序', () => {
    const data = overview('month')
    expect(() => parseOverview(data, 'year')).toThrow()
    data.data.summary.today_registered_users = 1
    expect(() => parseOverview(data, 'month')).toThrow('当日统计')
    data.data.summary.today_registered_users = 0
    data.data.summary.wishes = -1
    expect(() => parseOverview(data, 'month')).toThrow('统计数值')
    data.data.series.reverse()
    expect(() => parseOverview(data, 'month')).toThrow('统计日期')
  })
})
