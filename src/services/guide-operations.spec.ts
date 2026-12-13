import { afterEach, expect, it, vi } from 'vitest'
import examples from './guide-snapshot.contract.spec.json'
import { createGuideOperationsClient } from './guide-operations'
import { InvalidOperationReceipt } from './operation-result'

afterEach(() => vi.unstubAllGlobals())

const comparison = examples.projections.review_revision
const task = { id: comparison.id, guideId: comparison.guide_id, version: comparison.version }
const selection = { type: 'guide', item: task } as const

function clientFor(data: unknown) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data))
  vi.stubGlobal('fetch', fetcher)
  return { client: createGuideOperationsClient('fixture', () => true), fetcher }
}
function envelope(data: unknown) {
  return { code: 0, message: '成功', request_id: 'request', data }
}

it.each(examples.decisions)('按共享样例核对人工审核回执 $id', async (example) => {
  const { client, fetcher } = clientFor(example.response)
  const decision = example.input.decision === 'approve' ? 'approve' : 'reject'
  const result = client.decide(
    selection,
    decision,
    example.input.reason,
    example.key,
    new AbortController().signal,
  )
  if (example.expect_confirmed) await expect(result).resolves.toBeUndefined()
  else await expect(result).rejects.toThrow()
  expect(fetcher).toHaveBeenCalledOnce()
  const [path, init] = fetcher.mock.calls[0] ?? []
  expect(path).toBe('/api/v1/admin/guide-reviews/' + task.id + '/decision')
  expect(new Headers(init?.headers).get('Idempotency-Key')).toBe(example.key)
  if (typeof init?.body !== 'string') throw new Error('缺少原审核决定请求体')
  expect(JSON.parse(init.body)).toEqual(example.input)
})

it('人工回执必须属于本次送审快照，不能标为自动处理', async () => {
  const approved = examples.decisions.find((item) => item.id === 'approved')?.response.data
  expect(approved).toBeTruthy()
  for (const patch of [
    { automatic: true },
    { submission: { ...comparison.submission, attempt_id: comparison.public.attempt_id } },
  ]) {
    const { client } = clientFor(envelope({ ...approved, ...patch }))
    await expect(
      client.decide(selection, 'approve', '', 'fixture-key', new AbortController().signal),
    ).rejects.toBeInstanceOf(InvalidOperationReceipt)
  }
})

it.each(
  examples.access.filter(
    (item) => item.context === 'review' && !item.role && item.expect_requests === 0,
  ),
)('审核栏拒绝共享样例中的越界地址 $id', async (item) => {
  const { client, fetcher } = clientFor(
    envelope({
      ...comparison,
      submission: {
        ...comparison.submission,
        images: comparison.submission.images.map((image) =>
          image.id === item.image_id ? { ...image, preview_url: item.url } : image,
        ),
      },
    }),
  )
  const parsed = await client.review(task, new AbortController().signal)
  expect(parsed.submission.validImages).toBe(false)
  expect(parsed.submission.images.map((image) => image.id)).not.toContain(item.image_id)
  expect(fetcher).toHaveBeenCalledOnce()
})

it('异常原图和缩略图地址都使对应资源不可用，完好的对照栏仍可读', async () => {
  const valid = comparison.submission.images[0]
  const different = comparison.submission.images[1]
  if (!valid || !different) throw new Error('共享样例缺少图')
  const { client } = clientFor(
    envelope({
      ...comparison,
      submission: {
        ...comparison.submission,
        images: [
          { ...valid, original_url: different.original_url },
          { ...different, thumbnail_url: different.thumbnail_url + '&extra=1' },
        ],
      },
    }),
  )
  const parsed = await client.review(task, new AbortController().signal)
  expect(parsed.submission.images).toEqual([])
  expect(parsed.submission.imageIds).toEqual(comparison.submission.image_ids)
  expect(parsed.released?.images).toHaveLength(2)
})

it('治理只按自己的清单和路径读取图片，缺封面不重排序号', async () => {
  const data = examples.projections.governance_missing_cover
  const { client } = clientFor(envelope(data))
  const parsed = await client.governanceDetail(data.id, new AbortController().signal)
  expect(parsed.snapshot.imageIds).toEqual(data.image_ids)
  expect(parsed.snapshot.images.map((image) => image.position)).toEqual([1])
})
