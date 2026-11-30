import assert from 'node:assert/strict'

/** 用两个学院的同名教师验证筛选请求使用稳定标识，合成响应按全部条件取交集。 */
export function learningDirectoryFixture(category) {
  const id = (n) => '10000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const colleges = [
    { id: id(1), name: '信息工程学院', enabled: true, version: 1 },
    { id: id(2), name: '人文学院', enabled: true, version: 1 },
    { id: id(3), name: '尚无教师的学院', enabled: true, version: 1 },
  ]
  const teachers = colleges.slice(0, 2).map((c, i) => ({
    id: id(5 + i),
    name: '林澄',
    college_id: c.id,
    college_name: c.name,
    version: 1,
    enabled: true,
  }))
  const courses = [
    { id: id(10), name: '数据结构', type: 'professional_required', enabled: true, version: 1 },
    { id: id(11), name: '数据分析导论', type: 'general_elective', enabled: true, version: 1 },
  ]
  const offerings = courses.map((c, i) => ({
    id: id(20 + i),
    course_id: c.id,
    course_name: c.name,
    teacher_id: teachers[i].id,
    teacher_name: teachers[i].name,
    college_id: teachers[i].college_id,
    college_name: teachers[i].college_name,
    grading: null,
    classroom_weeks: 0,
    lab_weeks: null,
    style: null,
    enabled: true,
    version: 1,
  }))
  const entries = [
    {
      id: id(31),
      code: 'cet',
      name: '四六级',
      group: 'quick',
      entry_type: 'quick',
      category_ids: [category.id],
      sort_order: 0,
      enabled: true,
      version: 1,
      guide: null,
      draft_guide: null,
    },
    {
      id: id(32),
      code: 'award_eligibility',
      name: '评优资格',
      group: 'award',
      entry_type: 'guide',
      category_ids: [category.id],
      sort_order: 1,
      enabled: true,
      version: 1,
      guide: null,
      draft_guide: {
        academic_year: '2026',
        audience: '学院',
        source: '旧依据',
        body: '合成资格说明',
        updated_date: '2026-11-30',
        source_url: null,
      },
    },
  ]
  const queries = []
  let concurrentOfferingEdit = true
  let concurrentDraftEdit = true
  const dataSets = { colleges, teachers, courses, offerings, entries }
  function reply(route, data) {
    return route.fulfill({ json: { code: 0, message: '成功', data, request_id: 'sample' } })
  }
  function conflict(route, errorCode, references) {
    return route.fulfill({
      status: 409,
      json: {
        code: 409,
        message: '合成冲突',
        error_code: errorCode,
        request_id: 'sample',
        ...(references ? { blocking_references: references } : {}),
      },
    })
  }
  async function read(route, url) {
    const [kind, recordId] = url.pathname.split('/').slice(5)
    if (!Object.hasOwn(dataSets, kind)) return false
    if (recordId) {
      const record = dataSets[kind].find((row) => row.id === recordId)
      if (!record) return false
      if (route.request().method() === 'PUT') {
        const { expected_version, ...input } = route.request().postDataJSON()
        if (kind === 'offerings' && concurrentOfferingEdit) {
          concurrentOfferingEdit = false
          record.classroom_weeks = 6
          record.version++
          await conflict(route, 'VERSION_CONFLICT')
          return true
        }
        if (kind === 'entries' && record.entry_type === 'guide' && concurrentDraftEdit) {
          concurrentDraftEdit = false
          Object.assign(record.draft_guide, { audience: '全校', source: '远端依据' })
          record.version++
          await conflict(route, 'VERSION_CONFLICT')
          return true
        }
        if (kind === 'colleges' && !input.enabled) {
          const [teacher] = teachers.filter((row) => row.college_id === recordId)
          await conflict(route, 'STATE_CONFLICT', {
            total: 1,
            items: [{ kind: 'teachers', id: teacher.id, name: teacher.name }],
          })
          return true
        }
        assert.equal(expected_version, record.version)
        Object.assign(record, input, { version: record.version + 1 })
      }
      await reply(route, record)
      return true
    }
    const { q = '', teacher_id, course_id, college_id, type } = Object.fromEntries(url.searchParams)
    let rows
    if (kind === 'colleges') rows = colleges
    else if (kind === 'teachers')
      rows = teachers.filter(
        (t) => (!college_id || t.college_id === college_id) && t.name.includes(q),
      )
    else if (kind === 'courses')
      rows = courses.filter(
        (c) =>
          (!type || type === c.type) &&
          c.name.includes(q) &&
          (!teacher_id ||
            offerings.some((o) => o.course_id === c.id && o.teacher_id === teacher_id)),
      )
    else if (kind === 'offerings')
      rows = offerings.filter((o) => !course_id || o.course_id === course_id)
    else if (kind === 'entries') rows = entries
    else return false
    queries.push({ kind, q, type, teacher_id, college_id })
    await reply(route, {
      items: rows,
      next_cursor: null,
      page: 1,
      page_size: Number(url.searchParams.get('limit')),
      total: rows.length,
    })
    return true
  }
  async function check(page) {
    const menu = page.getByLabel('管理菜单')
    const userGroup = menu.getByRole('button', { name: '用户管理', exact: true })
    await userGroup.click()
    await menu.getByRole('button', { name: '学习平台', exact: true }).click()
    const navigationHeadings = menu.locator('.navigation-root-link, .navigation-group-toggle')
    const orderBefore = await navigationHeadings.allTextContents()
    await menu.getByRole('link', { name: '教师与学院', exact: true }).click()
    const list = page.getByRole('region', { name: '学院名录' })
    await list.waitFor()
    assert.deepEqual(
      await navigationHeadings.allTextContents(),
      orderBefore,
      '进入学习平台后，首页和各导航组应留在原位',
    )
    assert.equal(await userGroup.getAttribute('aria-expanded'), 'true')
    await list.getByRole('button', { name: '人文学院', exact: true }).click()
    await page.locator('tbody tr').filter({ hasText: '人文学院' }).waitFor()
    assert.equal(await page.locator('tbody tr').count(), 1)
    await list.getByRole('button', { name: '尚无教师的学院', exact: true }).click()
    await page.getByText('暂无符合条件的教师', { exact: true }).waitFor()
    await page.getByRole('button', { name: '新建教师' }).click()
    assert.equal(
      await page
        .getByRole('dialog')
        .getByRole('combobox', { name: '所属学院', exact: true })
        .inputValue(),
      id(3),
    )
    await page.keyboard.press('Escape')
    await menu.getByRole('link', { name: '课程管理', exact: true }).click()
    await page
      .getByRole('combobox', { name: '开课教师', exact: true })
      .selectOption({ label: '林澄 · 信息工程学院' })
    await page
      .getByRole('combobox', { name: '课程类型', exact: true })
      .selectOption('professional_required')
    await page.getByLabel('关键词').fill('数据')
    await page.getByRole('button', { name: '刷新', exact: true }).click()
    await page.locator('tbody tr').filter({ hasText: '数据结构' }).waitFor()
    assert.ok(
      queries.some(
        (q) =>
          q.kind === 'courses' &&
          q.teacher_id === teachers[0].id &&
          q.type === 'professional_required' &&
          q.q === '数据',
      ),
    )
    await page
      .getByRole('combobox', { name: '开课教师', exact: true })
      .selectOption({ label: '林澄 · 人文学院' })
    await page.getByText('暂无符合条件的课程', { exact: true }).waitFor()
    await page.getByRole('button', { name: '清除筛选' }).click()
    await page.locator('tbody tr').filter({ hasText: '数据分析导论' }).waitFor()
    await page
      .locator('tbody tr')
      .filter({ hasText: '数据结构' })
      .getByRole('button', { name: '管理开课' })
      .click()
    await page.waitForURL((url) => url.searchParams.get('course_id') === courses[0].id)
    const offeringRow = page.locator('tbody tr').filter({ hasText: '数据结构' })
    await offeringRow.getByRole('button', { name: '编辑', exact: true }).click()
    const editor = page.getByRole('dialog')
    await editor.getByLabel('登记风格').selectOption('strict')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await editor.getByRole('button', { name: '读取最新版本核对' }).click()
    await editor.getByRole('button', { name: '应用合并结果' }).click()
    assert.equal(await editor.getByLabel('课室周数').inputValue(), '6')
    assert.equal(await editor.getByLabel('登记风格').inputValue(), 'strict')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    assert.equal(offerings[0].classroom_weeks, 6)
    assert.equal(offerings[0].style, 'strict')
    await menu.getByRole('link', { name: '开课管理', exact: true }).click()
    await page.waitForURL((url) => url.pathname === '/learning/offerings' && !url.search)
    await page.locator('tbody tr').filter({ hasText: '数据分析导论' }).waitFor()
    await page.goBack()
    await page.waitForURL((url) => url.searchParams.get('course_id') === courses[0].id)
    await offeringRow.waitFor()
    assert.equal(await page.locator('tbody tr').filter({ hasText: '数据分析导论' }).count(), 0)
    const resourceGroup = menu.getByRole('button', { name: '资料管理', exact: true })
    if ((await resourceGroup.getAttribute('aria-expanded')) !== 'true') await resourceGroup.click()
    await menu.getByRole('link', { name: '快捷分区', exact: true }).click()
    await page
      .locator('tbody tr')
      .filter({ hasText: '四六级' })
      .getByRole('button', { name: '编辑' })
      .click()
    await editor.getByLabel(category.name, { exact: true }).uncheck()
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    assert.deepEqual(entries[0].category_ids, [])
    await page.getByText('未关联分类', { exact: true }).waitFor()
    await menu.getByRole('link', { name: '学习专题', exact: true }).click()
    await page
      .locator('tbody tr')
      .filter({ hasText: '评优资格' })
      .getByRole('button', { name: '编辑', exact: true })
      .click()
    await editor.getByLabel('依据来源（单位与文件）').fill('本地依据')
    await editor.getByRole('button', { name: '保存草稿', exact: true }).click()
    await editor.getByRole('button', { name: '读取最新版本核对' }).click()
    const applyMerge = editor.getByRole('button', { name: '应用合并结果' })
    await applyMerge.waitFor()
    assert.equal(await applyMerge.isDisabled(), true)
    await editor.getByRole('radio', { name: '本地值：本地依据' }).check()
    await applyMerge.click()
    assert.equal(await editor.getByLabel('适用范围').inputValue(), '全校')
    assert.equal(await editor.getByLabel('依据来源（单位与文件）').inputValue(), '本地依据')
    await editor.getByRole('button', { name: '保存草稿', exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    assert.deepEqual(
      [entries[1].draft_guide.audience, entries[1].draft_guide.source],
      ['全校', '本地依据'],
    )
    await menu.getByRole('link', { name: '教师与学院', exact: true }).click()
    await page.getByRole('button', { name: '编辑学院 信息工程学院' }).click()
    await editor.getByLabel('状态').selectOption({ label: '停用' })
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await editor.getByRole('link', { name: '教师 · 林澄', exact: true }).click()
    await page.getByRole('button', { name: '放弃修改', exact: true }).click()
    await page.waitForURL((url) => url.searchParams.get('record_id') === teachers[0].id)
    await page
      .getByRole('dialog', { name: '编辑教师' })
      .getByText(`记录标识 ${teachers[0].id}`)
      .waitFor()
    await page.getByRole('button', { name: '关闭编辑窗口' }).click()
    await editor.waitFor({ state: 'hidden' })
  }
  return { read, check }
}
