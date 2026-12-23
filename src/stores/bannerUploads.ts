import { defineStore } from 'pinia'
import { shallowReactive, shallowRef, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { createEventOperationsClient } from '@/services/event-operations'
import type {
  BannerAsset,
  BannerTarget,
  HeroCrop,
  OperationBanner,
} from '@/services/event-operations'
import { useAdminStore } from './admin'

export type BannerUploadSource = 'library' | 'rotation' | 'hero' | 'share'
export type BannerUploadForm = { id: string; selection: number }

export function newBannerUploadForm(): BannerUploadForm {
  return { id: globalThis.crypto.randomUUID(), selection: 0 }
}

export function sameBannerUploadForm(a: BannerUploadForm, b: BannerUploadForm) {
  return a.id === b.id && a.selection === b.selection
}

export interface RotationDraft {
  title: string
  image: string
  preview: string
  kind: BannerTarget['kind']
  target: string
  position: number
  online: boolean
  profileConfirmed: boolean
}
interface HeroDraft {
  image: string
  preview: string
  kicker: string
  title: string
  subtitle: string
  crop: HeroCrop
}
type UploadInput = {
  form: BannerUploadForm
  file: File
  title: string
  replacement: Pick<BannerAsset, 'id' | 'version'> | null
}
type Outcome = {
  tone: 'success' | 'warning' | 'error' | 'uncertain'
  message: string
  consumedForm?: BannerUploadForm
}
type Upload = UploadInput & {
  key: string
  controller: AbortController
  busy: boolean
  uncertain: boolean
}
type AcceptedUpload = { form: BannerUploadForm; asset: BannerAsset }
type SavedRotation = {
  form: BannerUploadForm
  value: RotationDraft
  selected: OperationBanner | null
}
type SavedLibrary = { form: BannerUploadForm; title: string; selectedId: string | null }
const outcomeText: Record<string, Outcome> = {
  BANNER_UPLOAD_ASSET_CHANGED: {
    tone: 'warning',
    message: '上传已受理，素材已有变更，请在素材库重新核对。',
  },
  BANNER_UPLOAD_ASSET_REMOVED: { tone: 'warning', message: '上传已受理，原素材之后已删除。' },
  BANNER_UPLOAD_RECHECK_REQUIRED: {
    tone: 'warning',
    message: '请在素材库核对上次上传，暂无法定位原图片。',
  },
}
const initialRejections: Record<number, readonly string[]> = {
  400: [
    'VALIDATION_FAILED',
    'CONTENT_IMAGE_TOO_SMALL',
    'CONTENT_IMAGE_TOO_LARGE',
    'CONTENT_IMAGE_NORMALIZED_TOO_LARGE',
    'CONTENT_IMAGE_PIXELS_EXCEEDED',
    'CONTENT_IMAGE_DIMENSIONS_TOO_SMALL',
    'CONTENT_IMAGE_INVALID_FORMAT',
  ],
  404: ['NOT_FOUND'],
  409: ['VERSION_CONFLICT'],
  413: ['PAYLOAD_TOO_LARGE'],
  422: ['CONTENT_VIOLATION', 'CONTENT_REVIEW_REQUIRED'],
  429: ['RATE_LIMITED'],
}

/** 按入口保存在途和未决的原上传，离开编辑器后仍可以用原键核实。 */
export const useBannerUploads = defineStore('banner-uploads', () => {
  const admin = useAdminStore()
  const attempts = shallowReactive(new Map<BannerUploadSource, Upload>())
  const outcomes = shallowReactive(new Map<BannerUploadSource, Outcome>())
  const accepted = shallowReactive(new Map<string, AcceptedUpload>())
  const rotationDrafts = shallowReactive(new Map<string, SavedRotation>())
  const heroDraft = shallowRef<{
    form: BannerUploadForm
    value: HeroDraft
    version: number
  } | null>(null)
  const libraryDrafts = shallowReactive(new Map<string, SavedLibrary>())
  const permitted = () => admin.canOperateCommunity('banner_configuration')
  function clear() {
    for (const attempt of attempts.values()) attempt.controller.abort()
    attempts.clear()
    outcomes.clear()
    accepted.clear()
    rotationDrafts.clear()
    heroDraft.value = null
    libraryDrafts.clear()
  }
  watch([() => admin.session, permitted], clear, { flush: 'sync' })

  function ownsDraft(source: BannerUploadSource, id: string) {
    return attempts.get(source)?.form.id === id || accepted.has(id)
  }

  async function send(source: BannerUploadSource, attempt: Upload) {
    const owner = admin.session
    if (!owner || !permitted() || attempt.busy) return
    const allowed = () => admin.session === owner && permitted() && attempts.get(source) === attempt
    const client = createEventOperationsClient(owner.token, allowed)
    attempt.busy = true
    outcomes.delete(source)
    try {
      const asset = await client.uploadBannerAsset(
        attempt.file,
        attempt.title,
        attempt.replacement,
        attempt.key,
        attempt.controller.signal,
      )
      if (!allowed()) return
      outcomes.set(source, { tone: 'success', message: '图片审核通过，素材库已更新。' })
      accepted.set(attempt.form.id, { form: attempt.form, asset })
      attempts.delete(source)
      return asset
    } catch (cause) {
      if (!allowed()) return
      if (cause instanceof ApiError) {
        if (cause.status === 401) {
          admin.clear('会话已失效，请重新登录')
          return
        }
        if (cause.status === 403) {
          clear()
          void admin.rejectAccess()
          return
        }
        // 混合版本期间，旧服务的未受理提示无法证明另一个在途请求不会提交。
        const code = cause.hasServerEnvelope ? cause.serverErrorCode : undefined
        const terminal = code ? outcomeText[code] : undefined
        if (terminal) {
          attempts.delete(source)
          outcomes.set(source, { ...terminal, consumedForm: attempt.form })
          return
        }
        if (!attempt.uncertain && code && initialRejections[cause.status]?.includes(code)) {
          attempts.delete(source)
          outcomes.set(source, {
            tone: 'error',
            message:
              cause.status === 413
                ? '上传请求超过大小限制，请选择较小的图片。'
                : cause.status === 429
                  ? '上传过于频繁，请稍后再试。'
                  : '上传未受理，请核对素材版本和图片规格。',
          })
          return
        }
      }
      attempt.uncertain = true
      outcomes.set(source, {
        tone: 'uncertain',
        message: describeUnconfirmedOperation(cause, '上传素材'),
      })
    } finally {
      attempt.busy = false
    }
  }

  function upload(source: BannerUploadSource, input: UploadInput) {
    const consumed = outcomes.get(source)?.consumedForm
    if (
      !permitted() ||
      attempts.has(source) ||
      (consumed && sameBannerUploadForm(consumed, input.form))
    )
      return
    const attempt = shallowReactive({
      ...input,
      form: { ...input.form },
      replacement: input.replacement
        ? { id: input.replacement.id, version: input.replacement.version }
        : null,
      key: globalThis.crypto.randomUUID(),
      controller: new AbortController(),
      busy: false,
      uncertain: false,
    })
    accepted.delete(input.form.id)
    attempts.set(source, attempt)
    return send(source, attempt)
  }

  async function verify(source: BannerUploadSource) {
    const attempt = attempts.get(source)
    await admin.refreshPermissions()
    if (attempt && attempts.get(source) === attempt) return send(source, attempt)
  }

  return {
    attempts,
    outcomes,
    accepted,
    ownsDraft,
    rotationDrafts,
    heroDraft,
    libraryDrafts,
    upload,
    verify,
  }
})
