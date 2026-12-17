import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminStore } from './admin'
import { newBannerUploadForm, useBannerUploads } from './bannerUploads'
import type { BannerUploadSource } from './bannerUploads'

const transport = vi.fn<typeof fetch>()
const file = new File(['图片'], 'asset.png', { type: 'image/png' })
const name = '原图'
const fixture = {
  asset_id: '00000000-0000-4000-8000-000000000001',
  image_asset_id: 'pavilion',
  preview_url: '/api/v1/admin/home/banner-asset-images/pavilion',
  title: name,
  version: 1,
  reference_count: 0,
}

function error(status: number, errorCode?: string) {
  return errorCode
    ? Response.json(
        { code: status, message: '请求未完成', error_code: errorCode, request_id: 'req' },
        { status },
      )
    : new Response(null, { status })
}

beforeEach(() => {
  setActivePinia(createPinia())
  useAdminStore().session = {
    token: 'operator-token',
    account: {
      id: 'operator',
      login_name: '测试运营',
      version: 1,
      active: true,
      roles: [],
      community_permissions: ['banner_configuration'],
    },
  }
  transport.mockReset()
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    input === '/api/v1/admin/media-upload-intents'
      ? Promise.resolve(new Response(null, { status: 404 }))
      : transport(input, init),
  )
})
afterEach(() => vi.unstubAllGlobals())

it.each<BannerUploadSource>(['library', 'rotation', 'hero'])(
  '%s 原请求丢响应后继续用原键、原文件核实',
  async (source) => {
    const uploads = useBannerUploads()
    transport
      .mockResolvedValueOnce(error(503))
      .mockResolvedValueOnce(error(413))
      .mockResolvedValueOnce(
        Response.json(
          { code: 0, message: '成功', request_id: 'req', data: fixture },
          { status: 201 },
        ),
      )
    await uploads.upload(source, {
      form: newBannerUploadForm(),
      file,
      title: name,
      replacement: null,
    })
    expect(uploads.attempts.get(source)?.busy).toBe(false)
    await uploads.verify(source)
    expect(uploads.attempts.has(source)).toBe(true)
    expect(await uploads.verify(source)).toMatchObject({ imageAssetId: 'pavilion' })
    expect(uploads.attempts.has(source)).toBe(false)
    const keys = transport.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('Idempotency-Key'),
    )
    expect(keys[0]).toBeTruthy()
    expect(keys.every((key) => key === keys[0])).toBe(true)
    for (const [, init] of transport.mock.calls) {
      expect(init?.body).toBeInstanceOf(FormData)
      if (!(init?.body instanceof FormData)) throw new Error('缺少原上传表单')
      expect(init.body.get('title')).toBe(name)
      expect(init.body.get('file')).toBe(file)
    }
  },
)

it.each([
  [413, 'PAYLOAD_TOO_LARGE'],
  [422, 'CONTENT_VIOLATION'],
  [429, 'RATE_LIMITED'],
])('首次明确拒绝 %s 后允许选新文件', async (status, code) => {
  const uploads = useBannerUploads()
  transport.mockResolvedValueOnce(error(status, code))
  await uploads.upload('hero', {
    form: newBannerUploadForm(),
    file,
    title: name,
    replacement: null,
  })
  expect(uploads.attempts.has('hero')).toBe(false)
  expect(uploads.outcomes.get('hero')?.tone).toBe('error')
})

it('无可靠封装的请求体拒绝不证明首次上传未受理', async () => {
  const uploads = useBannerUploads()
  transport.mockResolvedValueOnce(error(413))
  await uploads.upload('hero', {
    form: newBannerUploadForm(),
    file,
    title: name,
    replacement: null,
  })
  expect(uploads.attempts.get('hero')).toMatchObject({ uncertain: true, file })
})

const affectedSources: BannerUploadSource[] = ['library', 'rotation', 'hero']
const acceptedButChanged = [
  [409, 'BANNER_UPLOAD_ASSET_CHANGED'],
  [404, 'BANNER_UPLOAD_ASSET_REMOVED'],
  [409, 'BANNER_UPLOAD_RECHECK_REQUIRED'],
] as const

