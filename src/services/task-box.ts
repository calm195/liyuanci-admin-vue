import {
  bool,
  command,
  count,
  dateTime,
  listOf,
  nonempty,
  object,
  oneOf,
  segment,
  text,
  version,
} from './community-boundary'
import { createContentRequest } from './content-request'
import type { ContentImage } from './content-images'
import { parseNumberedPage } from './numbered-page'
import { InvalidOperationReceipt } from './operation-result'
import {
  taskBoxHeaders,
  taskBoxReadHeaders,
  readVersionHeader,
  TaskBoxReadVersionError,
} from './task-box-version'

export const phases = ['draft', 'scheduled', 'collecting', 'paused', 'open', 'closed'] as const
export type Phase = (typeof phases)[number]
export const phaseLabels: Record<Phase, string> = {
  draft: '未启用',
  scheduled: '已预约',
  collecting: '收集中',
  paused: '已停收',
  open: '已开盒',
  closed: '已开盒',
}
export const reviewTypes = ['task', 'feedback', 'reply', 'report'] as const
export const reviewStatuses = ['pending', 'approved', 'rejected', 'removed'] as const
export type ReviewType = (typeof reviewTypes)[number]
export type ReviewStatus = (typeof reviewStatuses)[number]
export type Decision = 'approve' | 'reject' | 'remove'
export const typeLabels: Record<ReviewType, string> = {
  task: '任务',
  feedback: '完成反馈',
  reply: '任务回复',
  report: '关联举报',
}
export const statusLabels: Record<ReviewStatus, string> = {
  pending: '待处理',
  approved: '已通过',
  rejected: '已驳回',
  removed: '已下架',
}
export const pageSize = 10
export interface EventInput {
  name: string
  description: string
  category: string
  tag: string
  kinds: string[]
  starts_at: string
  opens_at: string
}
export type BoxEvent = ReturnType<typeof parseEvent>
export type Review = ReturnType<typeof parseReview>
export type HistoryPage = ReturnType<typeof parseHistory>
export type HistoryWish = HistoryPage['items'][number]
export function isRevealed(event: Pick<BoxEvent, 'phase'>) {
  return event.phase === 'open' || event.phase === 'closed'
}
function invalid(): never {
  throw new InvalidOperationReceipt('任务盒响应不匹配，请重新核实')
}
function id(value: unknown) {
  return segment(nonempty(value))
}
function boxTime(value: unknown) {
  const time = dateTime(value)
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(time)) invalid()
  return time
}
function configuration(row: Record<string, unknown>): EventInput {
  const kinds = listOf(row['kinds'], nonempty)
  const starts_at = boxTime(row['starts_at'])
  const opens_at = boxTime(row['opens_at'])
  const name = nonempty(row['name'])
  const category = nonempty(row['category'])
  const tag = nonempty(row['tag'])
  const description = text(row['description'])
  if (
    Date.parse(starts_at) >= Date.parse(opens_at) ||
    !kinds.length ||
    kinds.length > 50 ||
    new Set(kinds).size !== kinds.length ||
    kinds.some((k) => k.trim() !== k || [...k].length > 40) ||
    [...name].length > 80 ||
    [...description].length > 2000 ||
    [...category].length > 40 ||
    !/^[#＃]?[\p{L}\p{N}_]{1,20}$/u.test(tag)
  )
    invalid()
  return { name, category, tag, description, kinds, starts_at, opens_at }
}
function sameConfiguration(input: EventInput, event: BoxEvent) {
  return (
    input.name === event.name &&
    input.description === event.description &&
    input.category === event.category &&
    input.tag === event.tag &&
    Date.parse(input.starts_at) === Date.parse(event.starts_at) &&
    Date.parse(input.opens_at) === Date.parse(event.opens_at) &&
    event.kinds.length === input.kinds.length &&
    input.kinds.every((kind, index) => kind === event.kinds[index])
  )
}
function parseEvent(value: unknown) {
  const row = object(value)
  const phase = oneOf(row['phase'], phases)
  const enabled = bool(row['enabled'])
  const config = configuration(row)
  const { starts_at, opens_at } = config
  const server_time = boxTime(row['server_time'])
  const now = Date.parse(server_time)
  const started = now >= Date.parse(starts_at)
  const opened = now >= Date.parse(opens_at)
  if (
    enabled !== ['scheduled', 'collecting', 'open'].includes(phase) ||
    (phase === 'scheduled' && started) ||
    (['collecting', 'paused'].includes(phase) && (!started || opened)) ||
    (['open', 'closed'].includes(phase) && !opened)
  )
    invalid()
  return {
    id: id(row['id']),
    ...config,
    version: version(row['version']),
    phase,
    enabled,
    server_time,
  }
}
function parseImages(value: unknown, feedbackId: string, feedbackVersion: number): ContentImage[] {
  const ids = listOf(value ?? [], id)
  if (ids.length > 3 || new Set(ids).size !== ids.length) invalid()
  return ids.map((imageId, position) => ({
    id: imageId,
    url:
      '/api/v1/task-box-feedback-images/' +
      imageId +
      '?feedback_id=' +
      feedbackId +
      '&expected_version=' +
      feedbackVersion,
    position,
    scan_state: '反馈配图',
  }))
}
function parsePage<T extends { id: string }>(
  data: Record<string, unknown>,
  page: number,
  parse: (value: unknown) => T,
) {
  const items = listOf(data['items'], parse)
  const meta = parseNumberedPage(data, items.length, null, 100)
  if (
    meta.page !== page ||
    meta.page_size !== pageSize ||
    meta.total === undefined ||
    new Set(items.map((i) => i.id)).size !== items.length
  )
    invalid()
  return { items, page, total: meta.total }
}
function parseDiscussion(value: unknown) {
  const row = object(value)
  if (row['status'] !== undefined && row['status'] !== 'approved') invalid()
  return {
    id: id(row['id']),
    body: nonempty(row['body']),
    taskId: row['task_id'] ? id(row['task_id']) : '',
  }
}
function parseTask(value: unknown) {
  const row = object(value)
  const fb = row['feedback'] ? object(row['feedback']) : null
  if (row['status'] !== 'approved') invalid()
  if (fb && (fb['status'] !== 'approved' || !Array.isArray(fb['image_ids']))) invalid()
  return {
    id: id(row['id']),
    version: version(row['version']),
    body: nonempty(row['body']),
    kind: nonempty(row['kind']),
    label: text(row['label'] ?? ''),
    replies: listOf(row['replies'] ?? [], (entry) => {
      if (object(entry)['status'] !== 'approved') invalid()
      return parseDiscussion(entry)
    }),
    feedback: fb
      ? {
          id: id(fb['id']),
          body: nonempty(fb['body']),
          images: parseImages(fb['image_ids'], id(fb['id']), version(fb['version'])),
        }
      : null,
  }
}
function parseHistory(data: Record<string, unknown>, page: number, eventId: string) {
  const event = parseEvent(data['event'])
  if (event.id !== eventId) invalid()
  const revealed = isRevealed(event)
  const logs = listOf(data['logs'] ?? [], (value) => {
    const row = object(value)
    return {
      action: oneOf(row['action'], ['create', 'update', 'toggle', 'enable', 'disable'] as const),
      enabled: row['enabled'] === undefined ? undefined : bool(row['enabled']),
      config: row['name'] === undefined ? null : configuration(row),
      version: version(row['version']),
      createdAt: dateTime(row['created_at']),
    }
  })
  const wishes = parsePage(data, page, (value) => {
    const row = object(value)
    const tasks = revealed ? listOf(row['tasks'] ?? [], parseTask) : []
    if (
      row['event_id'] !== event.id ||
      (row['wish_id'] !== undefined && row['wish_id'] !== row['id']) ||
      (row['phase'] !== undefined && row['phase'] !== event.phase) ||
      (row['opens_at'] !== undefined &&
        Date.parse(boxTime(row['opens_at'])) !== Date.parse(event.opens_at)) ||
      new Set(tasks.map((t) => t.id)).size !== tasks.length
    )
      invalid()
    const comments = revealed
      ? listOf(row['comments'] ?? [], parseDiscussion).filter((item) => !item.taskId)
      : []
    return {
      id: id(row['id']),
      title: nonempty(row['title']),
      owner: text(row['owner_label'] ?? '').trim() || '匿名愿主',
      body: text(row['body'] ?? ''),
      tasks,
      comments,
    }
  })
  return { ...wishes, event, logs }
}
export type LinkedFilters = { q: string; completion: '' | 'done' | 'todo' }
export type LinkedDetail = ReturnType<typeof parseLinkedDetail>
export type LinkedTask = ReturnType<typeof parseLinkedTask>
export type LinkedComment = ReturnType<typeof parseLinkedComment>
export type LinkedReply = ReturnType<typeof parseLinkedReply>
export type LinkedPage<T> = { items: T[]; page: number; total: number }
export type LinkedList = LinkedPage<ReturnType<typeof parseLinkedSummary>> & {
  phase: Phase
  eventName: string
  opensAt: string
}

function optionalCount(value: unknown) {
  return value === undefined ? undefined : count(value)
}

function parseLinkedSummary(value: unknown, eventId: string, phase: Phase) {
  const row = object(value)
  if (
    (row['event_id'] !== undefined && row['event_id'] !== eventId) ||
    (row['phase'] !== undefined && row['phase'] !== phase)
  )
    invalid()
  const tasks = optionalCount(row['task_count'])
  const comments = optionalCount(row['comment_count'])
  if (!isRevealed({ phase }) && comments !== undefined) invalid()
  if (comments !== undefined && tasks !== undefined && comments < tasks) invalid()
  return {
    id: id(row['wish_id']),
    title: nonempty(row['title']),
    owner: nonempty(row['owner_label']),
    tasks,
    comments,
  }
}
function parseLinkedDetail(value: unknown, eventId: string, wishId: string) {
  const row = object(value)
  const phase = oneOf(row['phase'], phases)
  if (row['event_id'] !== eventId || row['wish_id'] !== wishId) invalid()
  const summary = parseLinkedSummary(row, eventId, phase)
  const completed = optionalCount(row['completed_count'])
  if (
    completed !== undefined &&
    (!isRevealed({ phase }) || (summary.tasks !== undefined && completed > summary.tasks))
  )
    invalid()
  return {
    ...summary,
    phase,
    completed,
    version: version(row['version']),
    body: nonempty(row['body']),
    opensAt: boxTime(row['opens_at']),
  }
}
function parseLinkedTask(value: unknown) {
  const row = object(value)
  const replyCount = count(row['reply_count'])
  if (row['type'] !== undefined && row['type'] !== 'task') invalid()
  if (row['status'] === 'withdrawn') {
    if (!replyCount) invalid()
    return {
      id: id(row['id']),
      version: version(row['version']),
      replyCount,
      withdrawn: true as const,
    }
  }
  return { ...parseTask(row), replyCount, withdrawn: false as const }
}
function parseLinkedReply(value: unknown, taskId: string) {
  const row = object(value)
  if (
    row['status'] !== 'approved' ||
    (row['task_id'] && row['task_id'] !== taskId) ||
    (row['type'] !== undefined && row['type'] !== 'reply')
  )
    invalid()
  return { id: id(row['id']), body: nonempty(row['body']), label: text(row['label'] ?? '') }
}
function parseLinkedComment(value: unknown) {
  const row = object(value)
  const withdrawn = row['status'] === 'withdrawn'
  if (!withdrawn && row['status'] !== undefined && row['status'] !== 'approved') invalid()
  return {
    id: id(row['id']),
    kind: oneOf(row['kind'], ['comment', 'author_supplement'] as const),
    body: withdrawn ? '' : nonempty(row['body']),
    withdrawn,
    root: row['root_comment_id'] ? id(row['root_comment_id']) : null,
    replyTo: row['reply_to_comment_id'] ? id(row['reply_to_comment_id']) : null,
  }
}

function parseReview(value: unknown) {
  const row = object(value)
  const type = oneOf(row['type'], reviewTypes)
  const status = oneOf(row['status'], reviewStatuses)
  const taskId = row['task_id'] ? id(row['task_id']) : ''
  const taskVersion = taskId ? version(row['task_version']) : null
  const taskBody = text(row['task_body'] ?? '')
  if (type !== 'task' && (!taskId || !taskBody.trim())) invalid()
  if (
    (type === 'feedback' || (type === 'report' && row['target_type'] === 'feedback')) &&
    !Array.isArray(row['image_ids'])
  )
    invalid()
  const preview = row['sealed_preview_version']
  if (preview !== undefined && preview !== 1 && preview !== 0) invalid()
  if (type === 'task' && preview === 1) nonempty(row['label'])
  if (type === 'task') nonempty(row['kind'])
  if (type === 'report') {
    oneOf(row['target_type'], ['task', 'feedback', 'reply'] as const)
    nonempty(row['target_body'])
  }
  const images = parseImages(
    row['image_ids'],
    type === 'report' ? taskId : id(row['id']),
    type === 'report' && taskVersion ? taskVersion : version(row['version']),
  )
  if (
    images.length &&
    type !== 'feedback' &&
    !(type === 'report' && row['target_type'] === 'feedback')
  )
    invalid()
  const imagesUnavailable =
    type === 'feedback' && images.length > 0 && (status === 'rejected' || status === 'removed')
  return {
    id: id(row['id']),
    type,
    preview: preview === 1,
    status,
    version: version(row['version']),
    body: nonempty(row['body']),
    kind: text(row['kind'] ?? ''),
    title: nonempty(row['title']),
    wishId: id(row['wish_id']),
    createdAt: dateTime(row['created_at']),
    eventName: nonempty(row['event_name']),
    opensAt: dateTime(row['opens_at']),
    taskBody,
    taskId,
    taskVersion,
    label: text(row['label'] ?? ''),
    images: imagesUnavailable ? [] : images,
    imagesUnavailable,
    targetType: text(row['target_type'] ?? ''),
    targetBody: text(row['target_body'] ?? ''),
    reason: text(row['reason'] ?? ''),
  }
}
function path(resource: string, page: number, filters: Record<string, string>) {
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize) })
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value)
  return resource + '?' + query.toString()
}
export function createTaskBoxClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = globalThis.fetch,
) {
  const send = createContentRequest(token, allowed, transport)
  const sendRead = createContentRequest(token, allowed, transport, (response) => {
    if (response.headers.get(readVersionHeader) !== taskBoxReadHeaders[readVersionHeader])
      throw new TaskBoxReadVersionError()
  })
  function read(url: string, signal: AbortSignal) {
    return sendRead(url, signal, { headers: taskBoxReadHeaders })
  }
  function request(url: string, signal: AbortSignal, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    for (const [key, value] of Object.entries(taskBoxHeaders)) headers.set(key, value)
    return send(url, signal, { ...init, headers })
  }
  async function readPage(
    resource: string,
    page: number,
    filters: Record<string, string>,
    signal: AbortSignal,
    versioned = false,
  ) {
    const get = versioned ? read : request
    const data = object(await get(path(resource, page, filters), signal))
    const total = data['total']
    // 活动跨期开盒、审核流转或内容下架都可能让当前末页消失。只对合法空页重查同一筛选的首页。
    if (
      page > 1 &&
      data['page'] === page &&
      data['page_size'] === pageSize &&
      typeof total === 'number' &&
      Number.isSafeInteger(total) &&
      total >= 0 &&
      total <= (page - 1) * pageSize &&
      Array.isArray(data['items']) &&
      !data['items'].length
    ) {
      return { data: object(await get(path(resource, 1, filters), signal)), page: 1 }
    }
    return { data, page }
  }
  const events = 'task-box-events',
    reviews = 'task-box-reviews'
  const wishPath = (eventId: string) => events + '/' + segment(eventId) + '/wishes'
  const detailPath = (eventId: string, wishId: string) => wishPath(eventId) + '/' + segment(wishId)
  return {
    async wishes(
      eventId: string,
      page: number,
      filters: LinkedFilters,
      signal: AbortSignal,
    ): Promise<LinkedList> {
      const current = await readPage(wishPath(eventId), page, filters, signal, true)
      const { data } = current
      if (data['event_id'] !== eventId) invalid()
      const phase = oneOf(data['phase'], phases)
      boxTime(data['server_time'])
      if (filters.completion && !isRevealed({ phase })) invalid()
      return {
        ...parsePage(data, current.page, (row) => parseLinkedSummary(row, eventId, phase)),
        phase,
        eventName: data['event_name'] === undefined ? '' : nonempty(data['event_name']),
        opensAt: data['opens_at'] === undefined ? '' : boxTime(data['opens_at']),
      }
    },
    async wish(eventId: string, wishId: string, signal: AbortSignal) {
      return parseLinkedDetail(await read(detailPath(eventId, wishId), signal), eventId, wishId)
    },
    async tasks(eventId: string, wishId: string, page: number, signal: AbortSignal) {
      const current = await readPage(detailPath(eventId, wishId) + '/tasks', page, {}, signal, true)
      return parsePage(current.data, current.page, parseLinkedTask)
    },
    async replies(
      eventId: string,
      wishId: string,
      task: LinkedTask,
      page: number,
      signal: AbortSignal,
    ) {
      const current = await readPage(
        detailPath(eventId, wishId) + '/tasks/' + segment(task.id) + '/replies',
        page,
        { expected_version: String(task.version) },
        signal,
        true,
      )
      return parsePage(current.data, current.page, (row) => parseLinkedReply(row, task.id))
    },
    async comments(eventId: string, wishId: string, page: number, signal: AbortSignal) {
      const current = await readPage(
        detailPath(eventId, wishId) + '/comments',
        page,
        {},
        signal,
        true,
      )
      return parsePage(current.data, current.page, parseLinkedComment)
    },
    async events(page: number, filters: { q: string; phase: Phase | '' }, signal: AbortSignal) {
      const current = await readPage(events, page, filters, signal)
      const result = parsePage(current.data, current.page, parseEvent)
      if (filters.phase && result.items.some((event) => event.phase !== filters.phase)) invalid()
      return result
    },
    async save(input: EventInput, current: BoxEvent | null, key: string, signal: AbortSignal) {
      const body = current ? { ...input, expected_version: current.version } : input
      const event = parseEvent(
        await request(
          current ? events + '/' + segment(current.id) : events,
          signal,
          command(current ? 'PUT' : 'POST', body, key),
        ),
      )
      if (
        current
          ? current.id !== event.id ||
            event.version !== current.version + 1 ||
            event.enabled !== current.enabled
          : event.enabled || event.version !== 1 || event.phase !== 'draft'
      )
        invalid()
      if (!sameConfiguration(input, event)) invalid()
      return event
    },
    async toggle(event: BoxEvent, key: string, signal: AbortSignal) {
      const body = { expected_version: event.version, enabled: !event.enabled }
      const result = parseEvent(
        await request(
          events + '/' + segment(event.id) + '/enabled',
          signal,
          command('PUT', body, key),
        ),
      )
      if (
        result.id !== event.id ||
        result.version !== event.version + 1 ||
        result.enabled !== body.enabled ||
        !sameConfiguration(event, result)
      )
        invalid()
      return result
    },
    async history(
      eventId: string,
      page: number,
      filters: { q: string; completion: '' | 'done' | 'todo' },
      signal: AbortSignal,
    ) {
      const current = await readPage(
        events + '/' + segment(eventId) + '/history',
        page,
        filters,
        signal,
      )
      return parseHistory(current.data, current.page, eventId)
    },
    async reviewCount(type: ReviewType, signal: AbortSignal) {
      const { data } = await readPage(
        reviews,
        1,
        { type, status: 'pending', count_only: '1' },
        signal,
        true,
      )
      const total = data['total']
      if (
        !Array.isArray(data['items']) ||
        data['items'].length ||
        typeof total !== 'number' ||
        !Number.isSafeInteger(total) ||
        total < 0
      )
        invalid()
      return total
    },
    async reviewsPage(
      page: number,
      filters: { type: ReviewType; status: ReviewStatus },
      signal: AbortSignal,
    ) {
      if (filters.type === 'report' && filters.status === 'approved') invalid()
      const current = await readPage(reviews, page, filters, signal, true)
      const result = parsePage(current.data, current.page, parseReview)
      if (result.items.some((row) => row.type !== filters.type || row.status !== filters.status))
        invalid()
      return result
    },
    async decide(
      review: Pick<Review, 'id' | 'type' | 'version'>,
      decision: Decision,
      reason: string,
      key: string,
      signal: AbortSignal,
    ) {
      if (review.type === 'report' && decision === 'approve') invalid()
      const body = { decision, reason, expected_version: review.version }
      const row = object(
        await request(
          reviews + '/' + segment(review.id) + '/decision',
          signal,
          command('POST', body, key),
        ),
      )
      const result = {
        id: id(row['id']),
        type: oneOf(row['type'], reviewTypes),
        status: oneOf(row['status'], ['approved', 'rejected', 'removed'] as const),
        version: version(row['version']),
      }
      const status = { approve: 'approved', reject: 'rejected', remove: 'removed' }
      if (
        result.id !== review.id ||
        result.type !== review.type ||
        result.version !== review.version + 1 ||
        result.status !== status[decision]
      )
        invalid()
      return result
    },
  }
}
