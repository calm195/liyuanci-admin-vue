import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAdminStore } from '@/stores/admin'
import LearningCommentQueue from './LearningCommentQueue.vue'

const uuid = (n: number) => '70000000-0000-4000-8000-' + String(n).padStart(12, '0')
const at = '2026-12-02T08:00:00Z'
function sample() {
  return {
    id: uuid(1),
    version: 1,
    offering_id: uuid(2),
    course_name: '数据结构',
    teacher_name: '林澄',
    college_name: '计算机学院',
    created_at: at,
    published_at: null,
    body: '每周有编程练习。',
    status: 'pending',
    reason: '',
    audit: [],
  }
}
function reply(data: unknown, status = 200) {
  return Response.json({ code: 0, message: '成功', request_id: 'test', data }, { status })
}
let wrapper: VueWrapper | undefined
let pinia = createPinia()
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'test-token',
    account: {
      id: uuid(3),
      login_name: '运营',
      version: 1,
      roles: ['review_operator'],
      active: true,
    },
  }
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})
async function open(
  kind: 'comments' | 'comment-reports' = 'comments',
  initialSource: 'all' | 'offering' = 'offering',
) {
  wrapper = mount(LearningCommentQueue, {
    props: { kind, initialSource },
    global: { plugins: [pinia], stubs: { FloatingNotice: true } },
  })
  await flushPromises()
  return wrapper
}
function button(text: string) {
  const found = wrapper?.findAll('button').find((item) => item.text() === text)
  if (!found) throw Error('找不到按钮 ' + text)
  return found
}

