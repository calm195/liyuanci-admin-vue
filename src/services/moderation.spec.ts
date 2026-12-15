import { describe, expect, it } from 'vitest'
import { parseModerationCase, parseModerationOutcome, parseModerationPage } from './moderation'
import { businessOutcomes } from '@/types/moderation'

describe('T017 内容审核协议解析', () => {
  it('队列保留案件和正文版本及类型，不保留正文与身份', () => {
    const page = parseModerationPage({
      items: [
        {
          id: 'case',
          version: 3,
          content_version: 7,
          kind: 'message',
          status: 'human_required',
          body: '不在列表展示',
          name: '不能保留',
        },
      ],
      next_cursor: 'opaque',
    })
    expect(page).toEqual({
      items: [
        { id: 'case', version: 3, content_version: 7, kind: 'message', status: 'human_required' },
      ],
      next_cursor: 'opaque',
    })
  })
  it('详情保留精确正文与涉校提示，不泄漏额外字段', () => {
    expect(
      parseModerationCase({
        id: 'case',
        version: 3,
        content_version: 7,
        status: 'human_required',
        body: '案件原文',
        school_related: true,
        private: '不可见',
      }),
    ).toEqual({
      id: 'case',
      version: 3,
      content_version: 7,
      status: 'human_required',
      body: '案件原文',
      school_related: true,
    })
  })
  it('审核详情保留同版本标题和自定义报答', () => {
    expect(
      parseModerationCase({
        id: 'case',
        version: 3,
        content_version: 7,
        status: 'human_required',
        body: '正文',
        title: '标题',
        reward_text: '一杯奶茶',
      }),
    ).toMatchObject({ title: '标题', reward_text: '一杯奶茶' })
  })
  it.each(businessOutcomes)('内容通过独立消费业务结果%s，不推断已公开', (business_outcome) => {
    expect(
      parseModerationOutcome({ content_decision: 'approved', business_outcome, version: 4 }),
    ).toEqual({ content_decision: 'approved', business_outcome, version: 4 })
  })
  it('拒绝畸形边界、未知判定及业务结果', () => {
    expect(() => parseModerationCase({})).toThrow()
    expect(() =>
      parseModerationOutcome({
        content_decision: 'approved',
        business_outcome: 'unknown',
        version: 1,
      }),
    ).toThrow()
    expect(() => parseModerationPage({ items: [], next_cursor: 5 })).toThrow()
  })
})

it('拒绝不安全图片地址并保留同版本合法图片', () => {
  const detail = {
    id: 'case',
    version: 1,
    content_version: 2,
    status: 'human_required',
    body: '图文',
  }
  expect(() =>
    parseModerationCase({
      ...detail,
      images: [{ id: 'image', url: 'javascript:alert(1)', position: 0, scan_state: 'approved' }],
    }),
  ).toThrow()
  expect(
    parseModerationCase({
      ...detail,
      images: [
        { id: 'image', url: '/api/v1/wishes/w/images/i', position: 0, scan_state: 'approved' },
      ],
    }).images,
  ).toHaveLength(1)
  expect(() =>
    parseModerationCase({
      ...detail,
      images: [
        { id: 'fourth', url: '/api/v1/wish-images/fourth', position: 3, scan_state: 'approved' },
      ],
    }),
  ).toThrow()
})

describe('心愿评论署名审核', () => {
  const detail = {
    id: 'comment',
    kind: 'wish_comment',
    version: 2,
    content_version: 3,
    status: 'human_required',
    body: '合成评论',
    requires_nickname_review: true,
    processing_status: 'ready',
    nickname_result: 'masked',
    profile_nickname: '🌊[已替换]的猫',
    candidate_token: '同版候选',
  }
  it.each(['masked', 'unchanged'])('仅接收核对完成的候选 %s', (result) => {
    expect(parseModerationCase({ ...detail, nickname_result: result }).commentReview).toEqual({
      state: result,
      nickname: detail.profile_nickname,
      token: detail.candidate_token,
    })
  })
  it.each([
    { candidate_token: '' },
    { processing_status: 'unavailable' },
    { requires_nickname_review: false },
    { nickname_result: 'absent' },
    { profile_nickname: '  ' },
    { profile_nickname: '鱼'.repeat(41) },
  ])('缺失或矛盾依据不泄露署名 %#', (changes) => {
    const parsed = parseModerationCase({ ...detail, ...changes })
    expect(parsed.commentReview).toEqual({ state: 'blocked' })
    expect(JSON.stringify(parsed)).not.toContain('已替换')
  })
  it('旧包遗漏结论不能当作无昵称，只有明确无需审核时才沿用原决定', () => {
    const base = {
      id: 'comment',
      kind: 'wish_comment',
      version: 1,
      content_version: 1,
      status: 'human_required',
      body: '匿名',
    }
    expect(parseModerationCase(base).commentReview).toEqual({ state: 'blocked' })
    expect(
      parseModerationCase({
        ...base,
        requires_nickname_review: false,
        processing_status: 'ready',
        nickname_result: 'absent',
      }).commentReview,
    ).toEqual({ state: 'absent' })
    expect(() => parseModerationCase({ ...detail, kind: 'message' })).toThrow()
  })
})
