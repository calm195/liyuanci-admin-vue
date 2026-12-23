import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { RouterView } from 'vue-router'
import examples from '@/services/guide-snapshot.contract.spec.json'
import { router } from '@/router'
import { useAdminStore } from '@/stores/admin'
import type { Role } from '@/types/admin'

const fixture = examples.projections.review_revision
const firstWire = examples.projections.review_first
const firstId = '11111111-1111-4111-8111-111111111111'
const first = {
  ...firstWire,
  id: firstId,
  submission: { ...firstWire.submission, attempt_id: firstId },
}
const governance = examples.projections.governance_missing_cover
const reviewURL = '/api/v1/admin/guide-reviews'
const governanceURL = '/api/v1/admin/guide-governance'
const approved = examples.decisions.find((item) => item.id === 'approved')?.response.data
const fixturePreviews = fixture.submission.images.map((image) => image.preview_url)
const comparisonPreviews = fixture.public.images.map((image) => image.preview_url)
const tail = fixture.submission.images[1]
const transport = vi.fn<typeof fetch>()
const decode = vi.fn<(url: string) => Promise<void>>()
const revoke = vi.fn()
const requests: string[] = []
const writes: RequestInit[] = []
let pinia: ReturnType<typeof createPinia>
let view: VueWrapper | null
let nextBlob = 0
let blockDecode = false

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function ok(data: unknown) {
  return Response.json({ code: 0, message: '成功', request_id: 'fixture', data })
}
function image(size = 2) {
  return new Response(new Uint8Array(size), { headers: { 'Content-Type': 'image/png' } })
}
function listRow(item: { id: string }) {
  return { ...fixture, ...item }
}
function login(roles: Role[]) {
  useAdminStore().session = {
    token: 'guide-fixture',
    account: { id: 'operator', login_name: '运营', version: 1, active: true, roles },
  }
}
function respond(handler: (path: string, init?: RequestInit) => Response | Promise<Response>) {
  transport.mockImplementation(async (input, init) => {
    if (typeof input !== 'string') throw new Error('接口路径应为字符串')
    const path = input
    requests.push(path)
    if (init?.method === 'POST' || init?.method === 'PUT') writes.push(init)
    return handler(path, init)
  })
}
async function open(path: 'reviews' | 'governance', action: string) {
  await router.push('/guides/' + path)
  const page = mount(RouterView, {
    global: {
      plugins: [pinia, router],
      stubs: { NoticePortal: { template: '<div><slot /></div>' } },
    },
  })
  view = page
  await flushPromises()
  await button(page, action).trigger('click')
  await flushPromises()
  return page
}
function button(page: Pick<VueWrapper, 'findAll'>, label: string) {
  const found = page.findAll('button').find((node) => node.text() === label)
  if (!found) throw new Error('缺少按钮 ' + label)
  return found
}
async function approval(page: VueWrapper) {
  await button(page, '处理审核').trigger('click')
  return page.get('input[value="approve"]')
}
function pattern(path: string) {
  return requests.filter((item) => item === path).length
}

beforeEach(async () => {
  localStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().initialized = true
  await router.replace('/login')
  view = null
  nextBlob = 0
  blockDecode = false
  requests.length = 0
  writes.length = 0
  transport.mockReset()
  decode.mockReset()
  decode.mockImplementation((url) =>
    blockDecode && url.endsWith('-7') ? Promise.reject(new Error('损坏的配图')) : Promise.resolve(),
  )
  revoke.mockReset()
  vi.stubGlobal('fetch', transport)
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: (blob: Blob) => `blob:guide-${++nextBlob}-${blob.size}`,
      revokeObjectURL: revoke,
    }),
  )
  vi.stubGlobal(
    'Image',
    class {
      src = ''
      decode() {
        return decode(this.src)
      }
    },
  )
})
afterEach(() => {
  view?.unmount()
  vi.unstubAllGlobals()
})

