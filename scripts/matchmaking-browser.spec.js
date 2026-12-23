import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '只允许本机合成回归')
const fixture = JSON.parse(
  await readFile(
    new URL('../src/services/matchmaking.contract.spec.json', import.meta.url),
    'utf8',
  ),
)
const output = await mkdtemp(path.join(tmpdir(), 'matchmaking-browser-'))
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'America/Los_Angeles',
  })
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  const errors = []
  const unexpected = []
  const commands = []
  const workspace = globalThis.structuredClone(fixture.workspace.data)
  const activity = workspace.activity
  const endpoint = `/api/v1/admin/matchmaking/activities/${activity.id}`
  let failOnce = true
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => dialog.accept())
  let signedIn = false
  const library = []
  let taskWrites = 0
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const pathname = url.pathname
    let data
    const restore =
      signedIn && request.method() === 'GET' && url.pathname === '/api/v1/admin/session'
    if (!restore && (await handleSessionAndDashboard(route))) return
    if (restore || url.pathname === '/api/v1/admin/sessions') {
      signedIn = true
      data = {
        token: 'synthetic-matchmaking-token',
        account: {
          id: 'synthetic',
          login_name: '包分配合成回归',
          version: 1,
          active: true,
          roles: ['review_operator'],
        },
      }
    } else if (pathname === '/api/v1/admin/matchmaking/task-library') {
      if (request.method() === 'GET') data = { items: library, total: library.length }
      else {
        assert.equal(request.method(), 'POST')
        assert.ok(request.headers()['idempotency-key'])
        const input = request.postDataJSON()
        assert.equal(input.body, '图书馆散步')
        taskWrites++
        const id = 'aa110000-0000-4000-8000-000000000010'
        library.push({ ...input, id, version: 1 })
        data = { id }
      }
    } else if (request.method() === 'GET' && pathname === endpoint) data = workspace
    else if (request.method() === 'GET' && pathname === '/api/v1/admin/matchmaking/activities')
      data = { items: [activity], total: 1 }
    else if (request.method() === 'PUT' && pathname === endpoint) {
      const body = request.postDataJSON()
      commands.push({ key: request.headers()['idempotency-key'], body })
      if (failOnce) {
        failOnce = false
        await route.abort('failed')
        return
      }
      assert.deepEqual(
        Object.keys(body).sort(),
        [
          'expected_version',
          'title',
          'description',
          'days',
          'registration_opens_at',
          'registration_closes_at',
          'results_at',
          'starts_at',
          'ends_at',
        ].sort(),
      )
      assert.equal(body.expected_version, activity.version)
      Object.assign(activity, body, { version: activity.version + 1 })
      data = { id: activity.id }
    } else if (pathname === `${endpoint}/publish`) {
      assert.equal(request.postDataJSON().expected_version, activity.version)
      Object.assign(activity, {
        status: 'published',
        phase: 'registration',
        version: activity.version + 1,
      })
      data = { id: activity.id }
    } else if (pathname === `${endpoint}/enrollments/${workspace.enrollments[0].id}/review`) {
      const body = request.postDataJSON()
      assert.equal(body.expected_version, workspace.enrollments[0].version)
      assert.equal(body.decision, 'approved')
      Object.assign(workspace.enrollments[0], {
        status: 'approved',
        eligible: true,
        version: body.expected_version + 1,
      })
      data = { id: workspace.enrollments[0].id }
    } else {
      unexpected.push(`${request.method()} ${pathname}`)
      await route.fulfill({ status: 404, json: { code: 404 } })
      return
    }
    await route.fulfill({
      json: { code: 0, message: '合成响应', request_id: 'synthetic-browser', data },
    })
  })
  await page.goto(`${base}/login`)
  await page.getByLabel('后台账号').fill('synthetic')
  await page.getByLabel('口令', { exact: true }).fill('synthetic-password')
  await page.getByRole('button', { name: '登录后台', exact: true }).click()
  await page.waitForURL(`${base}/`)
  const menu = page.getByRole('navigation', { name: '管理菜单' })
  const activities = menu.getByRole('link', { name: '活动列表', exact: true })
  if (!(await activities.isVisible()))
    await menu.getByRole('button', { name: '包分配', exact: true }).click()
  await activities.click()
  await page
    .getByRole('row')
    .filter({ hasText: activity.title })
    .getByRole('button', { name: '管理活动', exact: true })
    .click()
  assert.equal(await page.getByLabel('首日任务开始').inputValue(), '2026-12-07T09:00')
  await page.getByLabel('活动名称', { exact: true }).fill('一起度过冬天')
  await page.getByRole('button', { name: '保存活动草稿', exact: true }).click()
  await page.getByRole('button', { name: '核实本次操作', exact: true }).waitFor()
  assert.equal(await page.getByLabel('活动名称', { exact: true }).isDisabled(), true)
  // 路由离开只清展示，返回后继续保留原始命令与输入快照。
  await page
    .getByRole('navigation', { name: '管理菜单' })
    .getByRole('link', { name: '首页', exact: true })
    .click()
  await page.waitForURL(`${base}/`)
  if (!(await activities.isVisible()))
    await menu.getByRole('button', { name: '包分配', exact: true }).click()
  await activities.click()
  await page.getByRole('button', { name: '核实本次操作', exact: true }).waitFor()
  assert.equal(await page.getByLabel('活动名称', { exact: true }).inputValue(), '一起度过冬天')
  assert.equal(await page.getByRole('button', { name: '返回活动列表' }).isDisabled(), true)
  await page.getByRole('button', { name: '核实本次操作', exact: true }).click()
  await page.getByRole('heading', { name: '一起度过冬天', exact: true }).waitFor()
  assert.equal(commands.length, 2)
  assert.deepEqual(commands[0], commands[1])
  assert.equal(commands[1].body.starts_at, '2026-12-07T01:00:00.000Z')
  await page.getByRole('button', { name: '发布活动', exact: true }).click()
  await page.getByText('发布活动已成功，当前状态已刷新。', { exact: true }).waitFor()
  const settings = page.getByRole('region', { name: '活动设置', exact: true })
  await settings.getByText('一起度过冬天', { exact: true }).waitFor()
  assert.equal(await settings.getByLabel('活动名称', { exact: true }).count(), 0)
  await page.getByRole('button', { name: '报名审核', exact: true }).click()
  await page.getByRole('button', { name: '查看与审核', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '通过报名', exact: true }).isEnabled(), true)
  await page.getByRole('button', { name: '通过报名', exact: true }).click()
  await page.getByRole('cell', { name: '已通过', exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'matchmaking-desktop.png'), fullPage: true })
  // 冻结标记来自全部历史，不依赖当前分页是否包含已发布关系。
  workspace.templates_locked = true
  workspace.pairs = []
  workspace.pair_total = 21
  await page.getByRole('button', { name: '返回活动列表' }).click()
  await page
    .getByRole('row')
    .filter({ hasText: activity.title })
    .getByRole('button', { name: '管理活动', exact: true })
    .click()
  await page.getByRole('button', { name: '每日任务', exact: true }).click()
  await page.getByText('已有配对结果发布，活动任务池与模板已冻结。', { exact: true }).waitFor()
  assert.equal(
    await page.getByRole('button', { name: '保存任务模板', exact: true }).isDisabled(),
    true,
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '保存任务模板', exact: true }).scrollIntoViewIfNeeded()
  assert.ok(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth + 1,
    ),
    '窄屏不出现整页横向溢出',
  )
  await page.screenshot({ path: path.join(output, 'matchmaking-mobile.png'), fullPage: true })
  await page.goto(base + '/matchmaking/task-library')
  await page.getByRole('button', { name: '新建任务', exact: true }).click()
  const taskEditor = page.locator('#library-editor')
  await taskEditor.locator('textarea').fill('图书馆散步')
  await page.getByRole('button', { name: '保存任务', exact: true }).click()
  await taskEditor.waitFor({ state: 'detached' })
  await page.getByText('图书馆散步', { exact: true }).first().waitFor()
  assert.equal(taskWrites, 1)
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  await writeFile(
    path.join(output, 'result.json'),
    JSON.stringify(
      {
        boundary: '全部业务接口为本地合成拦截，不连接真实后端',
        checks: [
          '审核岗导航',
          '北京时间与异地时区',
          '详情更新字段白名单',
          '未知结果原键重试',
          '离页重入保留原始命令',
          '活动发布冻结',
          '待审核资格语义',
          '跨分页模板冻结',
          '桌面与窄屏',
          '任务库新建提交一次，成功关窗并显示已保存任务',
        ],
        pageErrors: errors,
      },
      null,
      2,
    ),
  )
  process.stdout.write(`包分配浏览器合成回归通过：${output}\n`)
  await context.close()
} finally {
  await browser.close()
}
