import {
  bool,
  command,
  count,
  dateTime,
  listOf,
  nonempty,
  object,
  oneOf,
  pageOf,
  pagePath,
  segment,
  version,
} from './community-boundary'
import { createContentRequest } from './content-request'
import { createBannerImageReader } from './event-operations'
import { InvalidOperationReceipt } from './operation-result'
import type {
  ShareCommand,
  ShareConfig,
  ShareHero,
  ShareRelease,
  ShareWorkspace,
} from '@/types/share-config'
import { issues } from '@/utils/share-config'

function invalid(): never {
  throw new InvalidOperationReceipt('分享配置响应与当前操作不匹配')
}

function parseHero(value: unknown): ShareHero {
  const row = object(value)
  if (Object.keys(row).length !== 1) invalid()
  return 'builtin' in row
    ? { builtin: oneOf(row['builtin'], ['pond', 'pavilion'] as const) }
    : { image_asset_id: segment(nonempty(row['image_asset_id'])) }
}

export function parseShareConfig(value: unknown): ShareConfig {
  const row = object(value)
  const p = object(row['posters']),
    e = object(row['excerpts'])
  const sections = listOf(row['sections'], (value) => {
    const s = object(value)
    if (Object.keys(s).length !== 3) invalid()
    return {
      key: oneOf(s['key'], ['wish', 'whisper', 'guide', 'story'] as const),
      enabled: bool(s['enabled']),
      description: nonempty(s['description']),
    }
  })
  const config: ShareConfig = {
    slogan: nonempty(row['slogan']),
    intro: nonempty(row['intro']),
    home_label: nonempty(row['home_label']),
    hero: parseHero(row['hero']),
    native_title: nonempty(row['native_title']),
    native_cover: oneOf(row['native_cover'], ['hero', 'builtin'] as const),
    sections,
    posters: {
      brand: bool(p['brand']),
      wish: bool(p['wish']),
      story: bool(p['story']),
      box: bool(p['box']),
      whisper: bool(p['whisper']),
      guide: bool(p['guide']),
    },
    excerpts: { wish: bool(e['wish']), story: bool(e['story']) },
  }
  if (
    Object.keys(row).length !== Object.keys(config).length ||
    Object.keys(p).length !== 6 ||
    Object.keys(e).length !== 2 ||
    sections.length !== 4 ||
    new Set(sections.map((s) => s.key)).size !== 4 ||
    !sections.some((s) => s.enabled) ||
    Object.keys(issues(config)).length
  )
    invalid()
  return config
}

function parseWorkspace(value: unknown): ShareWorkspace {
  const row = object(value),
    c = object(row['capabilities'])
  if (row['schema'] !== 1) invalid()
  const workspace: ShareWorkspace = {
    revision: count(row['revision']),
    published: parseShareConfig(row['published']),
    publishedAssetValid: bool(row['published_asset_valid']),
    capabilities: {
      edit: bool(c['edit']),
      publish: bool(c['publish']),
      rollback: bool(c['rollback']),
      assets: bool(c['assets']),
    },
  }
  if (workspace.capabilities.edit) {
    const base = count(row['base_revision']),
      stale = bool(row['stale'])
    if (base > workspace.revision || stale !== (base !== workspace.revision)) invalid()
    workspace.draft = {
      config: parseShareConfig(row['draft']),
      version: version(row['draft_version']),
      base,
      stale,
      assetValid: bool(row['draft_asset_valid']),
    }
  } else if (
    ['draft', 'draft_version', 'base_revision', 'stale', 'draft_asset_valid'].some(
      (key) => key in row,
    ) ||
    workspace.capabilities.publish ||
    workspace.capabilities.rollback
  )
    invalid()
  return workspace
}

function parseRelease(value: unknown): ShareRelease {
  const row = object(value)
  return {
    revision: version(row['revision']),
    publishedAt: dateTime(row['published_at']),
    operator: nonempty(row['operator']),
    reason: nonempty(row['reason']),
    restorable: bool(row['restorable']),
    assetValid: bool(row['asset_valid']),
    config: parseShareConfig(row['config']),
  }
}

export function createShareClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = globalThis.fetch,
) {
  const send = createContentRequest(token, allowed, transport)
  // 业务超时仍让工作区持有原请求，离页或撤权则丢弃整次操作。
  const request = (path: string, signal: AbortSignal, init?: RequestInit) =>
    send(path, AbortSignal.any([signal, AbortSignal.timeout(init ? 30000 : 15000)]), init)
  const root = 'share-config'
  return {
    async read(signal: AbortSignal) {
      return parseWorkspace(await request(root, signal))
    },
    async history(cursor: string | null, signal: AbortSignal) {
      return pageOf(await request(pagePath(root + '/history', cursor), signal), parseRelease)
    },
    async release(id: number, signal: AbortSignal) {
      const result = parseRelease(await request(root + '/history/' + version(id), signal))
      if (result.revision !== id) invalid()
      return result
    },
    async execute(input: ShareCommand, key: string, signal: AbortSignal) {
      const { action, ...body } = input
      const save = action === 'save_draft'
      const received = object(
        await request(
          root + '/' + (save ? 'draft' : action),
          signal,
          command(save ? 'PUT' : 'POST', body, key),
        ),
      )
      const revision = count(received['revision']),
        draft = version(received['draft_version']),
        base = count(received['base_revision']),
        stale = bool(received['stale'])
      const preserved = action === 'rollback' && stale
      if (
        received['action'] !== action ||
        revision !== input.expected_revision + (save ? 0 : 1) ||
        draft !== input.expected_version + (preserved ? 0 : 1) ||
        (preserved ? base >= revision : stale || base !== revision) ||
        (action === 'rollback' && received['source_revision'] !== input.source_revision)
      )
        invalid()
      return { revision, action }
    },
  }
}

/** 分享线上图只读当前发布版，草稿素材使用独立的后台授权读取。 */
export async function readShareImage(
  id: string,
  revision: number | null,
  token: string,
  permitted: () => boolean,
  signal: AbortSignal,
) {
  const image = segment(id)
  // 主图阻塞保存和发布，超时须转入可重试状态，不能让页面一直等待。
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  if (revision === null)
    return createBannerImageReader(token, permitted)(
      '/api/v1/admin/home/banner-asset-images/' + image,
      requestSignal,
    )
  const response = await fetch(
    '/api/v1/share-config/images/' + image + '?revision=' + version(revision),
    { signal: requestSignal, credentials: 'omit', redirect: 'error', cache: 'no-store' },
  )
  if (!response.ok) throw new Error('线上主图读取失败')
  const blob = await response.blob()
  if (!['image/jpeg', 'image/png'].includes(blob.type) || !blob.size || blob.size > 4 * 1024 * 1024)
    throw new Error('线上主图格式异常')
  return blob
}
