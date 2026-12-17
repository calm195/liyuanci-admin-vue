import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSubmissionQRClient, submissionImageError } from './resource-submission-qr'

function response(version: number, imageUrl: string | null) {
  return Response.json({
    code: 0,
    message: '成功',
    request_id: '合成请求',
    data: { version, image_url: imageUrl },
  })
}

describe('资料投稿二维码维护', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('原键重放时已有后续更换，仍接受服务端最新版本', async () => {
    const latest = '/api/v1/resource-submission-qr/images/3'
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 404 }))
        .mockResolvedValue(response(3, latest)),
    )
    const client = createSubmissionQRClient('token', () => true)
    const file = new File([new Uint8Array(2049)], '投稿.png', { type: 'image/png' })
    await expect(
      client.save(1, file, 'synthetic-replay', new AbortController().signal),
    ).resolves.toEqual({
      version: 3,
      imageUrl: latest,
    })
  })

  it('拒绝响应版本与预览图片路径不一致的结果', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(response(2, '/api/v1/resource-submission-qr/images/1')),
    )
    await expect(
      createSubmissionQRClient('token', () => true).read(new AbortController().signal),
    ).rejects.toThrow('二维码响应')
  })

  it('选择文件时拒绝 2 KB 及以内、超限及不受支持的图片', () => {
    for (const size of [0, 2047, 2048]) {
      expect(
        submissionImageError(new File([new Uint8Array(size)], '小.png', { type: 'image/png' })),
      ).toContain('大于 2 KB')
    }
    expect(
      submissionImageError(new File([new Uint8Array(2049)], '图.png', { type: 'image/png' })),
    ).toBe('')
    expect(
      submissionImageError(
        new File([new Uint8Array(2 * 1024 * 1024 + 1)], '大.jpg', { type: 'image/jpeg' }),
      ),
    ).toContain('2 MiB')
    expect(submissionImageError(new File(['图片'], '图.gif', { type: 'image/gif' }))).toContain(
      'PNG 或 JPEG',
    )
  })
})
