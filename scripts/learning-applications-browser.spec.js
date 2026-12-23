import assert from 'node:assert/strict'
import console from 'node:console'
import { createRequire } from 'node:module'
import process from 'node:process'
import { URL } from 'node:url'
import { handleSessionAndDashboard } from './browser-session.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const base = process.env.ADMIN_TEST_URL ?? 'http://127.0.0.1:5173'
assert.equal(new URL(base).hostname, '127.0.0.1', '浏览器只访问隔离本机页面')
const id = (n) => '70000000-0000-4000-8000-' + String(n).padStart(12, '0')
const actions = ['create', 'fill', 'adopt', 'reject', 'approve_text', 'apply_credit']
const common = {
  status: 'pending',
  version: 1,
  submitted_at: '2026-12-01T08:00:00Z',
  note: '按课表核对',
  comparisons: [],
  blocking_reasons: [],
  candidates: [],
  offering: null,
}
const candidate = (n, canAdopt) => ({
  id: id(n),
  name: '林澄',
  college_name: canAdopt ? '工程学院' : '艺术学院',
  enabled: true,
  can_adopt: canAdopt,
})
const field = (submitted, current, state) => ({ field: 'lab_weeks', submitted, current, state })
const creditCourse = {
  id: id(92),
  name: '艺术与生活',
  type: 'general_elective',
  version: 1,
  enabled: true,
  credits: 2,
  credit_category: 'humanities',
}
const creditFacts = {
  course_id: creditCourse.id,
  course_name: creditCourse.name,
  course_type: creditCourse.type,
  course_version: 1,
  base: { credits: 2, credit_category: 'humanities' },
  changes: { credits: 3 },
}
const creditRows = (current, category) => [
  {
    field: 'credits',
    base: 2,
    requested: true,
    submitted: 3,
    current,
    state: current === 2 ? 'change' : 'changed',
  },
  {
    field: 'credit_category',
    base: 'humanities',
    requested: false,
    submitted: null,
    current: category,
    state: 'skipped',
  },
]
const cases = [
  {
    ...common,
    type: 'teacher',
    facts: { name: '林澄', college_id: id(91), college_name: '工程学院' },
    candidates: [candidate(81, false), candidate(82, true)],
    allowed_actions: ['create', 'adopt', 'reject'],
  },
  {
    ...common,
    type: 'offering',
    facts: {
      teacher_id: id(82),
      teacher_name: '林澄',
      course_id: id(80),
      course_name: '数据结构',
      course_type: 'professional_required',
      college_name: '工程学院',
      lab_weeks: 4,
    },
    allowed_actions: ['fill', 'reject'],
    combination_status: 'enabled',
    offering: { id: id(83) },
    comparisons: [field(4, null, 'fill')],
  },
  {
    ...common,
    type: 'offering',
    facts: {
      teacher_id: id(85),
      teacher_name: '周宁',
      course_id: id(80),
      course_name: '数据结构',
      course_type: 'professional_required',
      college_name: '工程学院',
      lab_weeks: 4,
    },
    allowed_actions: ['fill', 'reject'],
    combination_status: 'enabled',
    offering: { id: id(86) },
    comparisons: [field(4, null, 'fill')],
  },
  {
    ...common,
    type: 'course',
    facts: { name: '数字媒体', type: 'professional_elective' },
    allowed_actions: ['create', 'reject'],
  },
  {
    ...common,
    type: 'course',
    facts: { name: '素描', type: 'general_elective' },
    allowed_actions: ['reject'],
    blocking_reasons: ['申请人当前已失去投稿资格'],
  },
  {
    ...common,
    type: 'course_credit',
    facts: creditFacts,
    course: { ...creditCourse },
    comparisons: creditRows(2, 'humanities'),
    allowed_actions: ['apply_credit', 'reject'],
  },
  {
    ...common,
    type: 'course',
    facts: { name: '环境科学', type: 'general_elective', credits: 3, credit_category: 'science' },
    allowed_actions: ['create', 'adopt', 'reject'],
    candidates: [
      {
        id: id(93),
        name: '环境科学',
        type: 'general_elective',
        credits: 2,
        credit_category: 'science',
        enabled: true,
        can_adopt: true,
      },
    ],
  },
].map((row, i) => ({ ...row, id: id(i + 1), review_token: 'snapshot-' + i }))
const browser = await chromium.launch({
  channel: process.env.ADMIN_TEST_BROWSER_CHANNEL ?? 'chrome',
  headless: true,
})
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 950 } })
  const page = await context.newPage(),
    errors = [],
    writes = [],
    queries = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  let role = 'review_operator',
    staleFill = true,
    staleCredit = true,
    staleReject = true,
    loseReply = true
  const reply = (route, data) =>
    route.fulfill({
      headers: { 'X-Learning-Version': '2.2' },
      json: { code: 0, message: '成功', request_id: 'synthetic', data },
    })
  const conflict = (route) =>
    route.fulfill({
      status: 409,
      json: { code: 409, error_code: 'VERSION_CONFLICT', details: { reason: 'review_changed' } },
    })
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request(),
      url = new URL(req.url())
    if (url.pathname === '/api/v1/admin/session')
      return reply(route, {
        token: 'synthetic',
        account: {
          id: 'synthetic',
          login_name: '合成运营',
          version: 1,
          active: true,
          roles: [role],
        },
      })
    if (await handleSessionAndDashboard(route)) return
    const prefix = '/api/v1/admin/learning/applications'
    assert(url.pathname.startsWith(prefix), '请求属于课程信息补充审核队列')
    assert.equal(req.headers()['authorization'], 'Bearer synthetic')
    assert.equal(req.headers()['x-learning-version'], '2.2')
    assert.notEqual(role, 'crisis_operator')
    if (url.pathname === prefix) {
      const q = Object.fromEntries(url.searchParams)
      queries.push(q)
      const items = cases.filter(
        (r) =>
          (q.status === 'all' || r.status === (q.status || 'pending')) &&
          (!q.type || q.type === r.type) &&
          (!q.q ||
            [r.facts.name, r.facts.teacher_name, r.facts.course_name].some((v) =>
              v?.includes(q.q),
            )),
      )
      return reply(route, {
        items,
        page: Number(q.page),
        page_size: Number(q.limit),
        total: items.length,
      })
    }
    const [, recordId, decision] = url.pathname.slice(prefix.length).split('/'),
      row = cases.find((r) => r.id === recordId)
    assert(row, '使用真实格式的申请标识')
    if (!decision) return reply(route, row)
    const command = req.postDataJSON(),
      key = req.headers()['idempotency-key']
    assert(key)
    assert(actions.includes(command.action))
    writes.push({ id: row.id, key, command })
    if (command.action === 'apply_credit' && staleCredit) {
      staleCredit = false
      Object.assign(row.course, { credits: 4, credit_category: 'science', version: 2 })
      row.review_token = 'credit-latest'
      row.comparisons = creditRows(4, 'science')
      return conflict(route)
    }
    if (command.action === 'fill' && staleFill) {
      staleFill = false
      row.review_token = 'new-snapshot'
      row.comparisons = [field(4, 0, 'conflict')]
      row.allowed_actions = ['reject']
      row.blocking_reasons = ['实验周数与正式值冲突']
      return conflict(route)
    }
    if (command.action === 'reject' && staleReject) {
      staleReject = false
      row.version++
      return conflict(route)
    }
    if (row.type === 'course' && command.action === 'create' && !row.text_review_state) {
      row.text_review_state = 'required'
      row.allowed_actions = ['approve_text', 'reject']
      row.version++
      row.review_token = 'text-check'
      return route.fulfill({
        status: 409,
        json: {
          code: 409,
          error_code: 'STATE_CONFLICT',
          details: { reason: 'text_review_pending' },
        },
      })
    }
    if (command.action === 'approve_text') {
      assert.deepEqual(command, {
        action: 'approve_text',
        expected_version: row.version,
        review_token: row.review_token,
      })
      row.text_review_state = 'approved'
      row.allowed_actions = ['create', 'reject']
      row.version++
      row.review_token = 'after-text-check'
      return reply(route, row)
    }
    if (command.action === 'create' && loseReply) {
      loseReply = false
      return route.abort()
    }
    if (command.action === 'reject') {
      assert.deepEqual(Object.keys(command).sort(), ['action', 'expected_version', 'reason'])
      row.status = 'rejected'
      row.rejection_reason = command.reason
    } else {
      assert.equal(command.review_token, row.review_token)
      row.status = 'approved'
      if (command.action === 'apply_credit') {
        assert.equal(row.course.credit_category, 'science')
        Object.assign(row.course, { credits: 3, version: 3 })
      }
      row.result = {
        outcome:
          command.action === 'apply_credit'
            ? 'updated'
            : command.action === 'adopt'
              ? 'existing'
              : command.action === 'fill'
                ? 'filled'
                : 'created',
        target_id: command.target_id ?? row.course?.id ?? row.offering?.id ?? id(84),
        ...(command.action === 'apply_credit' ? { applied_fields: ['credits'] } : {}),
        available: true,
        filled_fields: command.action === 'fill' ? ['lab_weeks'] : [],
      }
    }
    row.allowed_actions = []
    row.decided_at = '2026-12-01T10:00:00Z'
    row.version++
    return reply(route, row)
  })
  const button = (name) => page.getByRole('button', { name, exact: true }),
    dialog = page.locator('.el-dialog'),
    detail = page.getByRole('region', { name: '申请详情' })
  const select = async (text) => {
    if (await detail.isVisible()) await button('返回列表').click()
    await button('查看 ' + text + ' 详情').click()
    await detail.getByRole('heading', { name: text }).waitFor()
  }
  const clickDialog = async (text) =>
    await dialog.getByRole('button', { name: text, exact: true }).click()
  await page.goto(base + '/learning/applications')
  await page.getByRole('heading', { name: '课程信息补充审核', exact: true }).first().waitFor()
  await select('林澄')
  assert.equal(queries[0].status, 'pending')
  const radios = detail.getByRole('radio')
  assert(await radios.first().isDisabled())
  await radios.nth(1).check()
  await button('采用已有条目').click()
  await clickDialog('确认采用已有条目')
  await detail.getByText('目录已有', { exact: true }).waitFor()
  assert.equal(writes.at(-1).command.target_id, id(82))
  assert.match(
    await detail.getByRole('link', { name: '查看目录档案' }).getAttribute('href'),
    new RegExp('record_id=' + id(82)),
  )
  await select('林澄 · 数据结构')
  await button('通过并补齐').click()
  await clickDialog('确认通过并补齐')
  await detail.getByText('等待自动更新').first().waitFor()
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await detail.getByText('值冲突', { exact: true }).waitFor()
  assert.match(await detail.innerText(), /无实验（0 周）/)
  assert.equal(await button('通过并补齐').count(), 0)
  await button('驳回申请').click()
  await dialog.getByLabel('驳回原因').fill('实验为零周，请核对。')
  await clickDialog('确认驳回申请')
  await detail.getByText('等待自动更新').first().waitFor()
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await button('驳回申请').click()
  assert.equal(await dialog.getByLabel('驳回原因').inputValue(), '实验为零周，请核对。')
  await clickDialog('确认驳回申请')
  await detail.getByText('实验为零周，请核对。', { exact: true }).waitFor()
  await select('周宁 · 数据结构')
  await button('通过并补齐').click()
  await clickDialog('确认通过并补齐')
  await detail.getByText('已补齐教学信息', { exact: true }).waitFor()
  assert.match(
    await detail
      .getByRole('link', { name: '查看开课档案', exact: true })
      .last()
      .getAttribute('href'),
    new RegExp('record_id=' + id(86)),
  )
  await select('数字媒体')
  await button('通过并发布').click()
  await clickDialog('确认通过并发布')
  await button('确认文本合规').waitFor()
  assert.equal(await button('通过并发布').count(), 0)
  await button('确认文本合规').click()
  await clickDialog('记录文本复核结论')
  await detail.getByText('文本已确认合规', { exact: true }).waitFor()
  await button('通过并发布').click()
  await clickDialog('确认通过并发布')
  await clickDialog('核实本次审核')
  await detail.getByText('新建并发布', { exact: true }).waitFor()
  const attempts = writes.filter(
    (w) => w.command.action === 'create' && w.command.review_token === 'after-text-check',
  )
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  await select('艺术与生活')
  await page.setViewportSize({ width: 390, height: 844 })
  assert(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
    ),
    '窄屏学分对照不产生整页横向滚动',
  )
  const difference = detail.getByRole('table')
  assert.match(await detail.innerText(), /课程学分对照/, '详情应保留课程学分原值和申请值')
  await difference.getByRole('columnheader', { name: '提交时的值' }).waitFor()
  assert.match(
    await difference.getByRole('row', { name: /通选课学分类别/ }).innerText(),
    /本次未修改/,
  )
  await button('通过并更新学分').click()
  await clickDialog('确认通过并更新学分')
  assert(await button('通过并更新学分').isDisabled())
  await detail.getByText('等待自动更新').first().waitFor()
  await page.evaluate(() => globalThis.dispatchEvent(new globalThis.Event('online')))
  await difference.getByText('提交后有变更', { exact: true }).waitFor()
  assert.deepEqual(
    await difference
      .getByRole('row', { name: /学分 2分/ })
      .getByRole('cell')
      .allTextContents(),
    ['2分', '3分', '4分', '提交后有变更'],
  )
  await button('通过并更新学分').click()
  await clickDialog('确认通过并更新学分')
  await detail.getByText('已更新课程学分', { exact: true }).waitFor()
  assert.equal(writes.at(-1).command.review_token, 'credit-latest')
  assert.equal(cases.find((r) => r.type === 'course_credit').course.credit_category, 'science')
  await page.setViewportSize({ width: 1440, height: 950 })
  await select('环境科学')
  await detail.getByText('当前学分 · 科学2分').waitFor()
  await detail.getByText('3分', { exact: true }).waitFor()
  await detail.getByRole('radio').check()
  await button('采用已有条目').click()
  await clickDialog('确认采用已有条目')
  await detail.getByText('目录已有', { exact: true }).waitFor()
  assert.equal(writes.at(-1).command.target_id, id(93))
  await button('返回列表').click()
  await page.getByLabel('申请类型', { exact: true }).selectOption('course')
  await page.getByLabel('名称搜索').fill('不存在')
  await page.getByText('当前筛选下没有申请。').waitFor()
  assert.equal(queries.at(-1).page, '1')
  assert.equal(queries.at(-1).type, 'course')
  await button('重置').click()
  await select('素描')
  await page.setViewportSize({ width: 390, height: 844 })
  assert(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
    ),
    '窄屏不产生整页横向滚动',
  )
  role = 'crisis_operator'
  await page.reload()
  await page.waitForURL('**/403')
  assert(!(await page.getByRole('region', { name: '申请列表' }).count()))
  assert.deepEqual(errors, [])
  console.log(
    '管理端学习申请浏览器检查通过，覆盖岗位权限、同名采用、补齐及冲突、驳回意见保留、独立文本复核、原键重试、筛选和窄屏。',
  )
  await context.close()
} finally {
  await browser.close()
}
