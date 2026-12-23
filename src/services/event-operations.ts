import {
  bool,
  command,
  count,
  dateTime,
  listOf,
  mediaUrl,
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
import { createSessionTransport } from './session-transport'
import { ApiError } from './admin'
import { uploadMedia } from './media-upload'

export const eventModes = ['internal', 'external', 'info'] as const
export const eventModeLabels = {
  internal: '站内投稿',
  external: '外部渠道',
  info: '仅展示说明',
}
export const eventPhases = ['upcoming', 'open', 'closed', 'paused', 'unavailable'] as const
export const eventPhaseLabels = {
  upcoming: '未开始',
  open: '开放中',
  closed: '已截止',
  unavailable: '未开放',
  paused: '暂停收件',
}
export const submissionStatuses = ['pending', 'processing', 'accepted', 'rejected'] as const
export type SubmissionStatus = (typeof submissionStatuses)[number]
export const submissionStatusLabels = {
  pending: '待处理',
  processing: '处理中',
  accepted: '已采纳',
  rejected: '未采纳',
}
export const bannerKinds = ['event', 'article', 'profile'] as const
export const bannerKindLabels = {
  event: '征集活动',
  article: '公众号文章',
  profile: '公众号主页',
}

export interface EventInput {
  title: string
  intro: string
  mode: (typeof eventModes)[number]
  opens_at: string
  closes_at: string
  external_url?: string
  published: boolean
}

export type BannerTarget =
  | { kind: 'event'; event_id: string }
  | { kind: 'article'; article_url: string }
  | { kind: 'profile'; original_id: string }

export interface BannerInput {
  title: string
  image_asset_id: string
  target: BannerTarget
  position: number
  online: boolean
  profile_eligibility_confirmed?: boolean
}

export interface HeroCrop {
  x: number
  y: number
  scale: number
}

export const defaultHeroCrop: Readonly<HeroCrop> = { x: 50, y: 50, scale: 1 }

export type HeroInput =
  | { mode: 'default' }
  | {
      mode: 'custom'
      image_asset_id: string
      kicker: string
      title: string
      subtitle: string
      crop?: HeroCrop
    }

const bannerImagePath = '/api/v1/admin/home/banner-asset-images/'

export function bannerAssetFileError(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type)) return '请选择 JPG 或 PNG 图片。'
  if (file.size <= 2 * 1024 || file.size > 4 * 1024 * 1024)
    return '图片需大于 2 KiB，且不能超过 4 MiB。'
  return ''
}

function previewPath(value: unknown, id: string) {
  const path = nonempty(value)
  if (path !== bannerImagePath + segment(id)) throw new Error('轮播素材预览地址异常')
  return path
}

export function createBannerImageReader(token: string, allowed: () => boolean) {
  const { guard, request } = createSessionTransport(token, allowed, globalThis.fetch)
  return async (path: string, signal: AbortSignal) => {
    if (!path.startsWith(bannerImagePath)) throw new Error('轮播素材预览地址异常')
    previewPath(path, path.slice(bannerImagePath.length))
    const response = await request(path, signal)
    if (!response.ok) throw new ApiError(response.status)
    const blob = await response.blob()
    guard(signal)
    if (
      !['image/jpeg', 'image/png'].includes(blob.type) ||
      !blob.size ||
      blob.size > 4 * 1024 * 1024
    )
      throw new Error('轮播素材格式或大小异常')
    return blob
  }
}

function parseEvent(value: unknown) {
  const row = object(value)
  const mode = oneOf(row['mode'], eventModes)
  return {
    id: nonempty(row['id']),
    title: nonempty(row['title']),
    intro: text(row['intro']),
    mode,
    opensAt: dateTime(row['opens_at']),
    closesAt: dateTime(row['closes_at']),
    externalUrl: mode === 'external' ? text(row['external_url'] ?? '') : '',
    published: bool(row['published']),
    version: version(row['version']),
    phase: oneOf(row['phase'], eventPhases),
  }
}

function parseBannerTarget(value: unknown): BannerTarget {
  const row = object(value)
  const kind = oneOf(row['kind'], bannerKinds)
  if (kind === 'event') return { kind, event_id: nonempty(row['event_id']) }
  if (kind === 'article') return { kind, article_url: nonempty(row['article_url']) }
  return { kind, original_id: nonempty(row['original_id']) }
}

function parseBanner(value: unknown) {
  const row = object(value)
  const imageAssetId = nonempty(row['image_asset_id'])
  return {
    id: nonempty(row['id']),
    title: nonempty(row['title']),
    imageAssetId,
    imageUrl: mediaUrl(row['image_url']),
    previewUrl: row['preview_url'] == null ? '' : previewPath(row['preview_url'], imageAssetId),
    target: parseBannerTarget(row['target']),
    position: count(row['position']),
    online: bool(row['online']),
    version: version(row['version']),
  }
}