describe('授课体验评论治理', () => {
  it('撤回发生在已打开的旧复核页之后，原版本被拒并须重新核对', async () => {
    const comment = sample()
    const writes: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push(JSON.parse(typeof init.body === 'string' ? init.body : ''))
          comment.status = 'withdrawn'
          comment.version++
          return reply({}, 409)
        }
        return url.includes('?')
          ? reply({ items: [comment], total: 1, page: 1, page_size: 20 })
          : reply(comment)
      }),
    )
    const view = await open()
    expect(view.text()).toContain(comment.body)
    await button('处理审核').trigger('click')
    await flushPromises()
    await button('驳回评论').trigger('click')
    await flushPromises()
    expect(writes).toHaveLength(0)
    await button('通过并公开').trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ expected_version: 1, decision: 'approved' }])
    expect(view.text()).toContain('案件或评论状态已变化')
    await button('取消').trigger('click')
    await flushPromises()
    await button('重新核对').trigger('click')
    await flushPromises()
    expect(view.find('[aria-label="授课体验案件详情"]').text()).toContain('已撤回')
    expect(view.find('textarea').exists()).toBe(false)
    useAdminStore().clear()
    await flushPromises()
    expect(view.text()).not.toContain(comment.body)
  })
  it.each([
    ['通过并公开', 'approved', 'published', ''],
    ['驳回评论', 'rejected', 'rejected', '正文需补充具体说明'],
  ])('课程弹窗可核实中断的%s，沿用首次内容和键', async (label, decision, status, reason) => {
    const comment = sample()
    const writes: { key: string | null; body: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push({
            key: new Headers(init.headers).get('Idempotency-Key'),
            body: typeof init.body === 'string' ? init.body : '',
          })
          if (writes.length === 1) throw new TypeError('模拟连接中断')
          return reply({
            ...comment,
            status,
            version: 2,
            published_at: status === 'published' ? at : null,
            reason,
          })
        }
        return url.includes('?')
          ? reply({ items: [comment], total: 1, page: 1, page_size: 20 })
          : reply(comment)
      }),
    )
    const view = await open()
    await button('处理审核').trigger('click')
    await view.get('textarea').setValue(reason)
    await button(label).trigger('click')
    await flushPromises()
    expect(view.get('.el-dialog').text()).toContain('连接异常')
    expect(view.get('.el-dialog button.business-primary').text()).toBe('核实本次审核')
    expect(view.get('textarea').attributes('disabled')).toBeDefined()
    await button('核实本次审核').trigger('click')
    await flushPromises()
    expect(view.find('.el-dialog').exists()).toBe(false)
    expect(writes).toHaveLength(2)
    expect(writes[1]).toEqual(writes[0])
    expect(JSON.parse(writes[0]?.body ?? '{}')).toMatchObject({
      decision,
      ...(reason ? { reason } : {}),
    })
  })
  it('举报处置一次提交两个版本，结果未知后换页仍携原始幂等键和原因，可查看审计', async () => {
    const comment = { ...sample(), status: 'published', version: 7 }
    const report = {
      id: uuid(4),
      version: 2,
      status: 'open',
      created_at: at,
      type_code: 'course_inaccurate',
      type_label: '内容不实',
      description: '请核实',
      decision: '',
      reason: '',
      comment,
      audit: [] as unknown[],
    }
    const writes: { key: string | null; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push({
            key: new Headers(init.headers).get('Idempotency-Key'),
            body: JSON.parse(typeof init.body === 'string' ? init.body : ''),
          })
          if (writes.length === 1) throw Error('连接中断')
          report.status = 'closed'
          report.version++
          report.decision = 'offline'
          report.reason = '违规内容'
          comment.status = 'removed'
          comment.version++
          report.audit = [
            { action: 'offline', reason: '违规内容', operator_id: uuid(3), created_at: at },
          ]
          return reply(report)
        }
        return url.includes('?')
          ? reply({
              items: report.status === 'open' ? [report] : [],
              total: report.status === 'open' ? 1 : 0,
              page: 1,
              page_size: 20,
            })
          : reply(report)
      }),
    )
    const opened = await open('comment-reports')
    const detail = opened.get('[aria-label="授课体验案件详情"]')
    for (const text of ['内容不实', comment.course_name, comment.teacher_name, comment.body]) {
      expect(detail.text()).toContain(text)
    }
    await button('下架并结案').trigger('click')
    await flushPromises()
    expect(writes).toHaveLength(0)
    await wrapper?.get('textarea').setValue('违规内容')
    await button('下架并结案').trigger('click')
    await flushPromises()
    wrapper?.unmount()
    const view = await open('comment-reports')
    await button('核实本次处置').trigger('click')
    await flushPromises()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toEqual(writes[0])
    expect(writes[0]?.key).toBeTruthy()
    expect(writes[0]?.body).toEqual({
      expected_version: 2,
      content_version: 7,
      decision: 'offline',
      reason: '违规内容',
    })
    expect(view.text()).toContain('已结案')
    expect(view.text()).toContain('已下架')
    expect(view.text()).toContain('处理人 ' + uuid(3))
  })
  it('无内容复核岗位不读取评论队列', async () => {
    const session = useAdminStore().session
    if (!session) throw Error('测试会话缺失')
    session.account.roles = ['crisis_operator']
    const transport = vi.fn()
    vi.stubGlobal('fetch', transport)
    const view = await open()
    expect(view.text()).toBe('')
    expect(transport).not.toHaveBeenCalled()
  })
})

function courseSample() {
  const row = sample()
  return {
    id: row.id,
    version: 3,
    course_id: uuid(9),
    course_name: row.course_name,
    body: '每周都有上机练习。',
    created_at: at,
    status: 'pending',
  }
}

