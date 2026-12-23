import { expect, it, vi } from 'vitest'
import { createShareClient, parseShareConfig } from './share-config'
import { defaults, type ShareCommand } from '@/types/share-config'
import { cleanDraft, differences, issues, textIssue } from '@/utils/share-config'
import { ApiError } from './admin'

const signal = new AbortController().signal
function reply(data: unknown) {
  return Response.json({ code: 0, message: '成功', request_id: 'test', data })
}
const request = vi.fn<typeof fetch>()
const client = createShareClient('admin', () => true, request)
const view = {
  schema: 1,
  published: defaults,
  revision: 7,
  capabilities: { edit: false, publish: false, rollback: false, assets: false },
  published_asset_valid: true,
}
it('分享字段按码点计长，文案禁用标记、外链、控制及模板字符', () => {
  expect(textIssue('  🐟 '.trim().repeat(16), 16)).toBe('')
  expect(textIssue('🐟'.repeat(17), 16)).toContain('16')
  for (const value of [
    '',
    '  ',
    '<b>校友',
    '校\n园',
    'www.example.com',
    'https://site.test',
    '10.0.0.3',
    'javascript:test',
    '{openid}',
    '\u202e',
  ])
    expect(textIssue(value, 48)).not.toBe('')
  const data = cleanDraft(defaults)
  data.home_label = '  进入校园  '
  data.sections.reverse()
  data.excerpts.wish = true
  expect(Object.keys(issues(data))).toEqual([])
  expect(cleanDraft(data).home_label).toBe('进入校园')
  expect(differences(defaults, data).map((v) => v.label)).toEqual([
    '首页按钮',
    '展示栏目',
    '心愿摘录',
  ])
  expect(defaults.excerpts.wish).toBe(false)
})

it('结构只允许固定栏目、标语、已审素材标识与约定开关，不接收认证开关或二维码地址', () => {
  expect(parseShareConfig(defaults)).toEqual(defaults)
  for (const patch of [
    { requires_verification: false },
    { code_url: 'https://example.org' },
    { sections: [] },
    { sections: defaults.sections.map((s) => ({ ...s, enabled: false })) },
    { sections: defaults.sections.map((s) => ({ ...s, key: 'wish' })) },
    { hero: { image_asset_id: '../messages' } },
    { hero: { builtin: 'pond', image_asset_id: 'photo' } },
    { posters: { ...defaults.posters, chats: true } },
    { excerpts: { wish: false, story: true, box: true } },
  ])
    expect(() => parseShareConfig({ ...defaults, ...patch })).toThrow()
})

it('只读响应仅含公开版，拒绝越权草稿和不一致的基线', async () => {
  request
    .mockResolvedValueOnce(reply(view))
    .mockResolvedValueOnce(reply({ ...view, draft: defaults }))
    .mockResolvedValueOnce(
      reply({
        ...view,
        capabilities: { ...view.capabilities, edit: true },
        draft: defaults,
        draft_version: 5,
        base_revision: 5,
        stale: false,
        draft_asset_valid: true,
      }),
    )
  await expect(client.read(signal)).resolves.toMatchObject({ revision: 7, published: defaults })
  await expect(client.read(signal)).rejects.toThrow()
  await expect(client.read(signal)).rejects.toThrow()
})

it('回滚必须匹配来源版本，保留的草稿不会切换基线。请求只携带双版本、来源、原因和原键', async () => {
  const cmd: ShareCommand = {
    action: 'rollback',
    expected_revision: 7,
    expected_version: 9,
    source_revision: 5,
    reason: '恢复校园介绍',
  }
  const receipt = {
    action: 'rollback',
    revision: 8,
    draft_version: 9,
    source_revision: 5,
    base_revision: 7,
    stale: true,
  }
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply(receipt))
    .mockResolvedValueOnce(reply({ ...receipt, source_revision: 4 }))
    .mockResolvedValueOnce(reply({ ...receipt, draft_version: 10 }))
  const api = createShareClient('admin-token', () => true, send)
  await expect(api.execute(cmd, 'key-1', signal)).resolves.toEqual({
    action: 'rollback',
    revision: 8,
  })
  const [url, init] = send.mock.calls[0] ?? []
  expect(url).toBe('/api/v1/admin/share-config/rollback')
  expect(init?.method).toBe('POST')
  expect(new Headers(init?.headers).get('Idempotency-Key')).toBe('key-1')
  expect(init?.body).toBe(
    JSON.stringify({
      expected_revision: 7,
      expected_version: 9,
      source_revision: 5,
      reason: '恢复校园介绍',
    }),
  )
  await expect(api.execute(cmd, 'key-1', signal)).rejects.toThrow()
  await expect(api.execute(cmd, 'key-1', signal)).rejects.toThrow()
})

it('服务端字段错误只提供定位标识，岗位失效时不发请求', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json(
      {
        code: 422,
        error_code: 'CONTENT_REVIEW_REQUIRED',
        message: '不可直接展示',
        request_id: 'test',
        field: 'sections.1.description',
      },
      { status: 422 },
    ),
  )
  let allowed = true
  const api = createShareClient('admin-token', () => allowed, send)
  const cmd: ShareCommand = {
    action: 'save_draft',
    expected_revision: 7,
    expected_version: 9,
    config: defaults,
  }
  await expect(api.execute(cmd, 'key-1', signal)).rejects.toMatchObject({
    field: 'sections.1.description',
    status: 422,
  })
  allowed = false
  await expect(api.history(null, signal)).rejects.toEqual(new ApiError(403))
  expect(send).toHaveBeenCalledTimes(1)
})

it('查阅岗不能收到草稿版本、状态或素材有效性', async () => {
  for (const extra of [
    { draft_version: 9 },
    { base_revision: 7 },
    { stale: false },
    { draft_asset_valid: true },
  ]) {
    request.mockResolvedValueOnce(reply({ ...view, ...extra }))
    await expect(client.read(signal)).rejects.toThrow()
  }
})
