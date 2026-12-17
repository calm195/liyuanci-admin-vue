import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import process from 'node:process'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'

// 页面、弹窗和原生选项层须由真实浏览器驱动；所有业务数据均在本机合成。
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1')
const id = (n) => '70000000-0000-4000-8000-' + String(n).padStart(12, '0')
const admin = {
  token: 'browser-demo',
  account: { id: id(1), login_name: '合成回归', active: true, roles: ['super_admin'], version: 1 },
}
const course = {
  id: id(2),
  course_id: id(3),
  course_name: '数据结构',
  body: '每周都安排了上机实践。',
  created_at: '2026-12-17T00:00:00Z',
  status: 'pending',
  version: 4,
}
const offering = {
  id: course.id,
  offering_id: id(4),
  teacher_name: '林老师',
  college_name: '计算机学院',
  course_name: course.course_name,
  body: '课堂上会有小组讨论。',
  created_at: course.created_at,
  status: 'pending',
  version: 2,
}
const wordlist = {
  id: id(5),
  kind: 'school',
  version: 1,
  status: 'published',
  base_effective_id: null,
}
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true })
  page.setDefaultTimeout(7000)
  const errors = []
  const reads = []
  const headers = []
  const reportSizes = []
  const report = {
    id: id(6),
    status: 'open',
    created_at: course.created_at,
    type_label: '内容不实',
    version: 1,
    comment: { ...course, status: 'published' },
  }
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const reply = (data) =>
      route.fulfill({ json: { code: 0, message: '成功', request_id: 'demo', data } })
    if (path === '/api/v1/admin/session') return reply(admin)
    if (await handleSessionAndDashboard(route)) return
    if (path === '/api/v1/admin/report-types') return reply({ version: 1, items: [] })
    if (path === '/api/v1/admin/wordlists')
      return reply({
        items: [wordlist],
        next_cursor: null,
        heads: ['school', 'ordinary_violation', 'crisis'].map((kind) => ({
          kind,
          version: 1,
          effective_id: kind === 'school' ? wordlist.id : null,
        })),
      })
    if (path === '/api/v1/admin/wordlists/' + wordlist.id)
      return reply({ ...wordlist, entries: ['演示词条'] })
    if (
      path === '/api/v1/admin/learning/course-comments' ||
      path === '/api/v1/admin/learning/comments'
    ) {
      const scope = url.searchParams.get('source')
      const items =
        scope === 'all' ? [course, offering] : scope === 'course' ? [course] : [offering]
      headers.push(request.headers()['x-learning-comment-search'])
      if (url.search.includes(encodeURIComponent('上机实践'))) errors.push('搜索词进入网址')
      reads.push([scope, url.searchParams.get('limit')])
      return reply({
        items,
        total: items.length,
        page: 1,
        page_size: Number(url.searchParams.get('limit')),
      })
    }
    if (path === '/api/v1/admin/learning/course-comments/' + course.id) return reply(course)
    if (path === '/api/v1/admin/learning/comments/' + offering.id) return reply(offering)
    const reports = '/api/v1/admin/learning/course-comment-reports'
    if (path === reports) {
      const limit = Number(url.searchParams.get('limit'))
      reportSizes.push(limit)
      return reply({ items: [report], total: 1, page: 1, page_size: limit })
    }
    if (path === reports + '/' + report.id) return reply(report)
    if (path === reports + '/' + report.id + '/decision' && request.method() === 'POST') {
      report.version++
      return route.fulfill({
        status: 409,
        json: { code: 409, error_code: 'CONFLICT', message: '状态已变化', request_id: 'demo' },
      })
    }
    errors.push(path)
    return route.abort()
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: '未保存的修改', exact: true })
  const checkFocus = async (el) => el.evaluate((node) => node === globalThis.document.activeElement)
  const hasRing = async (el) =>
    el.evaluate((node) => {
      const style = globalThis.getComputedStyle(node)
      return (
        style.outlineStyle === 'solid' &&
        style.outlineWidth === '2px' &&
        style.outlineOffset === '2px'
      )
    })
  await page.goto(base + '/report-types')
  const skip = page.getByRole('link', { name: '跳到页面内容' })
  await skip.focus()
  await skip.press('Enter')
  await page.waitForURL('**/report-types#workspace-content')
  await button('新增类型').click()
  const input = page.getByLabel('名称', { exact: true })
  await input.click()
  await input.fill('示例名称')
  assert.equal(await hasRing(input), false)
  await page.keyboard.press('Tab')
  const select = page.getByLabel('适用范围', { exact: true })
  assert.ok(await checkFocus(select))
  assert.ok(await hasRing(select))
  await select.click()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Escape')
  assert.equal(await select.inputValue(), 'general')
  await select.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  assert.equal(await select.inputValue(), 'learning_course_comment')
  await input.click()
  await input.evaluate((el) => el.setSelectionRange(1, 3))
  await button('取消').click()
  await dialog.locator('.discard-continue:focus').waitFor()
  const close = dialog.locator('.el-message-box__headerbtn')
  assert.equal(await page.locator('.discard-changes-dialog').evaluate((el) => el.offsetWidth), 442)
  // 弹窗进场时位置会变化，在同一帧核对按钮与图标的相对位置。
  const [box, icon] = await close.evaluate((button) => [
    button.getBoundingClientRect().toJSON(),
    button.querySelector('svg').getBoundingClientRect().toJSON(),
  ])
  assert.equal(box.width, 32)
  assert.equal(box.height, 32)
  assert.equal(icon.width, 20)
  assert.ok(Math.abs(box.x + 16 - (icon.x + 10)) < 1)
  assert.ok(Math.abs(box.y + 16 - (icon.y + 10)) < 1)
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab']) {
    await page.keyboard.press(key)
    assert.ok(await dialog.evaluate((el) => el.contains(globalThis.document.activeElement)))
  }
  await page.mouse.click(8, 8)
  await dialog.waitFor()
  await page.goBack()
  await page.waitForURL('**/report-types')
  await dialog.waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.locator('#dictionary-editor input:focus').waitFor()
  assert.deepEqual(await input.evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), [
    '示例名称',
    1,
    3,
  ])
  await button('取消').click()
  await dialog.locator('.discard-continue:focus').waitFor()
  await page.keyboard.press('Enter')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await input.inputValue(), '示例名称')
  await button('取消').click()
  await close.click()
  await dialog.waitFor({ state: 'hidden' })
  await button('取消').click()
  await button('放弃修改').click()
  await input.waitFor({ state: 'hidden' })
  await button('新增类型').click()
  await button('取消').click()
  await input.waitFor({ state: 'hidden' })
  await page.goto(base + '/wordlists')
  await button('编辑词单').click()
  await button('新增词条').click()
  await page.getByLabel('词条文本').fill('合成新词')
  await button('确认词条').click()
  await page.getByText('有未保存的词条修改。').waitFor()
  const other = page.locator('.wordlist-kinds button[aria-pressed="false"]').first()
  const next = await other.innerText()
  await other.click()
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /词库的修改尚未保存/)
  await button('继续编辑').click()
  await page.getByText('合成新词', { exact: true }).waitFor()
  await other.click()
  await button('放弃修改').click()
  await page.getByRole('button', { name: next, pressed: true }).waitFor()
  assert.equal(await page.getByText('合成新词', { exact: true }).count(), 0)
  await page.goto(base + '/safety/reports?source=course-comments')
  const draft = page.getByLabel('处理说明', { exact: true })
  const pageSize = page.locator('.page-size-select select')
  await draft.waitFor()
  await skip.focus()
  await skip.press('Enter')
  await page.waitForURL('**/reports?source=course-comments#workspace-content')
  await page.goBack()
  await page.goForward()
  await page.waitForURL('**/reports?source=course-comments#workspace-content')
  await draft.fill('合成举报说明')
  await button('下架并结案').click()
  await button('重新核对').waitFor()
  assert.ok(await button('下架并结案').isDisabled())
  assert.equal(await draft.inputValue(), '合成举报说明')
  await button('重新核对').click()
  await page.getByText('待处置 · 举报版本 2').waitFor()
  assert.ok(await button('下架并结案').isEnabled())
  assert.equal(await draft.inputValue(), '合成举报说明')
  await pageSize.selectOption('50')
  await dialog.waitFor()
  await page.goBack()
  await page.waitForURL('**/reports?source=course-comments')
  await button('继续编辑').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await pageSize.inputValue(), '20')
  assert.equal(await draft.inputValue(), '合成举报说明')
  await pageSize.selectOption('50')
  await button('放弃修改').click()
  await dialog.waitFor({ state: 'hidden' })
  await draft.waitFor()
  assert.equal(await pageSize.inputValue(), '50')
  assert.equal(await draft.inputValue(), '')
  assert.deepEqual(reportSizes, [20, 50])
  await page.goto(base + '/learning/comment-reviews')
  await page.getByRole('region', { name: '课程短评案件详情' }).waitFor()
  await page.getByRole('button', { name: /林老师/ }).click()
  await page.getByRole('region', { name: '授课体验案件详情' }).waitFor()
  await page.getByLabel('评论对象').selectOption('course')
  await page.getByRole('region', { name: '课程短评案件详情' }).waitFor()
  await page.locator('.page-size-select select').selectOption('50')
  await page.locator('.queue-list button[aria-pressed="true"]').waitFor()
  assert.deepEqual(reads, [
    ['all', '20'],
    ['course', '20'],
    ['course', '50'],
  ])
  await page.getByPlaceholder('课程、老师或正文').fill(' 上机实践 ')
  await button('查询').click()
  await page.locator('.queue-list button[aria-pressed="true"]').waitFor()
  assert.equal(headers.at(-1), encodeURIComponent('上机实践'))
  await button('重置').click()
  await page.getByRole('button', { name: /林老师/ }).waitFor()
  assert.equal(headers.at(-1), undefined)
  assert.equal(headers.length, 5)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('html.dark').waitFor()
  assert.equal(
    await page
      .locator('html')
      .evaluate((el) => globalThis.getComputedStyle(el).getPropertyValue('--accent-color').trim()),
    '#6fe5c4',
  )
  for (const [width, height] of [
    [640, 360],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
    )
  }
  await button('处理审核').tap()
  await page.getByRole('textbox', { name: '审核说明' }).fill('合成意见')
  await button('取消').tap()
  await dialog.waitFor()
  assert.ok((await page.locator('.discard-changes-dialog').boundingBox()).width <= 292)
  await button('继续编辑').tap()
  await dialog.waitFor({ state: 'hidden' })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('html:not(.dark)').waitFor()
  assert.deepEqual(errors, [])
  process.stdout.write(
    '管理端交互检查通过，覆盖焦点、原生选项、锚点后退、弃稿确认、举报冲突与页长、词库切换、同编号评论、筛选、窄屏、触控及系统外观。\n',
  )
} finally {
  await browser.close()
}
