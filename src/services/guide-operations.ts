import {
  bool,
  command,
  count,
  dateTime,
  nonempty,
  object,
  oneOf,
  pageOf,
  pagePath,
  segment,
  text,
  version,
} from './community-boundary'
import { createContentRequest } from './content-request'
import { guideSnapshot } from './guide-snapshot'
import { InvalidOperationReceipt } from './operation-result'

export { categoryNames } from './guide-snapshot'
export const reviewStates = ['pending', 'approved', 'rejected', 'withdrawn', 'closed'] as const
export const reviewStateNames = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已驳回',
  withdrawn: '已撤回',
  closed: '已关闭',
}
export type ReviewState = (typeof reviewStates)[number]
export type GuideDecision = 'approve' | 'reject'

/** 与攻略审核服务的 strings.TrimSpace 一致，含 U+0085，保留 U+FEFF。 */
export function normalizeGuideDecisionReason(value: string) {
  return value.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
}

function author(value: unknown) {
  return nonempty(object(value)['label'])
}

function review(value: unknown) {
  const row = object(value)
  return {
    id: nonempty(row['id']),
    guideId: nonempty(row['guide_id']),
    version: version(row['version']),
    status: oneOf(row['status'], reviewStates),
    automatic: 'automatic' in row ? bool(row['automatic']) : false,
    submittedAt: dateTime(row['submitted_at']),
    title: nonempty(row['title']),
    author: author(row['author']),
  }
}

function comparison(value: unknown) {
  const row = object(value)
  const task = review(row)
  const submission = guideSnapshot(row['submission'])
  if (submission.scope.type !== 'review' || submission.scope.attemptId !== task.id)
    throw new InvalidOperationReceipt('送审快照与当前审核任务不匹配')
  return {
    ...task,
    submission,
    released: row['public'] === null ? null : guideSnapshot(row['public']),
    rejectionReason: row['rejection_reason'] === undefined ? '' : text(row['rejection_reason']),
  }
}

function comment(value: unknown) {
  const row = object(value)
  return {
    id: nonempty(row['id']),
    guideId: nonempty(row['guide_id']),
    guideTitle: nonempty(row['guide_title']),
    version: version(row['version']),
    status: text(row['status']),
    body: text(row['body']),
    author: author(row['author']),
    submittedAt: dateTime(row['submitted_at']),
    hidden: row['hidden'] == null ? undefined : bool(row['hidden']),
    rootId: row['root_id'] == null ? null : nonempty(row['root_id']),
  }
}

function governanceEntry(value: unknown) {
  const row = object(value)
  return {
    id: nonempty(row['id']),
    title: nonempty(row['title']),
    version: version(row['version']),
    hidden: bool(row['hidden']),
    firstPublishedAt:
      row['first_published_at'] == null ? null : dateTime(row['first_published_at']),
  }
}

function governanceDetail(value: unknown) {
  const row = object(value)
  const entry = governanceEntry(row)
  return { ...entry, snapshot: guideSnapshot(row, entry.id) }
}

function recommendation(value: unknown) {
  const row = object(value)
  return {
    id: nonempty(row['id']),
    title: nonempty(row['title']),
    version: version(row['version']),
    recommended: bool(row['recommended']),
    category: nonempty(row['category']),
    rank: version(row['rank']),
    onHome: bool(row['on_home']),
    interactionHeat: count(row['interaction_heat']),
    bonus: count(row['recommendation_bonus']),
    total: count(row['total_heat']),
    firstPublishedAt: dateTime(row['first_published_at']),
  }
}

export type GuideReview = ReturnType<typeof review>
export type GuideComparison = ReturnType<typeof comparison>
export type GuideComment = ReturnType<typeof comment>
export type GuideGovernanceEntry = ReturnType<typeof governanceEntry>
export type GuideGovernanceDetail = ReturnType<typeof governanceDetail>
export type GuideRecommendation = ReturnType<typeof recommendation>
export type GuideRecommendationScope = 'all' | 'home' | 'recommended' | 'available'
export type GuideRecommendationFilters = {
  keyword: string
  category: string
  scope: GuideRecommendationScope
}

