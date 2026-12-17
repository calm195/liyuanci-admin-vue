import { createContentRequest } from './content-request'
import { uploadMedia } from './media-upload'
import { record } from '@/types/admin'
import { imageUploadTooSmall, minImageUploadBytes } from '@/utils/image-upload'

export interface SubmissionQR {
  version: number
  imageUrl: string | null
}

function parseQR(value: unknown): SubmissionQR {
  if (record(value)) {
    const version = value['version']
    const image = value['image_url']
    if (version === 0 && image === null) return { version, imageUrl: image }
    if (
      typeof version === 'number' &&
      Number.isSafeInteger(version) &&
      version > 0 &&
      image === '/api/v1/resource-submission-qr/images/' + version
    )
      return { version, imageUrl: image }
  }
  throw new Error('资料投稿二维码响应不符合约定')
}

export function submissionImageError(file: File): string {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return '请选择 PNG 或 JPEG 图片。'
  if (file.size < minImageUploadBytes) return imageUploadTooSmall
  if (file.size > 2 * 1024 * 1024) return '图片不能超过 2 MiB。'
  return ''
}

export function createSubmissionQRClient(token: string, allowed: () => boolean) {
  const request = createContentRequest(token, allowed, fetch)
  const path = 'resource-submission-qr'
  return {
    async read(signal: AbortSignal) {
      return parseQR(await request(path, signal))
    },
    async save(version: number, file: File, key: string, signal: AbortSignal) {
      const target = path + '?expected_version=' + version
      return uploadMedia(
        { token, allowed },
        { target: '/api/v1/admin/' + target, file, key },
        signal,
        {
          method: 'PUT',
          headers: { 'Content-Type': file.type, 'Idempotency-Key': key },
          body: file,
        },
        async (init) => {
          const result = parseQR(await request(target, signal, init))
          if (result.version <= version) throw new Error('二维码保存版本不符合约定')
          return result
        },
      )
    },
  }
}
