import { learningDirectoryFixture } from './learning-browser-fixture.js'
import { handleSessionAndDashboard } from './browser-session.js'
import console from 'node:console'
import { Buffer } from 'node:buffer'
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'

// 页面和传输解析执行真实代码，接口响应为正式契约的合成样本。
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '仅访问隔离本机页面')
const output =
  process.env.ADMIN_TEST_OUTPUT ?? (await mkdtemp(path.join(tmpdir(), 'resources-browser-')))
await mkdir(output, { recursive: true })
const fixtures = JSON.parse(
  await readFile(new URL('../src/services/resources.contract.spec.json', import.meta.url), 'utf8'),
)
const sample = (name) =>
  globalThis.structuredClone(
    fixtures.exchanges.find((item) => item.operation_id === name).body.data,
  )
// 生成两张可解码、超过 2 KiB 的不同图片，校验同名替换时发送的是本次所选内容。
async function samplePng(page, seed) {
  const encoded = await page.evaluate((offset) => {
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = canvas.height = 64
    const context = canvas.getContext('2d')
    const image = context.createImageData(canvas.width, canvas.height)
    let state = offset
    for (let i = 0; i < image.data.length; i += 4) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0
      const value = state >>> 24
      image.data.set([value, value, value, 255], i)
    }
    context.putImageData(image, 0, 0)
    return canvas.toDataURL('image/png').split(',')[1]
  }, seed)
  const buffer = Buffer.from(encoded, 'base64')
  assert.ok(buffer.length > 2048)
  return buffer
}
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
const results = [],
  screenshots = [],
  failures = []