it('两个版本独立渲染重复图注和文末图，获批栏失败仍允许处理已解码的送审稿', async () => {
  login(['review_operator'])
  const released = { ...fixture.public, image_ids: [...fixture.public.image_ids].reverse() }
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === reviewURL + '/' + fixture.id) return ok({ ...fixture, public: released })
    if (path === comparisonPreviews[1]) return new Response(null, { status: 503 })
    if (path === reviewURL + '/' + fixture.id + '/decision') return ok(approved)
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  const submission = page.get('section[aria-label="本次送审版"]')
  const publicColumn = page.get('section[aria-label="当前获批版"]')
  expect(submission.get('.guide-body p').element.textContent).toBe('安静区开放。')
  expect(submission.get('strong').text()).toBe('静')
  expect(submission.findAll('figcaption').map((node) => node.text())).toEqual([
    '图片 2东门',
    '图片 1 · 封面',
    '图片 2夜间入口',
  ])
  expect(publicColumn.findAll('figcaption').map((node) => node.text())).toEqual([
    '图片 2正门',
    '图片 1 · 封面',
  ])
  expect(publicColumn.text()).toContain('文末配图')
  expect(publicColumn.text()).toContain('配图读取或解码失败')
  expect(pattern(String(fixturePreviews[1]))).toBe(1)
  expect(pattern(String(comparisonPreviews[0]))).toBe(1)
  expect(pattern(String(fixturePreviews[0]))).toBe(1)
  const radio = await approval(page)
  expect(radio.attributes('disabled')).toBeUndefined()
  await radio.setValue(true)
  await page.get('form').trigger('submit')
  await flushPromises()
  expect(writes).toHaveLength(1)
  expect(page.text()).toContain('审核已通过')
})

it('损坏的文末图在修复前通过请求为零，重试后只提交一次', async () => {
  login(['review_operator'])
  if (!tail) throw new Error('共享样例缺少文末测试用图')
  const submission = {
    ...fixture.submission,
    body_blocks: fixture.submission.body_blocks.slice(0, 1),
  }
  blockDecode = true
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === reviewURL + '/' + fixture.id) return ok({ ...fixture, submission })
    if (path === tail.preview_url) return image(7)
    if (path === reviewURL + '/' + fixture.id + '/decision') return ok(approved)
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  expect(page.get('section[aria-label="本次送审版"]').text()).toContain('文末配图')
  const disabled = await approval(page)
  expect(disabled.attributes('disabled')).toBeDefined()
  await disabled.setValue(true)
  await page.get('form').trigger('submit')
  expect(writes).toHaveLength(0)
  await button(page, '关闭').trigger('click')
  await flushPromises()
  blockDecode = false
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  const enabled = await approval(page)
  expect(enabled.attributes('disabled')).toBeUndefined()
  await enabled.setValue(true)
  await page.get('form').trigger('submit')
  await flushPromises()
  expect(pattern(tail.preview_url)).toBe(2)
  expect(writes).toHaveLength(1)
})

it('以原键核实空回执和反向回执，换版后仍以原任务结果为准', async () => {
  login(['review_operator'])
  const detail = reviewURL + '/' + fixture.id
  const cases = ['empty', 'opposite', 'replay-new-public'].map(
    (id) => examples.decisions.find((item) => item.id === id)?.response.data,
  )
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === detail) return ok(fixture)
    if (path === detail + '/decision') return ok(cases[writes.length - 1])
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  await (await approval(page)).setValue(true)
  await page.get('form').trigger('submit')
  await flushPromises()
  expect(page.get('.el-dialog').text()).not.toContain('审核已通过')
  expect(page.get('input[value="reject"]').element.matches(':disabled')).toBe(true)
  await button(page, '核实本次审核决定').trigger('click')
  await flushPromises()
  expect(page.get('.el-dialog').text()).not.toContain('审核已通过')
  await button(page, '核实本次审核决定').trigger('click')
  await flushPromises()
  expect(writes).toHaveLength(3)
  expect(writes[0]?.body).toBe(writes[1]?.body)
  expect(writes[1]?.body).toBe(writes[2]?.body)
  const keys = writes.map((init) => new Headers(init.headers).get('Idempotency-Key'))
  expect(keys[0]).toBeTruthy()
  expect(new Set(keys).size).toBe(1)
  expect(page.text()).toContain('审核已通过')
})

