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
async function open(kind: 'comments' | 'comment-reports' = 'comments') {
  wrapper = mount(LearningCommentQueue, {
    props: { kind },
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