function parseAsset(value: unknown) {
  const row = object(value)
  const imageAssetId = nonempty(row['image_asset_id'])
  return {
    id: nonempty(row['asset_id']),
    title: nonempty(row['title']),
    imageAssetId,
    previewUrl: previewPath(row['preview_url'], imageAssetId),
    version: version(row['version']),
    referenceCount: count(row['reference_count']),
    protected: row['protected'] == null ? false : bool(row['protected']),
  }
}

function parseAssetDetail(value: unknown) {
  const row = object(value)
  return {
    ...parseAsset(row),
    versions: listOf(row['versions'] ?? [], (value) => {
      const image = object(value)
      const id = nonempty(image['image_asset_id'])
      return { id, previewUrl: previewPath(image['preview_url'], id) }
    }),
    shareReferences: listOf(row['share_references'] ?? [], (value) => {
      const reference = object(value)
      return {
        kind: oneOf(reference['kind'], ['share_draft', 'share_published'] as const),
        imageAssetId: nonempty(reference['image_asset_id']),
      }
    }),
    references: listOf(row['references'] ?? [], (value) => {
      const reference = object(value)
      const kind = oneOf(reference['kind'], ['banner', 'hero'] as const)
      return {
        kind,
        id: nonempty(reference['id']),
        title: nonempty(reference['title']),
        online: bool(reference['online']),
        imageAssetId: nonempty(reference['image_asset_id']),
      }
    }),
  }
}

function parseHeroCrop(value: unknown): HeroCrop {
  if (value == null) return { ...defaultHeroCrop }
  const { x, y, scale } = object(value)
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof scale !== 'number' ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(scale) ||
    x < 0 ||
    x > 100 ||
    y < 0 ||
    y > 100 ||
    scale < 1 ||
    scale > 3
  ) {
    throw new Error('首图裁切设置异常')
  }
  return { x, y, scale }
}

function parseHero(value: unknown) {
  const row = object(value)
  const mode = oneOf(row['mode'], ['default', 'custom'] as const)
  const revision = version(row['version'])
  if (mode === 'default') {
    const imageAssetId = row['image_asset_id'] ? nonempty(row['image_asset_id']) : ''
    return {
      mode,
      version: revision,
      imageAssetId,
      previewUrl: imageAssetId ? previewPath(row['preview_url'], imageAssetId) : '',
      crop: { ...defaultHeroCrop },
    }
  }
  const imageAssetId = nonempty(row['image_asset_id'])
  return {
    mode,
    version: revision,
    imageAssetId,
    previewUrl: previewPath(row['preview_url'], imageAssetId),
    kicker: text(row['kicker']),
    title: nonempty(row['title']),
    subtitle: text(row['subtitle']),
    crop: parseHeroCrop(row['crop']),
  }
}

function parseHistory(value: unknown) {
  const row = object(value)
  return {
    from: oneOf(row['from_status'], submissionStatuses),
    to: oneOf(row['to_status'], submissionStatuses),
    operator: nonempty(row['operator']),
    at: dateTime(row['changed_at']),
    version: version(row['version']),
  }
}

function parseSubmission(value: unknown) {
  const row = object(value)
  return {
    id: nonempty(row['id']),
    eventId: nonempty(row['event_id']),
    receiptNo: nonempty(row['receipt_no']),
    acceptedAt: dateTime(row['accepted_at']),
    eventTitle: nonempty(row['event_title_at_accept']),
    title: nonempty(row['title']),
    body: text(row['body'] ?? ''),
    status: oneOf(row['status'], submissionStatuses),
    version: version(row['version']),
    history: row['history'] == null ? [] : listOf(row['history'], parseHistory),
  }
}

export type OperationEvent = ReturnType<typeof parseEvent>
export type OperationBanner = ReturnType<typeof parseBanner>
export type BannerAsset = ReturnType<typeof parseAsset>
export type BannerAssetDetail = ReturnType<typeof parseAssetDetail>
export type HomeHero = ReturnType<typeof parseHero>
export type EventSubmission = ReturnType<typeof parseSubmission>