describe('课程评论共用队列', () => {
  it('服务端合并同秒同编号两来源，详情按目标读取，迟来的旧响应不替换当前来源', async () => {
    const offering = sample(),
      course = courseSample()
    const queries: string[] = []
    let release: ((response: Response) => void) | undefined
    const late = new Promise<Response>((resolve) => {
      release = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        if (url.includes('?')) {
          queries.push(url)
          const items = url.includes('source=all') ? [course, offering] : [offering]
          return reply({ items, total: items.length, page: 1, page_size: 20 })
        }
        return url.includes('course-comments') ? late : reply(offering)
      }),
    )
    const view = await open('comments', 'all')
    expect(queries).toHaveLength(1)
    expect(queries[0]).toContain('/learning/course-comments?')
    expect(queries[0]).toContain('source=all')
    expect(view.findAll('.queue-list li')).toHaveLength(2)
    await view.get('select[aria-label="评论对象"]').setValue('offering')
    await flushPromises()
    expect(queries[1]).toContain('/learning/comments?')
    release?.(reply(course))
    await flushPromises()
    expect(view.get('.detail-panel').text()).toContain(offering.teacher_name)
    expect(view.text()).not.toContain(course.body)
  })
  it('跨来源切换同编号时独立选中，短评驳回使用短评版本、地址和原因', async () => {
    const offering = sample(),
      course = courseSample()
    const writes: { url: string; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push({ url, body: JSON.parse(typeof init.body === 'string' ? init.body : '') })
          return reply({ ...course, version: 4, status: 'rejected', reason: '与课程无关' })
        }
        if (url.includes('?'))
          return reply({ items: [offering, course], total: 2, page: 1, page_size: 20 })
        return reply(url.includes('course-comments') ? course : offering)
      }),
    )
    const view = await open('comments', 'all')
    expect(view.get('.detail-panel').text()).toContain('任课老师')
    await view.findAll('.queue-list button')[1]?.trigger('click')
    await flushPromises()
    expect(view.findAll('.queue-list button[aria-pressed="true"]')).toHaveLength(1)
    const body = view.get('.detail-panel').text()
    expect(body).not.toContain('任课老师')
    expect(body).toContain(course.course_id)
    expect(body).toContain('评论版本 3')
    await button('处理审核').trigger('click')
    await view.get('textarea').setValue('与课程无关')
    await button('驳回评论').trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      {
        url: '/api/v1/admin/learning/course-comments/' + course.id + '/decision',
        body: { decision: 'rejected', reason: '与课程无关', expected_version: 3 },
      },
    ])
    expect(view.get('.detail-panel').text()).toContain('未通过')
  })
  it('危机岗处置短评举报，核实仅使用原来源的案件和正文版本', async () => {
    const session = useAdminStore().session
    if (!session) throw Error('缺少测试会话')
    session.account.roles = ['crisis_operator']
    const report = {
      id: uuid(4),
      status: 'open',
      version: 7,
      created_at: at,
      type_label: '人身攻击',
      comment: { ...courseSample(), status: 'published' },
    }
    const writes: { url: string; body: unknown; key: string | null }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push({
            url,
            key: new Headers(init.headers).get('Idempotency-Key'),
            body: JSON.parse(typeof init.body === 'string' ? init.body : ''),
          })
          if (writes.length === 1) throw Error('中断')
          return reply({ ...report, status: 'closed', version: 8, decision: 'dismissed' })
        }
        if (url.includes('?'))
          return reply({
            items: url.includes('course-comment-reports') ? [report] : [],
            total: 1,
            page: 1,
            page_size: 20,
          })
        return reply(report)
      }),
    )
    const view = await open('comment-reports', 'all')
    expect(view.text()).toContain('举报版本 7')
    await button('无违规结案').trigger('click')
    await flushPromises()
    view.unmount()
    await open('comment-reports')
    await button('核实本次处置').trigger('click')
    await flushPromises()
    expect(writes[0]?.url).toBe(
      '/api/v1/admin/learning/course-comment-reports/' + report.id + '/decision',
    )
    expect(writes[0]?.body).toEqual({
      decision: 'dismissed',
      expected_version: 7,
      content_version: 3,
    })
    expect(writes[0]?.key).toBeTruthy()
    expect(writes[1]).toEqual(writes[0])
  })
  it('混用对象字段时拒绝读取，阻止将课程短评误当作授课体验审核', async () => {
    const row = { ...sample(), ...courseSample() }
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply({ items: [row], total: 1, page: 1, page_size: 20 })),
    )
    const view = await open('comments', 'all')
    expect(view.get('[role="alert"]').text()).toBeTruthy()
    expect(view.text()).not.toContain('处理审核')
  })
})

describe('课程评论检索', () => {
  it.each(['comments', 'comment-reports'] as const)(
    '新旧 %s 列表只用请求头传递关键词，超限阻止提交',
    async (kind) => {
      const queries: { path: string; search: string | null }[] = []
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string, init: RequestInit) => {
          const path = new URL(url, 'http://localhost')
          const search = new Headers(init.headers).get('X-Learning-Comment-Search')
          expect(path.searchParams.has('q')).toBe(false)
          expect(path.searchParams.has('keyword')).toBe(false)
          queries.push({ path: path.pathname, search })
          return search ? reply({}, 400) : reply({ items: [], total: 0, page: 1, page_size: 20 })
        }),
      )
      const view = await open(kind, 'all')
      const form = view.get('[role="search"]')
      const input = form.get('input')
      const word = '数据结构 + 实践 🪴'
      await input.setValue(' ' + word + ' ')
      await form.trigger('submit')
      await flushPromises()
      expect(view.text()).toContain('缩小范围')
      await view.get('select[aria-label="评论对象"]').setValue('offering')
      await flushPromises()
      await input.setValue('🌱'.repeat(51))
      await form.trigger('submit')
      await flushPromises()
      expect(view.text()).toContain('关键词最多 50 个字符')
      await button('重置').trigger('click')
      await flushPromises()
      expect(queries).toEqual([
        { path: '/api/v1/admin/learning/course-' + kind, search: null },
        { path: '/api/v1/admin/learning/course-' + kind, search: encodeURIComponent(word) },
        { path: '/api/v1/admin/learning/' + kind, search: encodeURIComponent(word) },
        { path: '/api/v1/admin/learning/course-' + kind, search: null },
      ])
    },
  )
})

