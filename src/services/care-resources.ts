import { record } from '@/types/admin'
import { adminRequest } from './admin'

export interface CareChannel {
  kind: 'hotline' | 'school_appointment'
  use: 'public' | 'hotline_24_hours' | 'appointment'
  label: string
  contact: string
  source_url: string
}

interface LegacyCard {
  version: string
  source: string
  verified_at: string
  notice: string
  hotline_24_hours: string
  appointment: string
}

export interface CareDraft {
  channels: CareChannel[]
  verified_on: string
  notice: string
}

export interface CareView extends CareDraft {
  version: number
  revision: string
  legacy?: LegacyCard
  legacy_version?: number
}
export interface CareAttempt {
  key: string
  body: string
}

function channel(v: unknown): CareChannel {
  if (
    !record(v) ||
    (v['kind'] !== 'hotline' && v['kind'] !== 'school_appointment') ||
    (v['use'] !== 'public' && v['use'] !== 'hotline_24_hours' && v['use'] !== 'appointment') ||
    typeof v['label'] !== 'string' ||
    typeof v['contact'] !== 'string' ||
    typeof v['source_url'] !== 'string'
  )
    throw new Error('援助渠道格式不正确')
  return {
    kind: v['kind'],
    use: v['use'],
    label: v['label'],
    contact: v['contact'],
    source_url: v['source_url'],
  }
}

function legacy(v: unknown): LegacyCard {
  if (
    !record(v) ||
    typeof v['version'] !== 'string' ||
    typeof v['source'] !== 'string' ||
    typeof v['verified_at'] !== 'string' ||
    typeof v['notice'] !== 'string' ||
    typeof v['hotline_24_hours'] !== 'string' ||
    typeof v['appointment'] !== 'string'
  )
    throw new Error('旧卡配置不完整')
  return {
    version: v['version'],
    source: v['source'],
    verified_at: v['verified_at'],
    notice: v['notice'],
    hotline_24_hours: v['hotline_24_hours'],
    appointment: v['appointment'],
  }
}

export function parseCareResponse(result: unknown): CareView {
  const d = record(result) && result['code'] === 0 ? result['data'] : null
  if (
    !record(d) ||
    typeof d['version'] !== 'number' ||
    !Number.isSafeInteger(d['version']) ||
    d['version'] < 0 ||
    typeof d['revision'] !== 'string' ||
    !d['revision'] ||
    typeof d['verified_on'] !== 'string' ||
    typeof d['notice'] !== 'string' ||
    !Array.isArray(d['channels'])
  )
    throw new Error('关怀资料响应不完整')
  const view: CareView = {
    version: d['version'],
    revision: d['revision'],
    verified_on: d['verified_on'],
    channels: d['channels'].map(channel),
    notice: d['notice'],
  }
  if (d['legacy'] !== undefined) view.legacy = legacy(d['legacy'])
  if (typeof d['legacy_version'] === 'number') view.legacy_version = d['legacy_version']
  if (view.version > 0 && careIssue(view)) throw new Error('已发布的资料格式不正确')
  return view
}

export function careIssue(data: CareDraft): string {
  if (
    !data.verified_on ||
    !/^\d{4}-\d\d-\d\d$/.test(data.verified_on) ||
    !Number.isFinite(Date.parse(data.verified_on)) ||
    new Date(data.verified_on).toISOString().slice(0, 10) !== data.verified_on
  )
    return '请填写有效核验日期'
  if (!data.notice.trim()) return '请填写关怀文案'
  for (const c of data.channels) {
    if (!c.label.trim() || !c.contact.trim()) return '请完整填写渠道名称与联系方式'
    try {
      const url = new URL(c.source_url)
      if (
        !/^https:\/\//.test(c.source_url) ||
        !url.hostname ||
        url.username ||
        url.password ||
        /\s/.test(c.source_url)
      )
        return '请填写有效的 HTTPS 来源地址'
    } catch {
      return '请填写有效的 HTTPS 来源地址'
    }
    if (
      (c.use === 'appointment' && c.kind !== 'school_appointment') ||
      (c.use === 'hotline_24_hours' && c.kind !== 'hotline')
    )
      return '个人卡用途与渠道类型不匹配'
  }
  if (
    data.channels.filter((c) => c.use === 'hotline_24_hours').length !== 1 ||
    data.channels.filter((c) => c.use === 'appointment').length !== 1
  )
    return '请指定一条经核验的 24 小时热线和一条校心理中心预约渠道'
  return ''
}

export function careRequest(current: CareView, draft: CareDraft): CareAttempt {
  return {
    key: globalThis.crypto.randomUUID(),
    body: JSON.stringify({
      expected_version: current.version,
      revision: current.revision,
      confirmed_24_hours: true,
      channels: draft.channels,
      notice: draft.notice,
      verified_on: draft.verified_on,
    }),
  }
}

export async function careResources(token: string, signal: AbortSignal, attempt?: CareAttempt) {
  const init: RequestInit = attempt
    ? {
        method: 'PUT',
        headers: { 'Idempotency-Key': attempt.key, 'Content-Type': 'application/json' },
        body: attempt.body,
        signal,
      }
    : { signal }
  return parseCareResponse(await adminRequest('/admin/care-resources', token, init))
}