export function createEventOperationsClient(token: string, allowed: () => boolean) {
  const request = createContentRequest(token, allowed, globalThis.fetch)

  async function save<T>(
    path: string,
    input: object,
    current: { id: string; version: number } | null,
    parse: (value: unknown) => T,
    key: string,
    signal: AbortSignal,
  ) {
    if (!current) return parse(await request(path, signal, command('POST', input, key), 201))
    return parse(
      await request(
        `${path}/${segment(current.id)}`,
        signal,
        command('PATCH', { ...input, expected_version: current.version }, key),
      ),
    )
  }

  async function remove(
    path: string,
    current: { id: string; version: number },
    key: string,
    signal: AbortSignal,
  ) {
    const receipt = object(
      await request(
        `${path}/${segment(current.id)}`,
        signal,
        command('DELETE', { expected_version: current.version }, key),
      ),
    )
    if (
      receipt['id'] !== current.id ||
      receipt['deleted'] !== true ||
      version(receipt['version']) <= current.version
    )
      throw new Error('删除回执与当前操作不匹配')
  }

  const assetPath = (id: string) => `home/banner-assets/${segment(id)}`

  return {
    async listEvents(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('events', cursor), signal), parseEvent)
    },
    saveEvent(input: EventInput, current: OperationEvent | null, key: string, signal: AbortSignal) {
      return save('events', input, current, parseEvent, key, signal)
    },
    removeEvent(current: OperationEvent, key: string, signal: AbortSignal) {
      return remove('events', current, key, signal)
    },
    async listBanners(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('home/banners', cursor), signal), parseBanner)
    },
    saveBanner(
      input: BannerInput,
      current: OperationBanner | null,
      key: string,
      signal: AbortSignal,
    ) {
      return save('home/banners', input, current, parseBanner, key, signal)
    },
    removeBanner(current: OperationBanner, key: string, signal: AbortSignal) {
      return remove('home/banners', current, key, signal)
    },
    async bannerAssets(cursor: string | null, keyword: string, signal: AbortSignal) {
      const filters = keyword ? { view: 'library', keyword } : { view: 'library' }
      return pageOf(
        await request(pagePath('home/banner-assets', cursor, filters), signal),
        parseAsset,
      )
    },
    async bannerAsset(id: string, signal: AbortSignal) {
      const result = parseAssetDetail(await request(assetPath(id), signal))
      if (result.id !== id) throw new Error('素材详情与当前素材不匹配')
      return result
    },
    async uploadBannerAsset(
      file: File,
      title: string,
      current: Pick<BannerAsset, 'id' | 'version'> | null,
      key: string,
      signal: AbortSignal,
    ) {
      const body = new FormData()
      body.set('file', file)
      const value = current ? String(current.version) : title
      body.set(current ? 'expected_version' : 'title', value)
      const path = current ? `${assetPath(current.id)}/versions` : 'home/banner-assets'
      return uploadMedia(
        { token, allowed },
        { target: '/api/v1/admin/' + path, file, key, value },
        signal,
        { method: 'POST', body, headers: { 'Idempotency-Key': key } },
        async (init) => {
          const result = parseAsset(await request(path, signal, init, 201))
          if (current && result.id !== current.id) throw new Error('换图结果与当前素材不匹配')
          return result
        },
      )
    },
    async renameBannerAsset(current: BannerAsset, title: string, key: string, signal: AbortSignal) {
      const body = command('PATCH', { title, expected_version: current.version }, key)
      const result = parseAsset(await request(assetPath(current.id), signal, body))
      if (result.id !== current.id) throw new Error('修改结果与当前素材不匹配')
      return result
    },
    removeBannerAsset(current: BannerAsset, key: string, signal: AbortSignal) {
      return remove('home/banner-assets', current, key, signal)
    },
    async homeHero(signal: AbortSignal) {
      return parseHero(await request('home/hero', signal))
    },
    async saveHomeHero(input: HeroInput, current: HomeHero, key: string, signal: AbortSignal) {
      return parseHero(
        await request(
          'home/hero',
          signal,
          command('PUT', { ...input, expected_version: current.version }, key),
        ),
      )
    },
    async bannerEvents(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('home/banner-events', cursor), signal), parseEvent)
    },
    async submissionEvents(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath('event-submission-events', cursor), signal), parseEvent)
    },
    async listSubmissions(
      eventId: string,
      status: SubmissionStatus | 'all',
      cursor: string | null,
      signal: AbortSignal,
    ) {
      const data = object(
        await request(
          pagePath(`events/${segment(eventId)}/submissions`, cursor, { status }),
          signal,
        ),
      )
      return {
        ...pageOf(data, parseSubmission),
        hasSubmissions: bool(data['event_has_submissions']),
      }
    },
    async submission(eventId: string, id: string, signal: AbortSignal) {
      const result = parseSubmission(
        await request(`events/${segment(eventId)}/submissions/${segment(id)}`, signal),
      )
      if (result.eventId !== eventId || result.id !== id) throw new Error('稿件与当前活动不匹配')
      return result
    },
    async updateSubmission(
      current: EventSubmission,
      status: SubmissionStatus,
      key: string,
      signal: AbortSignal,
    ) {
      const value = await request(
        `events/${segment(current.eventId)}/submissions/${segment(current.id)}`,
        signal,
        command('PATCH', { status, expected_version: current.version }, key),
      )
      const result = parseSubmission(value)
      if (result.eventId !== current.eventId || result.id !== current.id)
        throw new Error('更新结果与当前稿件不匹配')
      return result
    },
  }
}
