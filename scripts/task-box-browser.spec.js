import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '只允许本机合成回归')
const output = await mkdtemp(path.join(tmpdir(), 'task-box-browser-'))
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const event = {
  id: '00000000-0000-4000-8000-100000000001',
  name: '冬日任务盒',
  description: '共同写下冬天的小愿望。',
  category: '冬日心愿',
  tag: '#冬日任务盒',
  starts_at: '2026-12-15T02:00:00Z',
  opens_at: '2026-12-25T12:00:00Z',
  server_time: '2026-12-22T08:00:00Z',
  kinds: ['运动', '探索', '记录'],
  phase: 'collecting',
  enabled: true,
  version: 3,
}
const old = {
  ...event,
  id: '00000000-0000-4000-8000-100000000002',
  phase: 'closed',
  enabled: false,
  starts_at: '2025-11-15T08:00:00Z',
  opens_at: '2025-12-01T08:00:00Z',
}
const events = [
  event,
  {
    ...event,
    id: '00000000-0000-4000-8000-100000000003',
    name: '春日企划',
    tag: '#春日企划',
    category: '春日愿望',
    starts_at: '2027-03-01T02:00:00Z',
    opens_at: '2027-03-20T10:00:00Z',
    phase: 'scheduled',
  },
  old,
]
const eventLogs = [
  { ...event, action: 'update', created_at: '2026-12-16T02:00:00Z' },
  { ...event, action: 'toggle', version: 2, created_at: '2026-12-14T02:00:00Z' },
  { ...event, action: 'create', version: 1, enabled: false, created_at: '2026-12-13T02:00:00Z' },
]
const task = { id: 'q1', status: 'approved', body: '骑车去看一场日落', kind: '探索', version: 2 }
const feedback = {
  id: 'fb',
  status: 'approved',
  version: 2,
  body: '我去了湖边骑行。',
  image_ids: ['p1', 'p2', 'p3'],
}
const wish = {
  id: 'wish',
  event_id: old.id,
  title: '周末要做些什么？',
  owner_id: 'owner',
  owner_label: '小林',
  body: '想在学校附近走走。',
  comments: [{ id: 'root', body: '期待开盒' }],
  tasks: [
    task,
    {
      ...task,
      id: 'q2',
      feedback,
      replies: [{ id: 'reply', status: 'approved', body: '很漂亮！' }],
    },
  ],
}
const review = {
  ...feedback,
  version: 1,
  event_name: old.name,
  opens_at: old.opens_at,
  type: 'feedback',
  status: 'pending',
  created_at: event.server_time,
  title: wish.title,
  wish_id: wish.id,
  task_id: 'q2',
  task_version: task.version,
  task_body: task.body,
}
const sample = (items) => ({ items, total: items.length, page: 1, page_size: 10 })
const errors = [],
  unexpected = [],
  images = [],
  decisions = []
let imageBlocked = true
let role = 'both'
const reviewActions = []
const wishesRead = []
const caseData = {
  id: 'private-case',
  kind: 'wish',
  event_name: event.name,
  task_box_event_id: event.id,
  status: 'human_required',
  version: 3,
  content_version: 5,
  created_at: event.server_time,
}
const readHeader = 'x-task-box-read-version'
const taskEndpoint = '/api/v1/admin/task-box-reviews'