function reportSample(
  comment: ReturnType<typeof courseSample> | ReturnType<typeof sample> = courseSample(),
) {
  return {
    id: uuid(10),
    status: 'open',
    version: 7,
    created_at: at,
    type_label: '内容不实',
    comment: { ...comment, status: 'published' },
  }
}
async function discard(choice: 'continue' | 'confirm') {
  await flushPromises()
  const button = [...document.querySelectorAll<HTMLButtonElement>('.discard-' + choice)].at(-1)
  if (!button) throw Error('未显示放弃修改提示')
  button.click()
  await flushPromises()
}
describe('评论治理版本与草稿保护', () => {
  it.each(['通过并公开', '驳回评论'])(
    '停用期间%s冲突后，恢复课程并重读才可继续审核',
    async (label) => {
      const course = courseSample()
      const writes: unknown[] = []
      vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
        if (init.method === 'POST') {
          writes.push(JSON.parse(typeof init.body === 'string' ? init.body : ''))
          if (writes.length === 1) return reply({}, 409)
          return reply({
            ...course,
            version: 5,
            status: label === '驳回评论' ? 'rejected' : 'published',
          })
        }
        return url.includes('?')
          ? reply({ items: [course], total: 1, page: 1, page_size: 20 })
          : reply(course)
      })
      const view = await open('comments', 'all')
      await button('处理审核').trigger('click')
      if (label === '驳回评论') await view.get('textarea').setValue('不符合要求')
      await button(label).trigger('click')
      await flushPromises()
      expect(button('驳回评论').attributes('disabled')).toBeDefined()
      expect(button('通过并公开').attributes('disabled')).toBeDefined()
      await button('取消').trigger('click')
      if (label === '驳回评论') await discard('confirm')
      await flushPromises()
      course.version++
      await button('重新核对').trigger('click')
      await flushPromises()
      await button('处理审核').trigger('click')
      if (label === '驳回评论') await view.get('textarea').setValue('重新核对后确认不符合要求')
      await button(label).trigger('click')
      await flushPromises()
      expect(writes).toMatchObject([{ expected_version: 3 }, { expected_version: 4 }])
      expect(view.find('.el-dialog').exists()).toBe(false)
    },
  )
  it('下架冲突保留草稿，重新核对后使用新版本，已结案只展示未提交的草稿', async () => {
    const report = reportSample()
    const writes: unknown[] = []
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        writes.push(JSON.parse(typeof init.body === 'string' ? init.body : ''))
        report.version++
        report.comment.version++
        if (writes.length === 2) report.status = 'closed'
        return reply({}, 409)
      }
      return url.includes('?')
        ? reply({ items: [report], total: 1, page: 1, page_size: 20 })
        : reply(report)
    })
    const view = await open('comment-reports', 'all')
    await view.get('textarea').setValue('原稿')
    await button('下架并结案').trigger('click')
    await flushPromises()
    expect(view.get('textarea').element.value).toBe('原稿')
    expect(button('下架并结案').attributes('disabled')).toBeDefined()
    expect(button('无违规结案').attributes('disabled')).toBeDefined()
    await view.get('textarea').setValue('核对说明')
    await button('重新核对').trigger('click')
    await flushPromises()
    expect(view.get('textarea').element.value).toBe('核对说明')
    await button('下架并结案').trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      { expected_version: 7, content_version: 3, decision: 'offline', reason: '原稿' },
      { expected_version: 8, content_version: 4, decision: 'offline', reason: '核对说明' },
    ])
    await button('重新核对').trigger('click')
    await flushPromises()
    expect(view.text()).toContain('此案已结案')
    expect(view.get('textarea').element.value).toBe('核对说明')
    expect(view.get('textarea').attributes('readonly')).toBeDefined()
    expect(view.find('.decision-box button').exists()).toBe(false)
  })
  it('后台详情刷新中途开始编辑，503 保留说明，重读成功后可提交', async () => {
    const report = reportSample()
    let release: ((response: Response) => void) | undefined
    let reads = 0
    vi.stubGlobal('fetch', (url: string) => {
      if (url.includes('?')) return reply({ items: [report], total: 1, page: 1, page_size: 20 })
      if (++reads === 2)
        return new Promise<Response>((resolve) => {
          release = resolve
        })
      return reply(report)
    })
    const view = await open('comment-reports', 'all')
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(reads).toBe(2)
    await view.get('textarea').setValue('正在编辑')
    release?.(reply({}, 503))
    await flushPromises()
    expect(view.text()).toContain('服务暂不可用')
    expect(view.get('textarea').element.value).toBe('正在编辑')
    expect(button('无违规结案').attributes('disabled')).toBeDefined()
    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    await flushPromises()
    expect(view.get('textarea').element.value).toBe('正在编辑')
    expect(button('无违规结案').attributes('disabled')).toBeUndefined()
    expect(reads).toBe(3)
  })
  it.each([403, 404])('冲突后重读返回 %s，清除失去访问权的案件和草稿', async (status) => {
    const report = reportSample()
    let reads = 0
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (init.method === 'POST') return reply({}, 409)
      if (url.includes('?')) return reply({ items: [report], total: 1, page: 1, page_size: 20 })
      return ++reads === 2 ? reply({}, status) : reply(report)
    })
    const view = await open('comment-reports', 'all')
    await view.get('textarea').setValue('应清除的草稿')
    await button('下架并结案').trigger('click')
    await flushPromises()
    await button('重新核对').trigger('click')
    await flushPromises()
    expect(view.find('textarea').exists()).toBe(false)
    expect(view.text()).not.toContain(report.comment.body)
    if (status === 404) {
      globalThis.dispatchEvent(new Event('online'))
      await flushPromises()
      await flushPromises()
      expect(view.get('textarea').element.value).toBe('')
    }
  })
  it('两类举报同编号时切换仍需确认，放弃后另一案看不到原稿', async () => {
    const course = reportSample(),
      offering = reportSample(sample())
    vi.stubGlobal('fetch', (url: string) => {
      if (url.includes('?'))
        return reply({ items: [course, offering], total: 2, page: 1, page_size: 20 })
      return reply(url.includes('course-comment-reports') ? course : offering)
    })
    const view = await open('comment-reports', 'all')
    await view.get('textarea').setValue('短评说明')
    const target = view.findAll('.queue-list button')[1]
    await target?.trigger('click')
    await discard('continue')
    expect(view.get('textarea').element.value).toBe('短评说明')
    await target?.trigger('click')
    await discard('confirm')
    expect(view.get('.detail-panel').text()).toContain('任课老师')
    expect(view.get('textarea').element.value).toBe('')
  })
  it('取消页长变更时保留原选项与草稿，再选相同页长只查询一次', async () => {
    const report = reportSample()
    const sizes: number[] = []
    vi.stubGlobal('fetch', (url: string) => {
      if (!url.includes('?')) return reply(report)
      const limit = Number(new URL(url, 'http://localhost').searchParams.get('limit'))
      sizes.push(limit)
      return reply({ items: [report], page: 1, page_size: limit, total: 1 })
    })
    const view = await open('comment-reports', 'all')
    const select = view.get<HTMLSelectElement>('.page-size-select select')
    await view.get('textarea').setValue('举报说明')
    await select.setValue('50')
    expect(select.element.value).toBe('20')
    await discard('continue')
    expect(select.element.value).toBe('20')
    expect(view.get('textarea').element.value).toBe('举报说明')
    expect(sizes).toEqual([20])
    await select.setValue('50')
    await discard('confirm')
    expect(select.element.value).toBe('50')
    expect(view.get('textarea').element.value).toBe('')
    expect(sizes).toEqual([20, 50])
  })
})
