import { createRequire } from 'node:module'
import process from 'node:process'
import console from 'node:console'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { readFile } from 'node:fs/promises'
import { URL } from 'node:url'
import { overviewSample, handleSessionAndDashboard } from './browser-session.js'
import { learningDirectoryFixture } from './learning-browser-fixture.js'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '仅访问本机合成场景')
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, hasTouch: true })
page.setDefaultTimeout(6500)
const errors = []
let signedIn = false
page.on('pageerror', (e) => errors.push(e.message))
const account = {
  id: 'synthetic',
  login_name: '合成账号',
  active: true,
  version: 1,
  roles: ['super_admin'],
}
const story = {
  wish_id: '00000000-0000-4000-8000-000000000001',
  story_version: 3,
  published_at: '2026-12-14T09:00:00Z',
  wish_title: '想拍毕业照',
  excerpt: '已拍好',
}
const fixtures = JSON.parse(
  await readFile(new URL('../src/services/resources.contract.spec.json', import.meta.url), 'utf8'),
)
const category = fixtures.exchanges.find(
  (row) => row.operation_id === 'adminResourceCategoryDetail',
).body.data
const directory = learningDirectoryFixture(category)
let lateMonth = false,
  failedList = '',
  slow = false,
  fail = false,
  missing = false
let overviewReads = 0,
  accountReads = 0
