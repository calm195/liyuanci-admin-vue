import { afterEach, expect, test, vi } from 'vitest'
import { directMediaRequest } from './media-upload'

afterEach(() => vi.unstubAllEnvs())

const target = '/api/v1/admin/resource-files'
const endpoint = 'https://synthetic-1234567890.cos.ap-shanghai.myqcloud.com'

function fixture(storageURL = endpoint) {
  const file = new File(['synthetic file'], 'file.pdf', { type: 'application/pdf' })
  const upload = { target, file, key: 'retry-key' }
  const signal = new AbortController().signal
  const fallback = { method: 'POST', headers: { 'Idempotency-Key': upload.key } }
  const calls: { url: string; init: RequestInit | undefined }[] = []
  const transport: typeof fetch = (request, init) => {
    if (typeof request !== 'string') throw new Error('Unexpected upload request')
    const url = request
    calls.push({ url, init })
    if (url.startsWith('/api/'))
      return Promise.resolve(
        Response.json({
          code: 0,
          data: {
            url: storageURL,
            ticket: 'confirmation',
            fields: { key: 'staging', policy: 'synthetic' },
          },
        }),
      )
    return Promise.resolve(new Response(null, { status: 409 }))
  }
  return { file, upload, signal, fallback, calls, transport }
}

test('COS receives only the signed form and business confirmation reuses its idempotency key', async () => {
  vi.stubEnv('VITE_MEDIA_DIRECT_UPLOAD', 'true')
  const { file, upload, signal, fallback, calls, transport } = fixture()
  const result = await directMediaRequest(
    { token: 'admin-token', allowed: () => true, transport },
    upload,
    signal,
    fallback,
  )
  expect(calls.map(({ url }) => url)).toEqual(['/api/v1/admin/media-upload-intents', endpoint])
  const [prepare, staged] = calls
  expect(new Headers(prepare?.init?.headers).get('Authorization')).toBe('Bearer admin-token')
  const requestBody = prepare?.init?.body
  if (typeof requestBody !== 'string') throw new Error('Expected an upload intent JSON body')
  expect(JSON.parse(requestBody)).toMatchObject({
    target,
    size: file.size,
    name: file.name,
  })
  expect(staged?.init?.credentials).toBe('omit')
  expect(staged?.init?.redirect).toBe('error')
  expect(new Headers(staged?.init?.headers).has('Authorization')).toBe(false)
  const form = staged?.init?.body as FormData
  expect(Array.from(form.keys())).toEqual(['key', 'policy', 'file'])
  expect(form.get('file')).toEqual(file)
  expect(result.body).toBeUndefined()
  expect(new Headers(result.headers).get('Idempotency-Key')).toBe('retry-key')
  expect(new Headers(result.headers).get('X-Media-Upload-Ticket')).toBe('confirmation')
})

test('rejects unrelated hosts without sending any file bytes', async () => {
  vi.stubEnv('VITE_MEDIA_DIRECT_UPLOAD', 'true')
  const { upload, signal, fallback, calls, transport } = fixture(endpoint + '.example.test')
  await expect(
    directMediaRequest(
      { token: 'admin-token', allowed: () => true, transport },
      upload,
      signal,
      fallback,
    ),
  ).rejects.toThrow('文件上传授权不符合约定')
  expect(calls).toHaveLength(1)
})