export function createGuideOperationsClient(token: string, allowed: () => boolean) {
  const request = createContentRequest(token, allowed, globalThis.fetch)
  async function write(
    path: string,
    method: 'POST' | 'PUT',
    input: object,
    key: string,
    signal: AbortSignal,
  ) {
    return object(await request(path, signal, command(method, input, key)))
  }

  return {
    async reviews(cursor: string | null, status: ReviewState | 'all', signal: AbortSignal) {
      return pageOf(await request(pagePath('guide-reviews', cursor, { status }), signal), review)
    },
    async review(item: Pick<GuideReview, 'id' | 'guideId'>, signal: AbortSignal) {
      const result = comparison(await request(`guide-reviews/${segment(item.id)}`, signal))
      if (result.id !== item.id || result.guideId !== item.guideId)
        throw new InvalidOperationReceipt('审核任务与当前攻略不匹配')
      return result
    },
    async decide(
      selection:
        | { type: 'guide'; item: Pick<GuideReview, 'id' | 'guideId' | 'version'> }
        | { type: 'comment'; item: Pick<GuideComment, 'id' | 'version'> },
      decision: GuideDecision,
      reason: string,
      key: string,
      signal: AbortSignal,
    ) {
      const { item } = selection
      const path = selection.type === 'guide' ? 'guide-reviews' : 'guide-comment-reviews'
      const result = await write(
        `${path}/${segment(item.id)}/decision`,
        'POST',
        { decision, reason, expected_version: item.version },
        key,
        signal,
      )
      if (selection.type === 'comment') return
      const receipt = comparison(result)
      if (
        receipt.id !== item.id ||
        receipt.guideId !== selection.item.guideId ||
        receipt.version !== item.version + 1 ||
        receipt.automatic ||
        receipt.submission.blocks === null ||
        !receipt.submission.validImages ||
        (receipt.released !== null &&
          (receipt.released.blocks === null || !receipt.released.validImages)) ||
        receipt.status !== (decision === 'approve' ? 'approved' : 'rejected') ||
        (decision === 'reject' && receipt.rejectionReason !== normalizeGuideDecisionReason(reason))
      )
        throw new InvalidOperationReceipt('审核回执与原决定不一致')
    },
    async commentReviews(cursor: string | null, status: ReviewState | 'all', signal: AbortSignal) {
      return pageOf(
        await request(pagePath('guide-comment-reviews', cursor, { status }), signal),
        comment,
      )
    },
    async governance(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('guide-governance', cursor), signal), governanceEntry)
    },
    async governanceDetail(id: string, signal: AbortSignal) {
      const result = governanceDetail(await request(`guide-governance/${segment(id)}`, signal))
      if (result.id !== id) throw new Error('攻略管理详情与当前攻略不匹配')
      return result
    },
    async commentGovernance(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('guide-comment-governance', cursor), signal), comment)
    },
    setVisibility(
      type: 'guide' | 'comment',
      item: { id: string; version: number; hidden: boolean },
      reason: string,
      key: string,
      signal: AbortSignal,
    ) {
      const path = type === 'guide' ? 'guide-governance' : 'guide-comment-governance'
      return write(
        `${path}/${segment(item.id)}/visibility`,
        'PUT',
        { hidden: !item.hidden, reason, expected_version: item.version },
        key,
        signal,
      )
    },
    async recommendations(
      cursor: string | null,
      filters: GuideRecommendationFilters,
      signal: AbortSignal,
    ) {
      const query: Record<string, string> = { scope: filters.scope }
      if (filters.keyword) query['keyword'] = filters.keyword
      if (filters.category) query['category'] = filters.category
      const value = object(await request(pagePath('guide-recommendations', cursor, query), signal))
      return {
        ...pageOf(value, recommendation),
        displayCount: count(value['display_count']),
        configVersion: version(value['config_version']),
      }
    },
    async recommend(item: GuideRecommendation, key: string, signal: AbortSignal) {
      const row = await write(
        `guide-recommendations/${segment(item.id)}`,
        'PUT',
        { recommended: !item.recommended, expected_version: item.version },
        key,
        signal,
      )
      if (nonempty(row['id']) !== item.id) throw new Error('推荐结果与当前攻略不匹配')
      return { recommended: bool(row['recommended']) }
    },
    async configureRecommendations(
      displayCount: number,
      configVersion: number,
      key: string,
      signal: AbortSignal,
    ) {
      const row = await write(
        'guide-recommendations',
        'PUT',
        { display_count: displayCount, expected_version: configVersion },
        key,
        signal,
      )
      return {
        displayCount: count(row['display_count']),
        configVersion: version(row['config_version']),
      }
    },
  }
}