it.each(['同号', '换号', '撤权'])('刷新待核实决定后按账号和权限恢复（%s）', async (mode) => {
  login(['review_operator'])
  const detail = reviewURL + '/' + fixture.id
  const rejected = {
    ...approved,
    status: 'rejected',
    rejection_reason: '核对后驳回',
  }
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === detail) return ok(fixture)
    if (path === detail + '/decision') {
      if (writes.length === 1) return new Response('上游回复丢失', { status: 502 })
      return ok(rejected)
    }
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  await button(page, '处理审核').trigger('click')
  await page.get('input[value="reject"]').setValue(true)
  await page.get('textarea').setValue('\u0085核对后驳回\u0085')
  await page.get('form').trigger('submit')
  await flushPromises()
  expect(writes).toHaveLength(1)
  expect(writes[0]?.body).toBe(
    JSON.stringify({ decision: 'reject', reason: '核对后驳回', expected_version: fixture.version }),
  )
  expect(JSON.stringify(localStorage)).not.toContain('guide-fixture')
  page.unmount()

  const admin = useAdminStore()
  const current = admin.session
  if (!current) throw new Error('缺少测试管理员会话')
  if (mode === '换号')
    admin.session = { ...current, account: { ...current.account, id: '另一账号' } }
  if (mode === '撤权') admin.session = { ...current, account: { ...current.account, roles: [] } }
  const resumed = mount(RouterView, {
    global: {
      plugins: [pinia, router],
      stubs: { NoticePortal: { template: '<div><slot /></div>' } },
    },
  })
  view = resumed
  await flushPromises()
  expect(writes).toHaveLength(1)
  if (mode !== '同号') {
    expect(resumed.text()).not.toContain('核实本次审核决定')
    expect(localStorage.length).toBe(1)
    return
  }
  expect(resumed.find('form').exists()).toBe(false)
  expect(resumed.text()).toContain('上次提交的审核决定尚未核实')
  const refresh = vi.spyOn(admin, 'refreshPermissions').mockImplementationOnce(() => {
    admin.refreshError = '暂时无法更新岗位权限，请重试'
    return Promise.resolve()
  })
  await button(resumed, '核实本次审核决定').trigger('click')
  await flushPromises()
  expect(writes).toHaveLength(1)
  expect(localStorage.length).toBe(1)
  expect(resumed.text()).toContain('暂时无法更新岗位权限')
  admin.refreshError = ''
  refresh.mockRestore()
  await button(resumed, '核实本次审核决定').trigger('click')
  await flushPromises()
  expect(writes).toHaveLength(2)
  expect(writes[0]?.body).toBe(writes[1]?.body)
  expect(new Headers(writes[0]?.headers).get('Idempotency-Key')).toBe(
    new Headers(writes[1]?.headers).get('Idempotency-Key'),
  )
  expect(resumed.text()).toContain('审核已驳回')
  expect(localStorage.length).toBe(0)
})

it('无图稿可直接处理，图片还在解码的旧任务切换后不能回填', async () => {
  login(['review_operator'])
  const lateDecode = deferred<void>()
  decode.mockImplementation((url) => (url.endsWith('-9') ? lateDecode.promise : Promise.resolve()))
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture), listRow(first)] })
    if (path === reviewURL + '/' + fixture.id) return ok(fixture)
    if (path === reviewURL + '/' + first.id) return ok(first)
    if (path === fixturePreviews[1]) return image(9)
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  expect((await approval(page)).attributes('disabled')).toBeDefined()
  await button(page, '关闭').trigger('click')
  await flushPromises()
  await page.get('.el-drawer__close-btn').trigger('click')
  await flushPromises()
  await page.findAll('tbody tr')[1]?.get('button').trigger('click')
  await flushPromises()
  expect((await approval(page)).attributes('disabled')).toBeUndefined()
  lateDecode.resolve()
  await flushPromises()
  expect(page.get('input[value="approve"]').attributes('disabled')).toBeUndefined()
  expect(revoke).toHaveBeenCalledWith(expect.stringMatching(/-9$/u))
  expect(writes).toHaveLength(0)
})

