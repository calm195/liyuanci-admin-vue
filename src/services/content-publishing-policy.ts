import { ApiError } from './admin'
import { createSessionTransport } from './session-transport'

export interface ContentPublishingRequirements {
  whisper_requires_verification: boolean
  wish_requires_verification: boolean
  comment_requires_verification: boolean
  guide_requires_verification?: boolean
}

export interface ContentPublishingPolicy extends ContentPublishingRequirements {
  version: number
}

export interface SaveContentPublishingPolicy extends ContentPublishingRequirements {
  expected_version: number
}

const path = '/api/v1/admin/content-publishing-policy?version=2'

function parsePolicy(response: unknown): ContentPublishingPolicy {
  if (
    typeof response !== 'object' ||
    response === null ||
    !('code' in response) ||
    response.code !== 0 ||
    !('data' in response) ||
    typeof response.data !== 'object' ||
    response.data === null
  ) {
    throw new Error('发布认证限制响应不符合约定')
  }
  const data = response.data
  if (
    !('version' in data) ||
    typeof data.version !== 'number' ||
    !Number.isSafeInteger(data.version) ||
    data.version < 1 ||
    !('whisper_requires_verification' in data) ||
    typeof data.whisper_requires_verification !== 'boolean' ||
    !('wish_requires_verification' in data) ||
    typeof data.wish_requires_verification !== 'boolean' ||
    !('comment_requires_verification' in data) ||
    typeof data.comment_requires_verification !== 'boolean' ||
    ('guide_requires_verification' in data && typeof data.guide_requires_verification !== 'boolean')
  ) {
    throw new Error('发布认证限制配置不符合约定')
  }
  return {
    version: data.version,
    whisper_requires_verification: data.whisper_requires_verification,
    wish_requires_verification: data.wish_requires_verification,
    comment_requires_verification: data.comment_requires_verification,
    ...('guide_requires_verification' in data &&
    typeof data.guide_requires_verification === 'boolean'
      ? { guide_requires_verification: data.guide_requires_verification }
      : {}),
  }
}

export async function readContentPublishingPolicy(token: string, signal: AbortSignal) {
  return requestPolicy(token, signal)
}

export async function saveContentPublishingPolicy(
  token: string,
  input: SaveContentPublishingPolicy,
  key: string,
  signal: AbortSignal,
) {
  return requestPolicy(token, signal, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(input),
  })
}

async function requestPolicy(token: string, signal: AbortSignal, input: RequestInit = {}) {
  const { request, guard } = createSessionTransport(token, () => true, globalThis.fetch)
  const response = await request(path, signal, input)
  if (response.status !== 200) throw new ApiError(response.status)
  const data: unknown = await response.json()
  guard(signal)
  return parsePolicy(data)
}