try {
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname
    let data
    if (path.endsWith('/dashboard/overview')) {
      overviewReads++
      const range = url.searchParams.get('range')
      if (slow) await wait(950)
      if (lateMonth && range === 'month') await wait(700)
      if (fail && range === 'year') return route.fulfill({ status: 503, json: { code: 503 } })
      data = overviewSample(range)
      data.series.at(-1).new_registered_users = 19
      data.summary.today_registered_users = 19
      data.summary.registered_users = 1200
    } else if (path.endsWith('/content/hot')) {
      if (failedList === url.searchParams.get('kind'))
        return route.fulfill({ status: 503, json: { code: 503 } })
      if (slow) await wait(950)
      data = {
        items: Array.from({ length: 10 }, (_, i) => ({
          id: String(i),
          title: '演示记录' + i,
          body: '摘要',
          support_count: i,
          heat_score: 50 - i,
        })),
      }
    } else if (signedIn && path.endsWith('/session')) data = { token: 'synthetic', account }
    else if (await handleSessionAndDashboard(route)) return
    else if (path.endsWith('/sessions')) {
      signedIn = true
      data = { token: 'synthetic', account }
    } else if (path.endsWith('/accounts')) {
      accountReads++
      if (slow) await wait(950)
      data = {
        items: Array.from({ length: 10 }, (_, i) => ({
          ...account,
          id: 'acct' + i,
          login_name: '管理成员' + i,
        })),
        next_cursor: null,
        total: 10,
        page: 1,
        page_size: 10,
      }
    } else if (path.endsWith('/content/stories/search')) {
      assert.equal(req.method(), 'POST')
      data = { total: missing ? 0 : 1, items: missing ? [] : [story], page: 1, page_size: 10 }
    } else if (path.endsWith('/content/stories/' + story.wish_id)) {
      assert.equal(url.searchParams.get('expected_story_version'), '3')
      if (missing) return route.fulfill({ status: 404, json: { code: 404 } })
      data = {
        ...story,
        story: { body: '相片已拍好', author: '演示学生', notice: '' },
        original: { body: '原心愿详情', author: '演示学生', notice: '' },
      }
    } else if (path.endsWith('/resource-categories'))
      data = { items: [category], next_cursor: null }
    else if (path.endsWith('/resources')) data = { items: [], next_cursor: null }
    else if (path.endsWith('/resource-submission-qr')) data = { image_url: null, version: 0 }
    else if (path.includes('/admin/learning/') && (await directory.read(route, url))) return
    else {
      errors.push(path)
      return route.abort()
    }
    return route.fulfill({
      status: 200,
      headers: { 'cache-control': 'no-store', 'x-request-id': 'synthetic' },
      json: { code: 0, message: '成功', request_id: 'synthetic', data },
    })
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  async function nav(group, name) {
    const menu = page.getByLabel('管理菜单')
    const control = menu.getByRole('button', { name: group, exact: true })
    if ((await control.getAttribute('aria-expanded')) !== 'true') await control.click()
    await menu.getByRole('link', { name, exact: true }).click()
  }
  await page.goto(base + '/login')
  await page.getByLabel('后台账号', { exact: true }).fill('synthetic')
  await page.getByLabel('口令', { exact: true }).fill('synthetic-only')
  await click('登录后台')
  await page.locator('.hot-list tbody tr').nth(19).waitFor()
  if (process.env.ADMIN_TEST_SCREENSHOT)
    await page.screenshot({ path: process.env.ADMIN_TEST_SCREENSHOT, fullPage: true })
  await page.locator('.plot').first().focus()
  await page.keyboard.press('End')
  assert.match(await page.getByRole('tooltip').innerText(), /19 人/)
  await page.keyboard.press('Home')
  assert.match(await page.getByRole('tooltip').innerText(), /2026-11-17/)
  const focus = () => page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')))
  async function stable(selector, count) {
    const metrics = () =>
      page.evaluate((sel) => {
        const d = globalThis.document
        return [
          d.querySelector(sel)?.getBoundingClientRect().top,
          d.querySelectorAll('tbody tr').length,
          globalThis.scrollY,
          d.activeElement?.outerHTML.slice(0, 55),
          d.querySelector('[role=tooltip]')?.textContent,
        ]
      }, selector)
    const initial = await metrics()
    assert.equal(initial[1], count)
    slow = true
    await focus()
    await wait(370)
    assert.deepEqual(await metrics(), initial)
    await wait(790)
    assert.deepEqual(await metrics(), initial)
    slow = false
  }
  const initial = overviewReads
  await stable('.chart', 20)
  assert.ok(overviewReads > initial)
  fail = true
  await click('最近一年')
  await page.getByRole('alert').filter({ hasText: '周期切换失败' }).first().waitFor()
  assert.equal(
    (await page.locator('.ranges button[aria-pressed=true]').textContent()).trim(),
    '最近一月',
  )
  fail = false
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await page.locator('.plot[aria-valuemax="12"]').first().waitFor()
  lateMonth = true
  const delayed = page.waitForRequest((r) => r.url().endsWith('overview?range=month'))
  await click('最近一月')
  await delayed
  await click('最近一年')
  await wait(850)
  assert.equal(await page.locator('.plot').first().getAttribute('aria-valuemax'), '12')
  lateMonth = false
  for (const kind of ['wish', 'whisper']) {
    failedList = kind
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
    const hotList = page.locator('.hot-list').nth(kind === 'wish' ? 0 : 1)
    await hotList.getByRole('alert').waitFor()
    assert.equal(await page.locator('.hot-list tbody tr').count(), 20)
    failedList = ''
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
    await hotList.getByRole('alert').waitFor({ state: 'hidden' })
  }
  const content = page.locator('.plot').last()
  await content.tap({ position: { x: 32, y: 80 } })
  assert.match(await page.getByRole('tooltip').innerText(), /2026-01/)
  await content.tap({ position: { x: 32, y: 80 } })
  await page.getByRole('tooltip').waitFor({ state: 'hidden' })
  for (const width of [320, 390, 760, 761, 1111, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await wait(120)
    assert.ok(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      String(width),
    )
  }
  await nav('系统管理', '后台账号管理')
  await page.locator('tbody tr').nth(9).waitFor()
  await page.locator('tbody button').first().focus()
  const before = accountReads
  await stable('tbody tr', 10)
  assert.ok(accountReads > before)
  await nav('心愿管理', '还愿故事')
  await click('查看故事')
  await page.getByText('原心愿详情', { exact: true }).waitFor()
  missing = true
  await focus()
  await page.getByText('暂无符合条件的公开故事').waitFor()
  assert.equal(await page.getByText('原心愿详情', { exact: true }).count(), 0)
  for (const [group, item, action] of [
    ['资料管理', '资料列表', '新建资料'],
    ['学习平台', '课程列表', '新增课程'],
  ]) {
    await nav(group, item)
    await click(action)
    const dialog = page.locator('.centered-workspace-dialog')
    await dialog.waitFor()
    await wait(380)
    if (item === '资料列表') {
      const title = dialog.locator('input').first()
      await title.fill('合成测试输入')
      await focus()
      await wait(220)
      assert.ok(await title.evaluate((el) => el === globalThis.document.activeElement))
      await page.keyboard.press('Escape')
      await click('继续编辑')
      await page.getByRole('button', { name: '继续编辑' }).waitFor({ state: 'hidden' })
      assert.equal(await title.inputValue(), '合成测试输入')
    }
    for (const [width, height] of [
      [1440, 900],
      [1366, 768],
      [1280, 720],
      [1280, 540],
      [844, 390],
      [390, 844],
      [640, 360],
    ]) {
      await page.setViewportSize({ width, height })
      const button = dialog.locator('.el-dialog__footer button').last()
      await button.scrollIntoViewIfNeeded()
      assert.ok(
        await button.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return (
            r.bottom <= globalThis.innerHeight &&
            el.contains(globalThis.document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        }),
        action + width,
      )
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await dialog.getByRole('button', { name: '关闭编辑窗口' }).click()
    if (item === '资料列表') await click('放弃修改')
    await dialog.waitFor({ state: 'hidden' })
  }
  assert.deepEqual(errors, [])
  console.log('首页趋势、聚焦刷新、故事失效、长窗口专项通过，接口使用合成响应。')
} catch (e) {
  console.error(
    '浏览器专项失败',
    e.message,
    errors,
    (await page.locator('body').innerText()).slice(-400),
  )
  throw e
} finally {
  await browser.close()
}