it('取图 404 时隔离旧内容，重读失败停留在重试，同版只标记该图缺失', async () => {
  login(['review_operator'])
  const detail = reviewURL + '/' + fixture.id
  const reread = deferred<Response>()
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === detail) {
      if (pattern(path) === 1 || pattern(path) === 3) return ok(fixture)
      return reread.promise
    }
    if (path === fixturePreviews[1]) return new Response(null, { status: 404 })
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  expect(page.text()).toContain('正在重新核对')
  expect(page.get('.el-drawer').text()).not.toContain('小禾')
  expect(page.text()).not.toContain('处理审核')
  reread.resolve(new Response(null, { status: 503 }))
  await flushPromises()
  expect(page.get('.el-drawer').text()).not.toContain('小禾')
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  expect(page.get('section[aria-label="本次送审版"]').text()).toContain('配图缺失')
  const radio = await approval(page)
  expect(radio.attributes('disabled')).toBeDefined()
  expect(pattern(String(fixturePreviews[1]))).toBe(1)
  expect(writes).toHaveLength(0)
})

it.each([403, 404])('取图 %s 后丢弃无权或已删除稿件', async (status) => {
  login(['review_operator'])
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === reviewURL + '/' + fixture.id)
      return pattern(path) === 1 ? ok(fixture) : new Response(null, { status: 404 })
    if (path === fixturePreviews[1]) return new Response(null, { status })
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  expect(page.text()).not.toContain('本次送审版')
  expect(page.text()).not.toContain('处理审核')
  expect(page.find('img').exists()).toBe(false)
  expect(writes).toHaveLength(0)
})

it('图片 404 后发现版本变化，清空旧决定并重新渲染新版的合法块', async () => {
  login(['review_operator'])
  const sample = examples.documents.find((item) => item.id === 'library')
  if (!sample) throw new Error('共享样例缺少排版示例')
  const imageIds = new Set<string>(sample.image_ids)
  const verify = deferred<Response>()
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    if (path === reviewURL + '/' + fixture.id) {
      if (pattern(path) === 1) return ok(fixture)
      return ok({
        ...fixture,
        version: 2,
        submission: {
          ...fixture.submission,
          revision: 5,
          body_blocks: sample.expect.body_blocks,
          image_ids: sample.image_ids,
          images: fixture.submission.images.filter((entry) => imageIds.has(entry.id)),
        },
      })
    }
    if (path === tail?.original_url) return verify.promise
    return image()
  })
  const page = await open('reviews', '查看送审版本')
  const submission = page.get('section[aria-label="本次送审版"]')
  await button(submission, '查看原图').trigger('click')
  expect((await approval(page)).attributes('disabled')).toBeUndefined()
  await page.get('input[value="reject"]').setValue(true)
  await page.get('textarea').setValue('旧版理由')
  verify.resolve(new Response(null, { status: 404 }))
  await flushPromises()
  expect(page.find('form').exists()).toBe(false)
  const snapshot = page.get('section[aria-label="本次送审版"]')
  expect(snapshot.find('blockquote').exists()).toBe(true)
  expect(snapshot.findAll('.guide-empty-line')).toHaveLength(1)
  expect(snapshot.findAll('ol li')).toHaveLength(2)
  expect(snapshot.findAll('ul li')).toHaveLength(1)
  await approval(page)
  expect(page.find('textarea').exists()).toBe(false)
  expect(writes).toHaveLength(0)
})

