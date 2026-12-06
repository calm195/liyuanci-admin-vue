import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import PublicationDetail from './PublicationDetail.vue'
import type { ContentDetail } from '@/services/content-management'

function sample(overrides: Partial<ContentDetail> = {}): ContentDetail {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    title: '合成公开内容',
    state: 'published',
    createdAt: '2026-11-16T00:00:00Z',
    publishedAt: null,
    expiresAt: null,
    matchedAt: null,
    requester: '',
    helper: '',
    original: { author: '小鲤鱼', body: '合成正文', notice: '' },
    story: null,
    comments: [{ author: '小鲤鱼', body: '另一位匿名用户的回复', notice: '' }],
    commentsMore: false,
    exportable: false,
    stats: {
      supportCount: undefined,
      hugCount: undefined,
      applicationCount: undefined,
      commentCount: undefined,
      viewCount: undefined,
    },
    supportCount: undefined,
    hugCount: undefined,
    applicationCount: undefined,
    commentCount: undefined,
    viewCount: undefined,
    ...overrides,
  }
}
function render(detail: ContentDetail, wishes: boolean) {
  return mount(PublicationDetail, {
    props: { detail, wishes, stateLabel: '已公开', commentsPage: 0, busy: false },
  })
}
describe('公开详情统计与匿名上下文', () => {
  it('原帖只使用公开署名，缺少公开署名时保持匿名', async () => {
    const requester = '运营筛选用昵称'
    const original = { author: '', body: '公开正文', notice: '' }
    const view = render(sample({ requester, original }), true)
    expect(view.get('.publication-overview').text()).toContain('匿名内容')
    expect(view.text()).not.toContain(requester)
    await view.setProps({
      detail: sample({ requester, original: { ...original, author: '公开署名' } }),
    })
    expect(view.get('.publication-overview').text()).toContain('公开署名')
    await view.setProps({ detail: sample({ requester, original: null }) })
    expect(view.text()).not.toContain(requester)
    view.unmount()
  })
  it('分别在原帖与还愿正文下方展示该版本的公开话题', () => {
    const original = { author: '甲', body: '原帖正文', notice: '', topics: ['＃校园'] }
    const story = { author: '乙', body: '故事正文', notice: '', topics: ['＃校园', '#周末'] }
    const view = render(sample({ original, story }), true)
    expect(view.get('[aria-label="原帖话题"]').text()).toBe('＃校园')
    expect(
      view
        .get('[aria-label="还愿话题"]')
        .findAll('li')
        .map((item) => item.text()),
    ).toEqual(story.topics)
    expect(view.findAll('.publication-body').map((item) => item.text())).toContain(original.body)
    view.unmount()
  })
  it('公开预览刷新后按原文、还愿、评论各自版本显示服务端提示', async () => {
    const original = { author: '甲', body: '原帖中的“未经证实”是作者原文', notice: '未经证实' }
    const story = { author: '乙', body: '还愿原文', notice: '未经证实' }
    const comment = { author: '丙', body: '回复原文', notice: '未经证实' }
    const view = render(sample({ original, story, comments: [comment] }), true)
    expect(view.findAll('.banner').map((item) => item.text())).toEqual([
      '未经证实',
      '未经证实',
      '未经证实',
    ])
    await view.setProps({
      detail: sample({
        original: { ...original, notice: '' },
        story: { ...story, notice: '' },
        comments: [
          { ...comment, notice: '' },
          { ...comment, body: '另一版本的回复' },
        ],
      }),
    })
    expect(view.findAll('.banner').map((item) => item.text())).toEqual(['未经证实'])
    expect(view.get('.publication-comments li:last-child .banner').text()).toBe('未经证实')
    expect(view.get('.publication-body').text()).toBe(original.body)
    view.unmount()
  })
  it('悄悄话仅显示抱抱、评论和浏览，即使旧解析值含应愿零也不渲染', () => {
    const view = render(
      sample({ hugCount: 1, applicationCount: 0, supportCount: 0, commentCount: 0, viewCount: 0 }),
      false,
    )
    expect(view.findAll('.publication-stats span').map((item) => item.text())).toEqual([
      '抱抱',
      '评论',
      '浏览',
    ])
    expect(view.findAll('.publication-stats strong').map((item) => item.text())).toEqual([
      '1',
      '0',
      '0',
    ])
    expect(view.text()).not.toContain('应愿')
    view.unmount()
  })
  it('心愿保留真实应愿零，缺失计数隐藏，不显示抱抱', () => {
    const view = render(sample({ supportCount: 2, applicationCount: 0, hugCount: 7 }), true)
    expect(view.findAll('.publication-stats span').map((item) => item.text())).toEqual([
      '支持',
      '应愿',
    ])
    expect(view.findAll('.publication-stats strong').map((item) => item.text())).toEqual(['2', '0'])
    view.unmount()
  })
  it('相同昵称或匿名标签不推断帖主，作者补充只依据服务端kind', () => {
    const view = render(
      sample({
        comments: [
          { author: '小鲤鱼', body: '匿名评论', notice: '' },
          { author: '小鲤鱼', body: '合成补充', notice: '', kind: 'author_supplement' },
        ],
      }),
      false,
    )
    expect(view.text()).not.toContain('帖主')
    expect(
      view.findAll('.publication-comment-heading .experience-badge').map((item) => item.text()),
    ).toEqual(['作者补充'])
    view.unmount()
  })
})
