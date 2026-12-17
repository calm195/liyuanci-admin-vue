import { afterEach, expect, test, vi } from 'vitest'
import { ApiError } from './admin'
import { uploadMedia } from './media-upload'
import { createEventOperationsClient } from './event-operations'

afterEach(() => vi.unstubAllGlobals())

const target = '/api/v1/admin/resource-files'
const intents = '/api/v1/admin/media-upload-intents'
const endpoint = 'https://synthetic-1234567890.cos.ap-shanghai.myqcloud.com'

function intent(ticket = 'confirmation', url = endpoint) {
  return Response.json({
    code: 0,
    data: { url, ticket, fields: { key: 'staging', policy: 'synthetic' } },
  })
}

function apiFailure(status: number, code: string) {
  return Response.json(
    { code: status, error_code: code, message: '请求失败', request_id: 'synthetic' },
    { status },
  )
}

function fixture(
  options: {
    reserve?: (...args: Parameters<typeof fetch>) => Response
    stage?: () => Response
    stagedError?: Error
  } = {},
) {
  const file = new File(['synthetic file'], 'file.pdf', { type: 'application/pdf' })
  const upload = { target, file, key: 'retry-key' }
  const controller = new AbortController()
  const signal = controller.signal
  const body = new FormData()
  body.set('file', file)
  const fallback = { method: 'POST', headers: { 'Idempotency-Key': upload.key }, body }
  const transport = vi.fn<typeof fetch>((...args) => {
    if (args[0] === intents) return Promise.resolve(options.reserve?.(...args) ?? intent())
    if (args[0] !== endpoint) throw new Error('Unexpected host')
    if (options.stagedError) return Promise.reject(options.stagedError)
    return Promise.resolve(options.stage?.() ?? new Response(null, { status: 409 }))
  })
  const complete = vi.fn<(init: RequestInit) => Promise<string>>(() => Promise.resolve('receipt'))
  const run = () =>
    uploadMedia(
      { token: 'admin-token', allowed: () => true, transport },
      upload,
      signal,
      fallback,
      complete,
    )
  return { file, controller, fallback, transport, complete, run }
}

function ticket(init: RequestInit | undefined) {
  return new Headers(init?.headers).get('X-Media-Upload-Ticket')
}

test('默认直传真正向 COS 发送签名表单，409 时用原票据和幂等键确认', async () => {
  const { file, transport, complete, run } = fixture()
  await expect(run()).resolves.toBe('receipt')
  expect(transport.mock.calls.map(([url]) => url)).toEqual([intents, endpoint])
  const [prepare, staged] = transport.mock.calls.map(([, init]) => init)
  expect(new Headers(prepare?.headers).get('Authorization')).toBe('Bearer admin-token')
  const requestBody = prepare?.body
  if (typeof requestBody !== 'string') throw new Error('Expected an upload intent JSON body')
  expect(JSON.parse(requestBody)).toMatchObject({ target, size: file.size, name: file.name })
  expect(staged?.credentials).toBe('omit')
  expect(staged?.redirect).toBe('error')
  expect(new Headers(staged?.headers).has('Authorization')).toBe(false)
  const form = staged?.body
  if (!(form instanceof FormData)) throw new Error('Expected signed multipart form')
  expect(Array.from(form.keys())).toEqual(['key', 'policy', 'file'])
  expect(form.get('file')).toEqual(file)
  const init = complete.mock.calls[0]?.[0]
  expect(init?.body).toBeUndefined()
  expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('retry-key')
  expect(ticket(init)).toBe('confirmation')
})

test('旧后端关闭直传或签发服务不可用，原内容只中转一次', async () => {
  for (const response of [
    new Response(null, { status: 404 }),
    apiFailure(503, 'MEDIA_UPLOAD_DIRECT_UNAVAILABLE'),
  ]) {
    const { transport, complete, run, fallback } = fixture({ reserve: () => response })
    await expect(run()).resolves.toBe('receipt')
    expect(transport.mock.calls.map(([url]) => url)).toEqual([intents])
    expect(complete.mock.calls).toEqual([[fallback]])
  }
})

