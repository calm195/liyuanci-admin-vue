import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import process from 'node:process'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '只允许本机合成回归')
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})

async function installSession(page) {
  let session
  let logins = 0
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/api/v1/admin/sessions' && request.method() === 'POST') {
      session = {
        token: `synthetic-${++logins}`,
        account: {
          id: 'test-admin',
          version: 1,
          active: true,
          login_name: '合成运营',
          roles: ['super_admin'],
        },
      }
    }
    if (url.pathname === '/api/v1/admin/session' && request.method() === 'DELETE') {
      session = undefined
      return route.fulfill({ status: 204 })
    }
    if (session && ['/api/v1/admin/sessions', '/api/v1/admin/session'].includes(url.pathname))
      return route.fulfill({
        json: { code: 0, message: '合成回执', request_id: 'login-notice', data: session },
      })
    if (!(await handleSessionAndDashboard(route))) {
      await route.fulfill({ status: 404, json: { code: 404 } })
    }
  })
}

function successNotice(page) {
  return page.locator('.floating-notice').filter({ hasText: '登录成功' })
}

async function login(page) {
  await page.getByLabel('后台账号').fill('synthetic')
  await page.getByLabel('口令', { exact: true }).fill('synthetic-browser-only')
  await page.getByRole('button', { name: '登录后台' }).click()
  await page.waitForURL(`${base}/`)
  const success = successNotice(page)
  await success.waitFor()
  assert.equal(await success.count(), 1)
  return success
}

async function center(locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    return { x, y, hit: element.contains(globalThis.document.elementFromPoint(x, y)) }
  })
}

async function run(options, check) {
  const page = await browser.newPage(options)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  try {
    await installSession(page)
    await page.goto(`${base}/login`)
    await check(page)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
}

try {
  await run(
    { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    async (page) => {
      const success = await login(page)
      const menu = page.getByRole('button', { name: '展开菜单' })
      await menu.tap()
      const closeMenu = page.getByRole('button', { name: '收起菜单' })
      assert.equal(await closeMenu.getAttribute('aria-expanded'), 'true')
      const dismiss = success.getByRole('button', { name: '关闭提示' })
      assert.equal((await center(dismiss)).hit, true, '展开菜单后仍能触控关闭提示')
      const home = page
        .getByRole('navigation', { name: '管理菜单' })
        .getByRole('link', { name: '首页' })
      assert.equal((await center(home)).hit, true, '提示正文区域透传触控')
      await dismiss.tap()
      await success.waitFor({ state: 'hidden' })
      await closeMenu.tap()
      await page.reload()
      await page.getByRole('main', { name: '首页' }).waitFor()
      assert.equal(await success.count(), 0, '会话恢复不重放欢迎提示')
    },
  )

  await run({ viewport: { width: 390, height: 844 } }, async (page) => {
    // 临时把已展开的侧栏放到提示上方，验证实际命中不到提示时不会误暂停。
    await page.addStyleTag({ content: '.workspace-sidebar.is-open { z-index: 2147483100 }' })
    const success = await login(page)
    await page.getByRole('button', { name: '展开菜单' }).click()
    const covered = await center(success.getByRole('button', { name: '关闭提示' }))
    assert.equal(covered.hit, false)
    await page.mouse.move(covered.x, covered.y)
    await success.waitFor({ state: 'hidden', timeout: 4200 })
  })

  await run({ viewport: { width: 1440, height: 960 } }, async (page) => {
    const success = await login(page)
    await success.waitFor({ state: 'hidden', timeout: 4200 })
    await page.getByRole('button', { name: '退出登录' }).click()
    await page.locator('.floating-notice').filter({ hasText: '已退出登录' }).waitFor()
    await page.waitForURL(`${base}/login`)
    await login(page)
    const dismiss = success.getByRole('button', { name: '关闭提示' })
    await page.waitForTimeout(1200)
    await dismiss.hover()
    await page.waitForTimeout(3200)
    assert.equal(await success.isVisible(), true, '实际悬停操作控件时暂停计时')
    await page.mouse.move(0, 400)
    await success.waitFor({ state: 'hidden', timeout: 2400 })

    for (const key of ['Enter', 'Space']) {
      await page.getByRole('button', { name: '退出登录' }).click()
      await page.waitForURL(`${base}/login`)
      await login(page)
      await page.locator('.site-footer a').focus()
      await page.keyboard.press('Tab')
      assert.ok(await dismiss.evaluate((button) => button === globalThis.document.activeElement))
      await page.keyboard.press(key)
      await success.waitFor({ state: 'hidden' })
    }
    await page.getByRole('link', { name: '更改密码' }).click()
    await page.waitForURL(`${base}/password`)
    assert.equal(await success.count(), 0, '站内跳转不重放当前会话的欢迎提示')
  })
  process.stdout.write(
    '登录提示浏览器回归通过，覆盖触控、实际命中、悬停续时、键盘关闭和会话恢复。\n',
  )
} finally {
  await browser.close()
}