try {
  for (const role of ['review_operator', 'super_admin', 'crisis_operator']) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    page.on('dialog', (dialog) => dialog.accept())
    const errors = [],
      writes = [],
      reads = []
    page.on('pageerror', (error) => errors.push(error.message))
    let resource = sample('adminResourceDetail')
    resource.title = '<img src=x onerror=alert(1)>'
    const category = sample('adminResourceCategoryDetail')
    const directory = learningDirectoryFixture(category)
    let qrVersion = 0
    const qrPath = '/api/v1/admin/resource-submission-qr'
    const png = await samplePng(page, 1)
    const replacement = await samplePng(page, 2)
    const qrKeys = []
    const reservationKeys = []
    const direct = role === 'super_admin'
    const staging = 'https://synthetic-1234567890.cos.ap-shanghai.myqcloud.com'
    let staged = 0
    await context.route(staging + '/**', async (route) => {
      const request = route.request()
      assert.equal(direct, true)
      assert.equal(request.method(), 'POST')
      assert.equal(request.headers()['authorization'], undefined)
      assert.match(request.headers()['content-type'], /^multipart\/form-data/u)
      staged++
      await route.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': base } })
    })
    let failList = false
    let loggedIn = false
    await context.route('**/api/v1/**', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        method = req.method()
      if (url.pathname === '/api/v1/admin/sessions' && method === 'POST') loggedIn = true
      const session = loggedIn && url.pathname === '/api/v1/admin/session' && method === 'GET'
      if (!session && (await handleSessionAndDashboard(route))) return
      if (url.pathname.startsWith('/api/v1/resource-submission-qr/images/')) {
        assert.equal(req.headers()['authorization'], undefined)
        assert.equal(url.pathname, '/api/v1/resource-submission-qr/images/' + qrVersion)
        await route.fulfill({ contentType: 'image/png', body: qrVersion === 1 ? png : replacement })
        return
      }
      if (url.pathname.startsWith('/api/v1/admin/learning/')) {
        assert.notEqual(role, 'crisis_operator')
        assert.equal(req.headers()['authorization'], 'Bearer synthetic')
        if (await directory.read(route, url)) return
      }
      let data,
        status = 200,
        errorCode
      if (url.pathname === '/api/v1/admin/sessions' || session)
        data = {
          token: 'synthetic',
          account: {
            id: 'synthetic',
            login_name: '合成运营',
            version: 1,
            active: true,
            roles: [role],
          },
        }
      else {
        assert.equal(req.headers()['authorization'], 'Bearer synthetic')
        assert.notEqual(role, 'crisis_operator', '危机角色不应读取资料')
        reads.push(`${method} ${url.pathname}`)
        if (method !== 'GET') {
          assert.ok(req.headers()['idempotency-key'])
          writes.push({
            method,
            path: url.pathname,
            input: url.pathname === qrPath ? '二维码图片' : req.postDataJSON(),
          })
        }
        if (url.pathname === '/api/v1/admin/media-upload-intents') {
          assert.equal(method, 'POST')
          const input = req.postDataJSON()
          assert.equal(input.target, qrPath + '?expected_version=' + qrVersion)
          assert.equal(input.method, 'PUT')
          assert.equal(input.size, (qrVersion === 0 ? png : replacement).length)
          reservationKeys.push(req.headers()['idempotency-key'])
          if (direct)
            data = {
              url: staging,
              ticket: 'test-ticket-' + qrVersion,
              fields: { key: 'test-staging' },
            }
          else {
            await route.fulfill({ status: 404 })
            return
          }
        } else if (url.pathname === qrPath) {
          if (method === 'PUT') {
            assert.equal(req.headers()['content-type'], 'image/png')
            if (direct) {
              assert.equal(req.headers()['x-media-upload-ticket'], 'test-ticket-' + qrVersion)
              assert.equal(req.postDataBuffer()?.length ?? 0, 0)
            } else assert.ok(req.postDataBuffer()?.equals(qrVersion === 0 ? png : replacement))
            assert.equal(url.searchParams.get('expected_version'), String(qrVersion))
            assert.equal(req.headers()['idempotency-key'], reservationKeys[qrVersion])
            qrKeys.push(req.headers()['idempotency-key'])
            if (qrKeys.length === 2 || (direct && qrKeys.length === 3)) {
              await route.abort('failed')
              return
            }
            qrVersion++
          } else assert.equal(method, 'GET')
          data = {
            version: qrVersion,
            image_url: qrVersion ? '/api/v1/resource-submission-qr/images/' + qrVersion : null,
          }
        } else if (url.pathname === '/api/v1/admin/resource-categories') {
          if (method === 'POST') {
            Object.assign(category, req.postDataJSON())
            status = 201
            data = category
          } else data = { items: [category], next_cursor: null }
        } else if (url.pathname === `/api/v1/admin/resource-categories/${category.id}`) {
          if (method === 'PUT' && req.postDataJSON().enabled === false) {
            status = 409
            errorCode = 'CATEGORY_IN_USE'
          } else data = category
        } else if (url.pathname === '/api/v1/admin/resources') {
          if (method === 'POST') {
            const body = req.postDataJSON()
            resource = {
              ...resource,
              ...body,
              category: resource.category,
              status: 'draft',
              version: 1,
              content_version: 1,
              published_at: null,
              allowed_actions: ['update', 'publish'],
              feedback_summary: {
                content_version: 1,
                valid: 0,
                link_invalid: 0,
                outdated: 0,
                incomplete: 0,
                total: 0,
              },
            }
            delete resource.category_id
            status = 201
            data = resource
          } else if (failList) {
            status = 503
            errorCode = 'DEPENDENCY_UNAVAILABLE'
          } else {
            const query = Object.fromEntries(url.searchParams)
            const { description, download_url, extraction_code, ...summary } = resource
            assert.ok(download_url)
            assert.ok(extraction_code === null || typeof extraction_code === 'string')
            data = {
              items:
                (!query.status || query.status === resource.status) &&
                (!query.category_id || query.category_id === category.id) &&
                (!query.q || (resource.title + ' ' + description).includes(query.q))
                  ? [{ ...summary, description_excerpt: [...description].slice(0, 120).join('') }]
                  : [],
              next_cursor: null,
            }
          }
        } else if (url.pathname === `/api/v1/admin/resources/${resource.id}`) data = resource
        else if (url.pathname === `/api/v1/admin/resources/${resource.id}/offline`) {
          assert.equal(req.postDataJSON().expected_version, resource.version)
          assert.ok(req.postDataJSON().reason)
          resource = {
            ...resource,
            status: 'offline',
            version: resource.version + 1,
            allowed_actions: ['update', 'publish'],
          }
          data = resource
        } else if (url.pathname === `/api/v1/admin/resources/${resource.id}/content`) {
          const body = req.postDataJSON()
          assert.equal(body.expected_version, resource.version)
          assert.equal(resource.status, 'offline')
          resource = {
            ...resource,
            title: body.title,
            description: body.description,
            download_url: body.download_url,
            extraction_code: body.extraction_code,
            version: resource.version + 1,
            content_version: resource.content_version + 1,
            feedback_summary: {
              content_version: resource.content_version + 1,
              valid: 0,
              link_invalid: 0,
              outdated: 0,
              incomplete: 0,
              total: 0,
            },
          }
          data = resource
        } else if (url.pathname === `/api/v1/admin/resources/${resource.id}/publish`) {
          assert.equal(req.postDataJSON().expected_version, resource.version)
          resource = {
            ...resource,
            status: 'published',
            published_at: resource.updated_at,
            version: resource.version + 1,
            allowed_actions: ['offline'],
          }
          data = resource
        } else {
          failures.push(`${method} ${url.pathname}`)
          await route.abort()
          return
        }
      }
      await route.fulfill({
        status,
        headers: { 'Cache-Control': 'no-store', 'X-Request-ID': 'synthetic' },
        json: errorCode
          ? { code: status, message: '合成失败', error_code: errorCode, request_id: 'synthetic' }
          : { code: 0, message: '成功', data, request_id: 'synthetic' },
      })
    })
    await page.goto(`${base}/login`)
    await page.getByLabel('后台账号', { exact: true }).fill('synthetic')
    await page.getByLabel('口令', { exact: true }).fill('synthetic')
    await page.getByRole('button', { name: '登录后台', exact: true }).click()
    await page.waitForURL(`${base}/`)
    if (role === 'crisis_operator') {
      assert.equal(
        await page
          .getByRole('link', { name: '资料列表', exact: true, includeHidden: true })
          .count(),
        0,
      )
      await page.evaluate(() => {
        globalThis.history.pushState({}, '', '/resources')
        globalThis.dispatchEvent(new globalThis.PopStateEvent('popstate'))
      })
      await page.waitForURL(`${base}/403`)
      assert.equal(reads.length, 0)
      results.push({ role, guard: true, requests: 0 })
      await context.close()
      continue
    }
    try {
      await directory.check(page)
    } catch (error) {
      throw new Error(
        '资料目录操作失败，当前展示：' + (await page.locator('main').ariaSnapshot()).slice(0, 1800),
        { cause: error },
      )
    }
    const resourceGroup = page.getByRole('button', { name: '资料管理', exact: true })
    if ((await resourceGroup.getAttribute('aria-expanded')) !== 'true') await resourceGroup.click()
    await page.getByLabel('管理菜单').getByRole('link', { name: '资料列表', exact: true }).click()
    await page.waitForURL(base + '/resources')
    await page.getByRole('main', { name: '资料列表' }).locator('tbody tr').waitFor()
    await page.getByRole('button', { name: '投稿二维码', exact: true }).click()
    const qrDialog = page.getByRole('dialog', { name: '资料投稿二维码', exact: true })
    await qrDialog.getByText('尚未设置资料投稿二维码。', { exact: true }).waitFor()
    async function chooseQR(file) {
      const chooser = page.waitForEvent('filechooser')
      await qrDialog.getByRole('button', { name: '选择二维码图片', exact: true }).click()
      await (await chooser).setFiles(file)
    }
    const qrImage = qrDialog.getByAltText('当前资料投稿二维码')
    const file = { name: '合成二维码.png', mimeType: 'image/png', buffer: png }
    const selectedQRName = qrDialog.locator('.file-selector-name')
    await chooseQR({ ...file, buffer: Buffer.alloc(2048) })
    await qrDialog.getByRole('alert').filter({ hasText: '请选择大于 2 KB 的图片' }).waitFor()
    assert.equal(await selectedQRName.textContent(), '')
    await chooseQR(file)
    assert.equal(await selectedQRName.textContent(), file.name)
    await qrDialog.getByRole('button', { name: '上传二维码', exact: true }).click()
    await qrDialog.locator('img[src$="/1"]').waitFor()
    assert.equal(await selectedQRName.textContent(), '')
    await qrImage.evaluate((img) => img.decode())
    await chooseQR({ ...file, buffer: replacement })
    assert.equal(await selectedQRName.textContent(), file.name)
    await qrDialog.getByRole('button', { name: '更换二维码', exact: true }).click()
    await qrDialog.getByRole('alert').filter({ hasText: '上传结果尚未确认' }).waitFor()
    assert.equal(await qrImage.getAttribute('src'), '/api/v1/resource-submission-qr/images/1')
    await page.keyboard.press('Escape')
    await qrDialog.waitFor({ state: 'hidden' })
    await page.getByRole('link', { name: '分类管理', exact: true }).click()
    await page.getByRole('button', { name: `编辑分类 ${category.name}`, exact: true }).waitFor()
    await page.getByRole('link', { name: '资料列表', exact: true }).click()
    await page.getByText('二维码上传待核实', { exact: true }).waitFor()
    await page.getByRole('button', { name: '投稿二维码', exact: true }).click()
    await selectedQRName.waitFor()
    assert.equal(await selectedQRName.textContent(), file.name)
    await qrDialog.getByRole('button', { name: '用原图片重试', exact: true }).click()
    await qrDialog.locator('img[src$="/2"]').waitFor()
    assert.notEqual(qrKeys[0], qrKeys[1])
    assert.equal(reservationKeys.length, 2)
    assert.equal(staged, direct ? 2 : 0)
    assert.deepEqual(qrKeys.slice(1), Array(direct ? 3 : 2).fill(qrKeys[1]))
    await page.keyboard.press('Escape')
    await qrDialog.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '投稿二维码', exact: true }).click()
    await qrDialog.locator('img[src$="/2"]').waitFor()
    await page.keyboard.press('Escape')
    await qrDialog.waitFor({ state: 'hidden' })
    const filters = page.locator('#resource-filters')
    await filters.getByRole('combobox', { name: '分类', exact: true }).selectOption(category.id)
    await filters.getByRole('combobox', { name: '状态', exact: true }).selectOption('published')
    const filtered = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        url.pathname === '/api/v1/admin/resources' &&
        url.searchParams.get('category_id') === category.id &&
        url.searchParams.get('status') === 'published' &&
        url.searchParams.get('q') === 'img'
      )
    })
    await filters.getByLabel('关键词').fill('img')
    await filtered
    await page.locator('tbody tr').waitFor()
    const cleared = page.waitForResponse((r) => {
      const u = new URL(r.url())
      return (
        u.pathname === '/api/v1/admin/resources' &&
        !u.searchParams.has('category_id') &&
        u.searchParams.get('q') === 'img' &&
        u.searchParams.get('status') === 'published'
      )
    })
    await filters.getByRole('combobox', { name: '分类', exact: true }).selectOption('')
    await cleared
    await filters.getByLabel('关键词').fill('')
    await filters.getByRole('combobox', { name: '状态', exact: true }).selectOption('')
    await page.locator('tbody tr').waitFor()
    assert.equal(await page.locator('.admin-shell').count(), 1, '只渲染一个管理工作区')
    assert.equal(await page.locator('tbody img').count(), 0)
    for (const theme of ['light', 'dark']) {
      await page.locator('.floating-notice').first().waitFor({ state: 'hidden' })
      await page.locator(`input[value="${theme}"]`).check({ force: true })
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        const name = `${role}-${theme}-${width}-list.png`
        await page.screenshot({
          path: path.join(output, name),
          fullPage: true,
          animations: 'disabled',
        })
        screenshots.push(name)
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.getByRole('button', { name: `查看资料 ${resource.title}`, exact: true }).click()
    await page.getByRole('button', { name: '下架后编辑', exact: true }).click()
    await page.getByLabel('下架理由（1–500字）').fill('更新合成资料')
    await page.getByRole('button', { name: '确认下架', exact: true }).click()
    await page.getByRole('button', { name: '确认保存', exact: true }).waitFor()
    await page.getByLabel('标题（1–100字）').fill('已更新的合成资料')
    await page.getByRole('button', { name: '确认保存', exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: '上架', exact: true }).waitFor()
    assert.equal(resource.status, 'offline')
    if (role === 'review_operator') {
      // 第二个页面保存新稿时，第一页面仍停留在原列表版本。
      await page.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const other = await context.newPage()
      other.setDefaultTimeout(10000)
      other.on('pageerror', (error) => errors.push(error.message))
      await other.goto(base + '/resources')
      await other.getByRole('button', { name: '编辑', exact: true }).click()
      await other.getByLabel('标题（1–100字）').fill('另一个页面提交的新稿')
      await other.getByLabel('下载链接（HTTP/HTTPS）').fill('https://example.test/changed')
      await other.getByRole('button', { name: '确认保存', exact: true }).click()
      await other.getByRole('dialog').getByRole('button', { name: '上架', exact: true }).waitFor()
      await page.locator('tbody').getByText('已更新的合成资料', { exact: true }).waitFor()
      await page.locator('tbody').getByRole('button', { name: '上架', exact: true }).click()
      const latest = page.getByRole('dialog')
      await latest.getByRole('alert').filter({ hasText: '资料版本已变化' }).waitFor()
      await latest.getByText('下载链接：https://example.test/changed', { exact: true }).waitFor()
      await latest.getByRole('heading', { name: '另一个页面提交的新稿' }).first().waitFor()
      assert.equal(
        writes.some((item) => item.path.endsWith('/publish')),
        false,
      )
      await other.close()
    }
    await page.getByRole('dialog').getByRole('button', { name: '上架', exact: true }).click()
    await page.getByRole('button', { name: '下架后编辑', exact: true }).waitFor()
    assert.deepEqual(
      writes
        .filter((item) => item.path.startsWith('/api/v1/admin/resources/'))
        .map((item) => item.path.split('/').at(-1)),
      role === 'review_operator'
        ? ['offline', 'content', 'content', 'publish']
        : ['offline', 'content', 'publish'],
    )
    await page.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await page.locator('tbody tr').waitFor()
    failList = true
    await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('focus')))
    await page.getByRole('alert').filter({ hasText: '服务暂不可用' }).waitFor()
    assert.equal(await page.getByText('暂无符合条件的资料', { exact: true }).count(), 0)
    await page.getByRole('link', { name: '分类管理', exact: true }).click()
    await page.getByRole('button', { name: `编辑分类 ${category.name}`, exact: true }).click()
    await page.getByLabel('启用此分类').uncheck()
    await page.getByRole('button', { name: '确认保存', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: '分类仍被资料引用' }).waitFor()
    assert.equal(await page.getByLabel('启用此分类').isChecked(), false)
    const name = `${role}-category-conflict.png`
    await page.screenshot({ path: path.join(output, name), fullPage: true, animations: 'disabled' })
    screenshots.push(name)
    assert.deepEqual(errors, [])
    results.push({ role, operations: reads, writes: writes.length, pageErrors: errors })
    await context.close()
  }
  assert.deepEqual(failures, [])
} finally {
  await browser.close()
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      { synthetic: true, realBackend: false, results, screenshots, failures },
      null,
      2,
    ),
  )
}
console.log('资料广场浏览器合成回归通过', {
  output,
  cases: results.length,
  screenshots: screenshots.length,
})