test('COS 跨域或连接故障后先确认，暂存未写入才以同一原文件和键中转', async () => {
  const { complete, fallback, run } = fixture({ stagedError: new TypeError('CORS failure') })
  complete.mockRejectedValueOnce(new ApiError(404, 'MEDIA_UPLOAD_STAGING_MISSING', true))
  await expect(run()).resolves.toBe('receipt')
  expect(complete.mock.calls).toHaveLength(2)
  expect(ticket(complete.mock.calls[0]?.[0])).toBe('confirmation')
  expect(complete.mock.calls[1]?.[0]).toBe(fallback)
})

test('确认结果未知时原票据只重查一次，之后保留原上传供用户再核实', async () => {
  const { transport, complete, run } = fixture()
  complete
    .mockRejectedValueOnce(new TypeError('connection dropped'))
    .mockRejectedValueOnce(new ApiError(503, 'DEPENDENCY_UNAVAILABLE', true))
  await expect(run()).rejects.toMatchObject({ status: 503 })
  expect(complete.mock.calls).toHaveLength(2)
  expect(complete.mock.calls[1]?.[0]).toBe(complete.mock.calls[0]?.[0])
  await expect(run()).resolves.toBe('receipt')
  expect(transport.mock.calls).toHaveLength(2)
  for (const [request] of complete.mock.calls) {
    expect(ticket(request)).toBe('confirmation')
    expect(new Headers(request.headers).get('Idempotency-Key')).toBe('retry-key')
  }
})

test('确认曾经未知后暂存对象丢失，继续保留未核实状态并禁止中转', async () => {
  const { complete, run } = fixture()
  complete
    .mockRejectedValueOnce(new TypeError('connection dropped'))
    .mockRejectedValueOnce(new ApiError(404, 'MEDIA_UPLOAD_STAGING_MISSING', true))
  await expect(run()).rejects.toThrow('尚未核实原上传')
  expect(complete.mock.calls.map(([request]) => ticket(request))).toEqual([
    'confirmation',
    'confirmation',
  ])
})

test('手动核实已过期票据时原键续签，使用新的票据且无需再次上传文件', async () => {
  const reserve = vi
    .fn()
    .mockImplementationOnce(() => intent())
    .mockImplementation(() => intent('renewed'))
  const { transport, complete, run } = fixture({ reserve })
  complete
    .mockRejectedValueOnce(new TypeError('connection dropped'))
    .mockRejectedValueOnce(new TypeError('connection dropped'))
  await expect(run()).rejects.toThrow('connection dropped')
  complete.mockRejectedValueOnce(new ApiError(503, 'MEDIA_UPLOAD_TICKET_EXPIRED', true))
  await expect(run()).resolves.toBe('receipt')
  expect(transport.mock.calls.map(([url]) => url)).toEqual([intents, endpoint, intents])
  expect(transport.mock.calls[2]?.[1]?.body).toBe(transport.mock.calls[0]?.[1]?.body)
  expect(complete.mock.calls.map(([request]) => ticket(request))).toEqual([
    'confirmation',
    'confirmation',
    'confirmation',
    'renewed',
  ])
})

test('权限失败、业务限流、COS 限流和未知域名均不改走服务器', async () => {
  for (const [fixtureOptions, expected] of [
    [{ reserve: () => apiFailure(403, 'FORBIDDEN') }, { status: 403 }],
    [{ reserve: () => apiFailure(429, 'RATE_LIMITED') }, { status: 429 }],
    [{ stage: () => new Response(null, { status: 429 }) }, { status: 429 }],
    [
      { reserve: () => intent('confirmation', endpoint + '.example.test') },
      { message: '文件上传授权不符合约定' },
    ],
  ] as const) {
    const { complete, run } = fixture(fixtureOptions)
    await expect(run()).rejects.toMatchObject(expected)
    expect(complete).not.toHaveBeenCalled()
  }
})