describe.each(affectedSources)('%s 上传已受理后的目录变化', (source) => {
  it.each(acceptedButChanged)(
    '核实收到 %s/%s 后可选择新文件，同一旧表单不允许发新键',
    async (status, code) => {
      const uploads = useBannerUploads()
      const form = newBannerUploadForm()
      const input = { form, file, title: name, replacement: null }
      transport.mockResolvedValueOnce(error(503)).mockResolvedValueOnce(error(status, code))
      await uploads.upload(source, input)
      expect(await uploads.verify(source)).toBeUndefined()
      expect(uploads.attempts.has(source)).toBe(false)
      expect(uploads.outcomes.get(source)).toMatchObject({ consumedForm: form, tone: 'warning' })
      expect(uploads.accepted.size).toBe(0)
      await uploads.upload(source, input)
      expect(transport).toHaveBeenCalledTimes(2)
      const keys = () =>
        transport.mock.calls.map(([, init]) => new Headers(init?.headers).get('Idempotency-Key'))
      expect(keys()[0]).toBeTruthy()
      expect(keys()[1]).toBe(keys()[0])
      transport.mockResolvedValueOnce(error(503))
      await uploads.upload(source, { ...input, form: { ...form, selection: form.selection + 1 } })
      expect(keys()[2]).not.toBe(keys()[0])
    },
  )
})

it('撤回轮播权限会清除未决上传，不影响同会话其他岗位', async () => {
  const admin = useAdminStore()
  const uploads = useBannerUploads()
  transport.mockResolvedValueOnce(error(503))
  await uploads.upload('library', {
    form: newBannerUploadForm(),
    file,
    title: name,
    replacement: null,
  })
  const account = admin.session?.account
  if (!account) throw new Error('需要测试运营会话')
  account.community_permissions = ['guide_recommendations']
  expect(uploads.attempts.has('library')).toBe(false)
  expect(await uploads.verify('library')).toBeUndefined()
  expect(admin.canOperateCommunity('guide_recommendations')).toBe(true)
  expect(transport).toHaveBeenCalledTimes(1)
})

it('素材库换图按原路径和版本核实，之后编辑不改未决请求', async () => {
  const uploads = useBannerUploads()
  const replacement = { id: fixture.asset_id, version: 3 }
  transport.mockResolvedValueOnce(error(503)).mockResolvedValueOnce(error(503))
  await uploads.upload('library', { form: newBannerUploadForm(), file, title: '', replacement })
  replacement.version = 4
  await uploads.verify('library')
  for (const [path, init] of transport.mock.calls) {
    expect(path).toBe(`/api/v1/admin/home/banner-assets/${fixture.asset_id}/versions`)
    if (!(init?.body instanceof FormData)) throw new Error('缺少原上传表单')
    expect(init.body.get('expected_version')).toBe('3')
  }
})

it.each<BannerUploadSource>(['library', 'rotation', 'hero'])(
  '%s 原上传结果未知时，核实遇旧服务误报未受理仍保留原操作',
  async (source) => {
    const uploads = useBannerUploads()
    const form = newBannerUploadForm()
    const submission = { ...form }
    transport
      .mockResolvedValueOnce(error(503))
      .mockResolvedValueOnce(error(503, 'BANNER_UPLOAD_NOT_COMMITTED'))
      .mockResolvedValueOnce(error(422, 'CONTENT_IMAGE_REJECTED'))
      .mockResolvedValueOnce(
        Response.json(
          { code: 0, message: '成功', request_id: 'req', data: fixture },
          { status: 201 },
        ),
      )
    await uploads.upload(source, { form, file, title: name, replacement: null })
    form.selection++
    await uploads.verify(source)
    expect(uploads.attempts.get(source)).toMatchObject({ form: submission, file, uncertain: true })
    await uploads.verify(source)
    expect(uploads.attempts.get(source)).toMatchObject({ form: submission, file, uncertain: true })
    expect(uploads.outcomes.get(source)?.tone).toBe('uncertain')
    await uploads.verify(source)
    expect(uploads.attempts.has(source)).toBe(false)
    expect(uploads.accepted.get(form.id)?.form).toEqual(submission)
    const keys = transport.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get('Idempotency-Key'),
    )
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toBeTruthy()
  },
)