try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    timezoneId: 'America/Los_Angeles',
  })
  page.setDefaultTimeout(9000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const send = (data) =>
      route.fulfill({
        headers: req.headers()[readHeader] === '2' ? { [readHeader]: '2' } : {},
        json: { code: 0, message: '成功', request_id: 'test', data },
      })
    if (url.pathname === '/api/v1/admin/session')
      return send({
        token: 'sample',
        account: {
          id: 'operator',
          login_name: '活动审核员',
          version: 1,
          active: true,
          roles: role === 'both' || role === 'review' ? ['review_operator'] : [],
          community_permissions:
            role === 'both'
              ? ['task_box_history', 'task_box_configuration']
              : role === 'history'
                ? ['task_box_history']
                : role === 'config'
                  ? ['task_box_configuration']
                  : [],
        },
      })
    if (await handleSessionAndDashboard(route)) return
    const headers = req.headers()
    assert.equal(headers['x-task-box-version'], '1')
    assert.equal(headers.authorization, 'Bearer sample')
    if (req.method() !== 'GET') assert.ok(headers['idempotency-key'])
    const endpoint = '/api/v1/admin/task-box-events'
    if (url.pathname === endpoint && req.method() === 'GET') return send(sample(events))
    if (req.method() === 'PUT' && url.pathname === endpoint + '/' + events[1].id) {
      const body = req.postDataJSON()
      const { id, phase, version, enabled, server_time, ...original } = events[1]
      assert.deepEqual(body, {
        ...original,
        kinds: ['我的建议', '好好照顾自己', '去看点新的', '学点新东西'],
        expected_version: version,
      })
      events[1] = {
        ...original,
        kinds: body.kinds,
        id,
        phase,
        version: version + 1,
        enabled,
        server_time,
      }
      return send(events[1])
    }
    if (url.pathname === endpoint + '/' + event.id + '/enabled') {
      const data = req.postDataJSON()
      assert.deepEqual(data, { enabled: !event.enabled, expected_version: event.version })
      event.phase = data.enabled ? 'collecting' : 'paused'
      event.enabled = data.enabled
      event.version++
      eventLogs.unshift({ ...event, action: 'toggle', created_at: event.server_time })
      return send(event)
    }
    if (url.pathname === endpoint + '/' + old.id + '/history')
      return send({
        ...sample([wish]),
        event: old,
        logs: [{ action: 'create', version: 1, created_at: old.starts_at }],
      })
    if (url.pathname === endpoint + '/' + event.id + '/history')
      return send({
        ...sample([{ ...wish, event_id: event.id }]),
        event,
        logs: eventLogs,
      })
    for (const period of [old, event]) {
      const basePath = endpoint + '/' + period.id + '/wishes'
      if (!url.pathname.startsWith(basePath)) continue
      assert.equal(headers[readHeader], '2')
      assert.ok(['history', 'both'].includes(role))
      wishesRead.push(url.pathname)
      const summary = {
        wish_id: wish.id,
        title: wish.title,
        owner_label: wish.owner_label,
        task_count: 2,
        ...(period === old && { comment_count: 4 }),
      }
      const meta = { event_id: period.id, phase: period.phase, server_time: period.server_time }
      if (url.pathname === basePath) {
        const matched = !(
          url.searchParams.get('q') && !wish.owner_label.includes(url.searchParams.get('q'))
        )
        return send({ ...sample(matched ? [summary] : []), ...meta })
      }
      const wishPath = basePath + '/' + wish.id
      if (url.pathname === wishPath)
        return send({
          ...meta,
          ...summary,
          version: 1,
          opens_at: period.opens_at,
          body: wish.body,
          ...(period === old && { completed_count: 1 }),
        })
      assert.equal(period.id, old.id)
      if (url.pathname === wishPath + '/tasks')
        return send(
          sample([
            { ...task, reply_count: 0 },
            { ...task, id: 'q2', feedback, reply_count: 1 },
          ]),
        )
      if (url.pathname === wishPath + '/comments')
        return send(
          sample([
            { ...wish.comments[0], kind: 'comment' },
            { id: 'more', kind: 'author_supplement', body: '作者说明' },
          ]),
        )
      if (url.pathname === wishPath + '/tasks/q2/replies') {
        assert.equal(url.searchParams.get('expected_version'), '2')
        return send(sample(wish.tasks[1].replies))
      }
    }
    if (url.pathname === '/api/v1/admin/moderation-tasks') {
      const comment = url.searchParams.get('kind') === 'task_box_comment'
      return send({
        ...sample(
          url.searchParams.has('count_only')
            ? []
            : [{ ...caseData, kind: comment ? 'wish_comment' : 'wish' }],
        ),
        next_cursor: null,
      })
    }
    if (url.pathname === '/api/v1/admin/moderation-tasks/private-case')
      return send({ ...caseData, title: wish.title, body: '审核原文' })
    if (url.pathname === '/api/v1/admin/moderation-tasks/private-case/decision') {
      reviewActions.push({ key: headers['idempotency-key'], data: req.postDataJSON() })
      if (reviewActions.length === 1) return route.abort()
      return send({ content_decision: 'approved', business_outcome: 'cancelled', version: 4 })
    }
    if (url.pathname === taskEndpoint) {
      assert.equal(headers[readHeader], '2')
      if (url.searchParams.has('count_only')) return send(sample([]))
      if (url.searchParams.get('type') === 'reply' && url.searchParams.get('status') === 'approved')
        return send(
          sample([
            { ...review, type: 'reply', body: '同版回复', status: 'approved', image_ids: [] },
          ]),
        )
      if (url.searchParams.get('type') === 'task' && url.searchParams.get('status') === 'pending')
        return send(
          sample([
            {
              ...task,
              type: 'task',
              status: 'pending',
              wish_id: wish.id,
              title: wish.title,
              created_at: event.server_time,
              event_name: event.name,
              opens_at: event.opens_at,
              sealed_preview_version: 1,
              label: '小鲤鱼',
            },
          ]),
        )
      return send(
        sample(
          url.searchParams.get('type') === 'feedback' &&
            url.searchParams.get('status') === review.status
            ? [review]
            : [],
        ),
      )
    }
    if (url.pathname === '/api/v1/admin/task-box-reviews/fb/decision') {
      decisions.push(req.postDataJSON())
      review.status = 'approved'
      review.version++
      return send({
        id: review.id,
        type: review.type,
        status: review.status,
        version: review.version,
      })
    }
    if (url.pathname.startsWith('/api/v1/task-box-feedback-images/')) {
      assert.equal(url.searchParams.get('feedback_id'), 'fb')
      assert.ok(['1', '2'].includes(url.searchParams.get('expected_version')))
      images.push(url.pathname)
      if (imageBlocked && url.pathname.endsWith('p3'))
        return route.fulfill({ status: 404, json: {} })
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      })
    }
    unexpected.push(url.pathname)
    return route.fulfill({ status: 404, json: {} })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  async function capture(file) {
    await page.evaluate(async () => {
      await globalThis.document.fonts.ready
      await new Promise((resolve) => globalThis.requestAnimationFrame(resolve))
    })
    await page.screenshot({
      path: path.join(output, file + '.png'),
      animations: 'disabled',
      fullPage: true,
    })
    assert.equal(
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
      true,
      file + ' 不应出现页面水平滚动',
    )
  }
  await page.goto(base + '/operations/task-box-events')
  await page.waitForURL(base + '/task-box/events')
  const currentRow = page
    .locator('tbody tr')
    .filter({ has: page.locator('[datetime="' + event.opens_at + '"]') })
  const toggle = currentRow.getByRole('switch')
  await toggle.waitFor()
  const nav = page.getByRole('navigation', { name: '管理菜单' })
  const group = nav
    .locator('.navigation-group')
    .filter({ has: page.getByRole('button', { name: '任务盒', exact: true }) })
  assert.deepEqual(await group.getByRole('link').allTextContents(), [
    '活动列表',
    '操作历史',
    '关联心愿盒',
    '任务盒审核',
  ])
  assert.deepEqual(await page.getByRole('columnheader').allTextContents(), [
    '活动名称',
    '开始时间',
    '开盒时间',
    '类别',
    '标签',
    '阶段',
    '开关',
    '操作',
  ])
  assert.match(await currentRow.locator('[data-label="开盒时间"]').innerText(), /20:00:00/)
  assert.doesNotMatch(await page.locator('main').innerText(), /北京时间|00000000-0000/)
  const opening = await currentRow.locator('[data-label="开盒时间"]').innerText()
  await capture('events')
  await button('编辑').first().click()
  assert.equal(await page.getByLabel('开盒时间').isDisabled(), true)
  await page.keyboard.press('Escape')
  await page.locator('#box-editor').waitFor({ state: 'detached' })
  await button('编辑').nth(1).click()
  await button('套用新年模板').click()
  await button('保留原类别').click()
  assert.equal(await page.getByLabel('任务类别 1', { exact: true }).inputValue(), event.kinds[0])
  await button('套用新年模板').click()
  await button('确认替换').click()
  await button('上移第 2 个类别').click()
  await page.getByLabel('任务类别 1', { exact: true }).fill('我的建议')
  await button('删除第 5 个类别').click()
  await capture('custom-kinds')
  await button('保存配置').click()
  await page.locator('#box-editor').waitFor({ state: 'detached' })
  await toggle.focus()
  await page.keyboard.press('Space')
  await currentRow.getByRole('switch', { checked: false }).waitFor()
  assert.equal(event.phase, 'paused')
  assert.equal(await currentRow.locator('[data-label="开盒时间"]').innerText(), opening)
  await currentRow.getByRole('link', { name: '历史', exact: true }).click()
  await page.waitForURL(base + '/task-box/history?event=' + event.id)
  await page.getByRole('heading', { name: '提前停收', exact: true }).waitFor()
  assert.equal(await page.getByText(wish.title, { exact: true }).count(), 0)
  await page.getByText('当时配置', { exact: true }).first().click()
  assert.doesNotMatch(await page.locator('main').innerText(), /北京时间|00000000-0000/)
  await group.getByRole('link', { name: '关联心愿盒' }).click()
  await button('查看').waitFor()
  assert.equal(wishesRead.length, 1)
  assert.deepEqual(await page.getByRole('columnheader').allTextContents(), [
    '标题',
    '任务数',
    '评论数',
    '作者',
    '操作',
  ])
  assert.equal(await page.locator('[data-label=评论数]').innerText(), '未开盒')
  await button('查看').focus()
  await page.keyboard.press('Enter')
  await page.getByText(wish.body, { exact: true }).waitFor()
  assert.equal(wishesRead.length, 2)
  assert.equal(await page.getByText(task.body, { exact: true }).count(), 0)
  assert.equal(await page.getByLabel('完成进度').count(), 0)
  await page.keyboard.press('Escape')
  await page.getByText(wish.body, { exact: true }).waitFor({ state: 'detached' })
  assert.equal(
    await button('查看').evaluate((el) => el === globalThis.document.activeElement),
    true,
  )
  await page.getByRole('combobox', { name: /^活动期次/u }).selectOption(old.id)
  await page.waitForURL(base + '/task-box/wishes?event=' + old.id)
  await page
    .locator('td[data-label=评论数]')
    .getByText('4', { exact: true })
    .or(page.locator('td[data-label=评论数]').filter({ hasText: '4' }))
    .first()
    .waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await capture('history-mobile')
  await button('查看').click()
  await page
    .getByText(/反馈图片已不可用/)
    .first()
    .waitFor()
  await page.locator('[data-label=评论数]').waitFor({ state: 'detached' })
  assert.equal(await page.getByText(feedback.body, { exact: true }).count(), 0)
  imageBlocked = false
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await button('查看').click()
  await button('查看回复（1）').click()
  await page.getByText('很漂亮！').waitFor()
  assert.equal(await page.getByText(task.body, { exact: true }).count(), 2)
  assert.equal(await page.getByText('作者补充', { exact: true }).count(), 1)
  await page.getByText('已完成 1 / 2').waitFor()
  await button('查看原图').click()
  await button('返回缩略图').waitFor()
  await capture('history-images')
  await page.keyboard.press('Escape')
  await page.goto(base + '/operations/task-box-history?event=' + old.id)
  await page.waitForURL(base + '/task-box/wishes?event=' + old.id)
  await page
    .locator('td[data-label=评论数]')
    .getByText('4', { exact: true })
    .or(page.locator('td[data-label=评论数]').filter({ hasText: '4' }))
    .first()
    .waitFor()
  const search = page.getByRole('searchbox')
  await search.fill('  普通昵称  ')
  await search.press('Enter')
  await page.getByText('没有符合条件的公开心愿').waitFor()
  await button('重置').click()
  await button('查看').waitFor()
  assert.equal(await page.getByRole('combobox', { name: '活动期次' }).inputValue(), old.id)
  await page.goto(base + '/task-box/reviews?type=wish')
  const tabs = page.locator('.box-review-tabs')
  for (const name of ['讨论', '心愿']) {
    await tabs.getByText(name).click()
    await page.locator('td[data-label=案件版本]').waitFor()
    for (const width of [921, 920, 390]) {
      await page.setViewportSize({ width, height: 900 })
      if (width === 921) assert.equal(await page.locator('thead').isVisible(), true)
      else
        for (const label of ['本页序号', '案件版本', '正文版本']) {
          const field = page.locator('[data-label="' + label + '"]')
          assert.equal(
            await field.evaluate((el) => globalThis.getComputedStyle(el, '::before').content),
            '"' + label + '"',
          )
        }
      await capture('reviews-' + name + '-' + width)
    }
  }
  await button('查看第 1 条案件').click()
  await button('处理内容审核').click()
  await button('核对操作').click()
  await button('确认提交').click()
  await button('原样重试').waitFor()
  assert.doesNotMatch(await page.locator('body').innerText(), /private-case/u)
  await button('取消处理').click()
  await button('关闭案件').click()
  assert.doesNotMatch(await page.locator('body').innerText(), /private-case/u)
  await button('原样重试').click()
  await page.getByRole('heading', { name: '审核回执' }).waitFor()
  assert.deepEqual(reviewActions[1], reviewActions[0])
  await tabs.getByText('任务回复').click()
  await page.getByLabel('处理状态').selectOption('approved')
  await button('查看案件').click()
  await button('下架').click()
  assert.match(await page.locator('#box-decision').innerText(), /只下架这条任务回复/u)
  await button('返回核对').click()
  await button('关闭').click()
  await tabs.getByText('关联举报').click()
  await page.waitForURL(base + '/task-box/reviews?type=report')
  assert.doesNotMatch(await page.getByLabel('处理状态').innerText(), /已通过/u)
  await tabs.locator('a[href$="type=task"]').click()
  await button('处理案件').click()
  await page.getByText(/立即看到任务类别和公开称呼/u).waitFor()
  await button('关闭').click()
  imageBlocked = true
  await page.goto(base + '/task-box-reviews?type=feedback')
  await button('处理案件').click()
  await page.getByText('等待自动更新').first().waitFor()
  assert.equal(await button('通过').isDisabled(), true)
  imageBlocked = false
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await button('查看原图').click()
  await button('返回缩略图').waitFor()
  await capture('review-mobile')
  await page.setViewportSize({ width: 1440, height: 1080 })
  await page.evaluate(() => {
    globalThis.document.documentElement.style.zoom = '200%'
  })
  await capture('review-zoom')
  assert.doesNotMatch(await page.locator('body').innerText(), /北京时间|00000000-0000/)
  await button('通过').click()
  await button('确认通过').click()
  await page.getByText('没有符合条件的案件').waitFor()
  assert.deepEqual(decisions, [{ expected_version: 1, decision: 'approve', reason: '' }])
  assert.ok(images.length >= 18)
  for (const [identity, allowed, denied] of [
    ['history', 'wishes', 'reviews'],
    ['config', 'events', 'wishes'],
    ['review', 'reviews?type=task', 'events'],
  ]) {
    role = identity
    await page.goto(base + '/task-box/' + denied)
    await page.waitForURL(base + '/403')
    await page.goto(base + '/task-box/' + allowed)
    await page.locator('.box-workspace tbody button').first().waitFor()
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  globalThis.console.log('任务盒导航、开关、历史、关联心愿、三图反馈审核与窄屏缩放回归通过', output)
} finally {
  await browser.close()
}