test('业务验证失败不会重查或改走服务器', async () => {
  const { complete, run } = fixture()
  complete.mockRejectedValueOnce(new ApiError(422, 'CONTENT_VIOLATION', true))
  await expect(run()).rejects.toMatchObject({ status: 422, serverErrorCode: 'CONTENT_VIOLATION' })
  expect(complete.mock.calls.map(([request]) => ticket(request))).toEqual(['confirmation'])
})

test('首页素材新建直传，换图回退保留原版本和幂等键', async () => {
  const newAsset = '/api/v1/admin/home/banner-assets'
  const replacement = newAsset + '/asset-1/versions'
  const seen: { url: string; init: RequestInit | undefined }[] = []
  const transport: typeof fetch = (url, init) => {
    if (typeof url !== 'string') throw new Error('Unexpected request')
    seen.push({ url, init })
    if (url === intents)
      return Promise.resolve(seen.length === 1 ? intent() : new Response(null, { status: 404 }))
    if (url === endpoint) return Promise.resolve(new Response(null, { status: 204 }))
    return Promise.resolve(
      Response.json(
        {
          code: 0,
          message: '成功',
          request_id: 'banner-request',
          data: {
            asset_id: 'asset-1',
            title: '首页素材',
            image_asset_id: 'image-1',
            preview_url: '/api/v1/admin/home/banner-asset-images/image-1',
            version: url === newAsset ? 1 : 2,
            reference_count: 0,
          },
        },
        { status: 201 },
      ),
    )
  }
  vi.stubGlobal('fetch', transport)
  const client = createEventOperationsClient('admin-token', () => true)
  const signal = new AbortController().signal
  const file = new File(['synthetic file'], 'banner.png', { type: 'image/png' })
  const created = await client.uploadBannerAsset(file, '首页素材', null, 'create-key', signal)
  await expect(
    client.uploadBannerAsset(file, '首页素材', created, 'replace-key', signal),
  ).resolves.toMatchObject({ id: created.id, version: 2 })
  expect(seen.map(({ url }) => url)).toEqual([intents, endpoint, newAsset, intents, replacement])
  const [createIntent, , createConfirm, replaceIntent, replaceUpload] = seen
  expect(createIntent?.init?.body).toEqual(expect.stringContaining('"value":"首页素材"'))
  expect(createIntent?.init?.body).toEqual(expect.stringContaining('"target":"' + newAsset + '"'))
  expect(ticket(createConfirm?.init)).toBe('confirmation')
  expect(replaceIntent?.init?.body).toEqual(
    expect.stringContaining('"target":"' + replacement + '"'),
  )
  expect(replaceIntent?.init?.body).toEqual(expect.stringContaining('"value":"1"'))
  const serverForm = replaceUpload?.init?.body
  if (!(serverForm instanceof FormData)) throw new Error('Expected the original multipart form')
  expect(serverForm.get('expected_version')).toBe('1')
  expect(serverForm.get('file')).toEqual(file)
  expect(new Headers(replaceUpload?.init?.headers).get('Idempotency-Key')).toBe('replace-key')
})

test('确认收到代理的非业务 404 或 409 时保留同一票据等待核实', async () => {
  const { transport, complete, run } = fixture()
  complete
    .mockRejectedValueOnce(new ApiError(404, 'MEDIA_UPLOAD_STAGING_MISSING'))
    .mockRejectedValueOnce(new ApiError(409))
  await expect(run()).rejects.toThrow('未收到原上传的有效回执')
  await expect(run()).resolves.toBe('receipt')
  expect(transport.mock.calls).toHaveLength(2)
  expect(complete.mock.calls.map(([request]) => ticket(request))).toEqual([
    'confirmation',
    'confirmation',
    'confirmation',
  ])
})