it('纯文字中的 HTML 和 Markdown 图片目标按字面显示，未知块不能通过', async () => {
  login(['review_operator'])
  const literal = examples.documents.find((item) => item.id === 'literal')
  if (!literal) throw new Error('共享样例缺少普通文字示例')
  respond((path) => {
    if (path.startsWith(reviewURL + '?')) return ok({ items: [listRow(fixture)] })
    return ok({
      ...fixture,
      submission: { ...fixture.submission, body_blocks: [{ type: 'html', text: '<img>' }] },
      public: {
        ...fixture.public,
        body_blocks: literal.expect.body_blocks,
        image_ids: [],
        images: [],
      },
    })
  })
  const page = await open('reviews', '查看送审版本')
  expect(page.get('section[aria-label="当前获批版"] .guide-body').element.textContent).toBe(
    literal.expect.review_body,
  )
  expect(page.find('img').exists()).toBe(false)
  expect((await approval(page)).attributes('disabled')).toBeDefined()
  expect(page.get('input[value="reject"]').attributes('disabled')).toBeDefined()
  expect(requests.filter((path) => path.startsWith('/api/v1/guide-images/'))).toHaveLength(0)
})

it('已知缺失封面的治理版保留序号和专用权限，仍能提交下架', async () => {
  login(['crisis_operator'])
  const detail = governanceURL + '/' + governance.id
  respond((path) => {
    if (path.startsWith(governanceURL + '?')) return ok({ items: [governance] })
    if (path === detail) return ok(governance)
    if (path === detail + '/visibility') return ok({ ...governance, hidden: true, version: 5 })
    return image()
  })
  const page = await open('governance', '下架攻略')
  const snapshot = page.get('section[aria-label="当前已审版本"]')
  expect(snapshot.text()).toContain('配图缺失')
  expect(snapshot.text()).toContain('图片 1 · 封面')
  expect(snapshot.text()).toContain('图片 2')
  expect(snapshot.findAll('img')).toHaveLength(1)
  expect(requests.filter((path) => path.includes('/images/'))).toEqual(
    governance.images.map((image) => image.preview_url),
  )
  await page.get('textarea').setValue('核对已审版后下架')
  await page.get('form').trigger('submit')
  await flushPromises()
  expect(writes).toHaveLength(1)
  const body = writes[0]?.body
  if (typeof body !== 'string') throw new Error('缺少治理请求体')
  expect(JSON.parse(body)).toMatchObject({
    hidden: true,
    expected_version: governance.version,
    reason: '核对已审版后下架',
  })
})

it.each([false, true])(
  '治理取图 404 后核对同版或换版，再决定能否下架（换版 %s）',
  async (changed) => {
    login(['crisis_operator'])
    const detail = governanceURL + '/' + governance.id
    const readAgain = deferred<Response>()
    const missing = governance.images[0]?.preview_url
    respond((path) => {
      if (path.startsWith(governanceURL + '?')) return ok({ items: [governance] })
      if (path === detail) return pattern(path) === 1 ? ok(governance) : readAgain.promise
      if (path === detail + '/visibility') return ok({ ...governance, hidden: true, version: 5 })
      if (path === missing) return new Response(null, { status: 404 })
      return image()
    })
    const page = await open('governance', '下架攻略')
    expect(page.text()).toContain('正在重新核对')
    expect(page.find('form').exists()).toBe(false)
    if (changed) {
      readAgain.resolve(
        ok({
          ...governance,
          version: 5,
          public_revision: 3,
          title: '治理读取到的新版本',
          body_blocks: [{ type: 'paragraph', spans: [{ text: '新版本无图', bold: false }] }],
          image_ids: [],
          images: [],
        }),
      )
    } else readAgain.resolve(ok(governance))
    await flushPromises()
    const snapshot = page.get('section[aria-label="当前已审版本"]')
    expect(pattern(String(missing))).toBe(1)
    expect(writes).toHaveLength(0)
    if (changed) {
      expect(snapshot.text()).toContain('新版本无图')
      expect(page.find('form').exists()).toBe(false)
    } else {
      expect(snapshot.text()).toContain('图片 2')
      expect(snapshot.findAll('img')).toHaveLength(0)
      await page.get('textarea').setValue('确认仍为原已审版')
      await page.get('form').trigger('submit')
      await flushPromises()
      expect(writes).toHaveLength(1)
    }
  },
)
