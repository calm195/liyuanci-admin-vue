import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { log } from 'node:console'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import process from 'node:process'
import { join } from 'node:path'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
const screenshots = process.env.ADMIN_GUIDE_SCREENSHOTS
assert.equal(new URL(base).hostname, '127.0.0.1', '只允许本机合成回归')
const contract = JSON.parse(
  await readFile(new URL('../src/services/guide-snapshot.contract.spec.json', import.meta.url)),
)
const review = contract.projections.review_revision
const governance = contract.projections.governance_missing_cover
const approved = contract.decisions.find((item) => item.id === 'replay-new-public').response.data
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQiN8JAAHbATl2UTRlAAAAAElFTkSuQmCC',
  'base64',
)
const claims = {
  review: { roles: ['review_operator'], community_permissions: [] },
  governance: { roles: ['crisis_operator'], community_permissions: [] },
  recommend: { roles: [], community_permissions: ['guide_recommendations'] },
}
const response = (data) => ({ code: 0, message: '合成响应', request_id: 'fixture', data })

const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
try {
  const commands = []
  let applied = 0
  let corrupt = true
  const suppressed = review.submission.images[1].preview_url
  const preview = new Map(
    [review.submission, review.public, governance]
      .flatMap((item) => item.images)
      .flatMap((image) => [
        [image.preview_url, png],
        [image.original_url, png],
      ]),
  )
  const reviewed = '/api/v1/admin/guide-reviews/' + review.id
  const governed = '/api/v1/admin/guide-governance/' + governance.id
  async function login(role) {
    const context = await browser.newContext({ viewport: { width: 1360, height: 940 } })
    const page = await context.newPage()
    const imageRequests = []
    let loggedIn = false
    const session = {
      token: 'fixture-' + role,
      account: {
        id: 'fixture-' + role,
        login_name: role,
        version: 1,
        active: true,
        ...claims[role],
      },
    }
    await context.route('**/api/v1/**', async (route) => {
      const request = route.request()
      const { pathname, search } = new URL(request.url())
      const full = pathname + search
      const method = request.method()
      if (pathname === '/api/v1/admin/sessions' && method === 'POST') {
        loggedIn = true
        return route.fulfill({ json: response(session) })
      }
      if (pathname === '/api/v1/admin/session' && loggedIn)
        return route.fulfill({ json: response(session) })
      if (await handleSessionAndDashboard(route)) return
      if (role === 'review' && pathname === '/api/v1/admin/guide-reviews')
        return route.fulfill({ json: response({ items: applied ? [] : [review] }) })
      if (role === 'review' && pathname === reviewed)
        return route.fulfill({ json: response(review) })
      if (role === 'review' && pathname === reviewed + '/decision') {
        const key = request.headers()['idempotency-key']
        const body = request.postDataJSON()
        commands.push({ key, body })
        if (commands.length === 1) {
          applied++
          return route.fulfill({ json: response({}) })
        }
        return route.fulfill({ json: response(approved) })
      }
      if (role === 'governance' && pathname === '/api/v1/admin/guide-governance')
        return route.fulfill({ json: response({ items: [governance] }) })
      if (role === 'governance' && pathname === governed)
        return route.fulfill({ json: response(governance) })
      if (role === 'governance' && pathname === governed + '/visibility') {
        const body = request.postDataJSON()
        assert.deepEqual(body, {
          hidden: true,
          expected_version: governance.version,
          reason: '下架核对',
        })
        return route.fulfill({ json: response({ ...governance, version: 5, hidden: true }) })
      }
      if (pathname.includes('/images/') || pathname.startsWith('/api/v1/guide-images/')) {
        imageRequests.push(full)
        assert.equal(request.headers()['authorization'], 'Bearer ' + session.token)
        assert.equal(role === 'governance', pathname.startsWith(governed + '/images/'))
        const body = preview.get(full)
        assert.ok(body, '取图路径与当前栏目及规格一致')
        return route.fulfill({
          contentType: 'image/png',
          body: corrupt && full === suppressed ? Buffer.from('损坏图像') : body,
        })
      }
      return route.fulfill({ status: 404, json: { code: 404 } })
    })
    await page.goto(base + '/login')
    await page.getByLabel('后台账号').fill(role)
    await page.getByLabel('口令', { exact: true }).fill('synthetic-password')
    await page.getByRole('button', { name: '登录后台', exact: true }).click()
    await page.waitForURL(base + '/')
    return { context, page, imageRequests }
  }
  const reviewer = await login('review')
  const page = reviewer.page
  await page.goto(base + '/guides/reviews')
  await page.getByRole('button', { name: '查看送审版本' }).click()
  const submission = page.getByRole('region', { name: '本次送审版' })
  const released = page.getByRole('region', { name: '当前获批版' })
  await submission.getByText('夜间入口', { exact: true }).waitFor()
  await released.getByText('正门', { exact: true }).waitFor()
  await submission.getByRole('button', { name: '重试图片' }).first().waitFor()
  async function capture(page, target, filename) {
    if (!screenshots) return
    await target.waitFor()
    const handle = await target.elementHandle()
    await page.waitForFunction((element) => {
      const workspace = element.closest('.el-dialog, .el-drawer') ?? element
      const { left, right, width } = workspace.getBoundingClientRect()
      const overlay = workspace.closest('.el-overlay') ?? workspace
      return (
        width > 0 &&
        left >= -1 &&
        right <= globalThis.innerWidth + 1 &&
        globalThis.getComputedStyle(overlay).opacity === '1'
      )
    }, handle)
    await handle.dispose()
    await page.screenshot({ path: join(screenshots, filename) })
  }
  await capture(page, submission, 'admin-fixture-dual-version.png')
  assert.deepEqual(await submission.locator('figcaption').allTextContents(), [
    '图片 2东门',
    '图片 1 · 封面',
    '图片 2夜间入口',
  ])
  await page.getByRole('button', { name: '处理审核', exact: true }).click()
  assert.equal(await page.getByRole('radio', { name: '通过', exact: true }).isDisabled(), true)
  assert.equal(await page.getByRole('radio', { name: '驳回', exact: true }).isDisabled(), false)
  await capture(page, page.getByRole('dialog', { name: '处理审核' }), 'admin-fixture-missing.png')
  assert.equal(commands.length, 0)
  await page.getByRole('button', { name: '关闭编辑窗口' }).click()
  corrupt = false
  await submission.getByRole('button', { name: '重试图片' }).first().click()
  await submission.getByRole('img', { name: '夜间入口' }).waitFor()
  await page.getByRole('button', { name: '处理审核', exact: true }).click()
  await page.getByRole('radio', { name: '通过', exact: true }).check()
  await page.getByRole('button', { name: '确认通过', exact: true }).click()
  await page.getByRole('button', { name: '核实本次审核决定' }).waitFor()
  assert.equal(commands.length, 1)
  await page.reload()
  await page.getByRole('button', { name: '核实本次审核决定' }).waitFor()
  assert.equal(commands.length, 1)
  await page.close()
  const resumed = await reviewer.context.newPage()
  await resumed.goto(base + '/guides/reviews')
  const verify = resumed.getByRole('button', { name: '核实本次审核决定' })
  await verify.waitFor()
  await capture(resumed, verify, 'admin-fixture-recovery.png')
  assert.equal(commands.length, 1)
  await verify.click()
  await resumed.getByText('审核已通过', { exact: true }).waitFor()
  assert.equal(commands.length, 2)
  assert.equal(applied, 1)
  assert.ok(commands[0].key)
  assert.deepEqual(commands[0], commands[1])
  assert.equal(reviewer.imageRequests.filter((path) => path === suppressed).length, 2)
  await resumed.goto(base + '/guides/governance')
  await resumed.waitForURL(base + '/403')
  await reviewer.context.close()

  const operator = await login('governance')
  await operator.page.goto(base + '/guides/governance')
  await operator.page.getByRole('button', { name: '下架攻略', exact: true }).click()
  const snapshot = operator.page.getByRole('region', { name: '当前已审版本' })
  await snapshot.getByText('配图缺失', { exact: true }).waitFor()
  await snapshot.getByRole('img', { name: '配图 2' }).waitFor()
  assert.deepEqual(operator.imageRequests, [governance.images[0].preview_url])
  await snapshot.getByRole('button', { name: '查看原图' }).click()
  await snapshot.getByRole('button', { name: '返回预览' }).waitFor()
  await operator.page.getByLabel('操作原因').fill('下架核对')
  await operator.page.getByRole('button', { name: '确认下架攻略' }).click()
  await operator.page.getByText('已下架攻略', { exact: true }).waitFor()
  await operator.page.goto(base + '/guides/reviews')
  await operator.page.waitForURL(base + '/403')
  await operator.context.close()

  const recommender = await login('recommend')
  for (const route of ['/guides/reviews', '/guides/governance']) {
    await recommender.page.goto(base + route)
    await recommender.page.waitForURL(base + '/403')
  }
  assert.deepEqual(recommender.imageRequests, [])
  await recommender.context.close()
  log('完整管理端夹具通过：攻略审核、治理权限、浏览器图像解码，刷新及关闭重开后原键核实。')
} finally {
  await browser.close()
}
