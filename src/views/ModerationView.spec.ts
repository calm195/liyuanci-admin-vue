import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, getActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import ModerationView from './ModerationView.vue'
import { ElDialog } from 'element-plus'
import CrisisEscalation from '@/components/CrisisEscalation.vue'
import { useAdminStore } from '@/stores/admin'
import { useModerationCommands } from '@/stores/moderation-commands'
import { ApiError } from '@/services/admin'
import type * as contentService from '@/services/content-transport'
import type {
  CursorPage,
  ModerationCase,
  ModerationOutcome,
  ModerationSummary,
} from '@/types/moderation'
vi.mock('@/components/CrisisEscalation.vue', () => ({
  default: {
    name: 'CrisisEscalation',
    emits: ['busyChange', 'conflict', 'escalated'],
    template: '<span />',
  },
}))
vi.mock('vue-router', () => ({
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: mocks.beforeUpdate,
  useRouter: () => ({ push: mocks.push }),
  useRoute: () => ({ path: mocks.path, query: mocks.query }),
}))
vi.mock('@/components/confirmDiscardChanges', () => ({ confirmDiscardChanges: vi.fn() }))
type CaseRoute = { query: { case?: string; source?: string; type?: string } }
const mocks = vi.hoisted(() => {
  const query: CaseRoute['query'] = {}
  return {
    path: '/moderation',
    query,
    push: vi.fn(),
    beforeUpdate: vi.fn<(guard: (to: CaseRoute, from: CaseRoute) => Promise<boolean>) => void>(),
    list: vi.fn(),
    detail: vi.fn(),
    decide: vi.fn(),
  }
})
mocks.query = reactive(mocks.query)
vi.mock('@/services/content-transport', async (original) => ({
  ...(await original<typeof contentService>()),
  createModerationTransport: () => mocks,
}))
const first: ModerationCase = {
  id: 'case-a',
  version: 1,
  content_version: 2,
  body: '合成涉校命中正文',
  school_related: true,
  status: 'human_required',
}
const second: ModerationCase = {
  ...first,
  id: 'case-b',
  body: '另一合成正文',
  school_related: false,
}
let wrapper: VueWrapper | undefined
function button(text: string) {
  const found = wrapper?.findAll('button').find((item) => item.text() === text)
  if (!found) throw new Error(`未找到按钮：${text}`)
  return found
}
function deferred<T>() {
  let finish: ((value: T | PromiseLike<T>) => void) | undefined
  const promise = new Promise<T>((resolve) => {
    finish = resolve
  })
  return {
    promise,
    resolve(value: T | PromiseLike<T>) {
      if (!finish) throw new Error('尚未准备')
      finish(value)
    },
  }
}
async function open(id = 'case-a') {
  const found = wrapper?.findAll('.business-table tbody button')[id === first.id ? 0 : 1]
  if (!found) throw new Error('未找到案件')
  await found.trigger('click')
  await flushPromises()
}
async function processing() {
  if (!wrapper?.find('form[aria-label="审核决定"]').exists()) {
    const label = wrapper?.findAll('button').some((item) => item.text() === '核实审核结果')
      ? '核实审核结果'
      : '处理内容审核'
    await button(label).trigger('click')
    await flushPromises()
  }
}
async function confirm() {
  await processing()
  await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
  await button('确认提交').trigger('click')
  await flushPromises()
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(confirmDiscardChanges).mockResolvedValue(true)
  delete mocks.query.case
  delete mocks.query.source
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'synthetic',
    account: {
      login_name: 'synthetic-operator',
      id: 'operator',
      version: 1,
      active: true,
      roles: ['review_operator'],
    },
  }
  mocks.list.mockResolvedValue({
    items: [first, second].map(({ id, version, status, content_version }) => ({
      id,
      version,
      status,
      content_version,
    })),
    next_cursor: null,
  })
  mocks.detail.mockImplementation((id: string) =>
    Promise.resolve(id === first.id ? { ...first } : { ...second }),
  )
  mocks.decide.mockResolvedValue({
    content_decision: 'approved',
    business_outcome: 'cancelled',
    version: 2,
  })
  wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})
describe('T017 真实内容审核页面交互', () => {
  it.each(['获焦', '定时'])(
    '%s刷新中切换案件，迟到列表不能拦截审核或覆盖写后结果',
    async (source) => {
      await flushPromises()
      if (source === '定时') {
        wrapper?.unmount()
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
        const pinia = getActivePinia()
        if (!pinia) throw new Error('缺少会话')
        wrapper = mount(ModerationView, {
          global: { plugins: [pinia], stubs: { RouterLink: true } },
        })
        await flushPromises()
      }
      try {
        const slow = deferred<CursorPage<ModerationSummary>>()
        mocks.list.mockClear().mockReturnValueOnce(slow.promise)
        if (source === '定时') vi.advanceTimersByTime(30000)
        else globalThis.dispatchEvent(new Event('focus'))
        await flushPromises()
        expect(mocks.list).toHaveBeenCalledTimes(1)
        await open()
        await open(second.id)
        if (source === '获焦') slow.resolve({ items: [], next_cursor: null })
        await flushPromises()
        expect(wrapper?.text()).toContain(second.body)
        expect(useModerationCommands().pending).toBeNull()
        await confirm()
        if (source === '定时') slow.resolve({ items: [], next_cursor: null })
        await flushPromises()
        expect(mocks.decide).toHaveBeenCalledTimes(1)
        expect(mocks.decide.mock.calls[0]?.[0]).toBe(second.id)
        expect(useModerationCommands().pending).toBeNull()
        expect(wrapper?.get('[aria-label="案件列表"]').attributes('aria-busy')).toBe('false')
        expect(wrapper?.findAll('.business-table tbody tr')).toHaveLength(2)
      } finally {
        if (source === '定时') {
          wrapper?.unmount()
          wrapper = undefined
          vi.useRealTimers()
        }
      }
    },
  )

  it('列表不加载正文，案件详情展示精确正文版本及涉校审核命中', async () => {
    await flushPromises()
    expect(wrapper?.text()).not.toContain('合成涉校命中正文')
    expect(mocks.detail).not.toHaveBeenCalled()
    await open()
    expect(wrapper?.text()).toContain('合成涉校命中正文')
    expect(wrapper?.text()).toContain('正文版本 2')
    expect(wrapper?.text()).toContain('本版本命中涉校审核规则')
    expect(wrapper?.text()).toContain('未提供词库命中明细')
    expect(wrapper?.get('form[aria-label="审核案件筛选"]').find('input').exists()).toBe(false)
    await open('case-b')
    expect(wrapper?.text()).not.toContain('本版本命中涉校审核规则')
  })
  it('历史已通过案件只读展示该版本的涉校词条和匹配位置', async () => {
    await flushPromises()
    mocks.detail.mockResolvedValueOnce({
      ...first,
      status: 'approved',
      body: '一次校园活动',
      wordlist_evidence: {
        engine_version: 'matcher-v1',
        crisis_version: '1',
        school_version: '12',
        ordinary_version: '1',
        matches: [
          {
            word: '校园',
            source: 'custom',
            kind: 'school',
            disposition: 'review',
            field: 'body',
            start: 2,
            end: 4,
          },
        ],
      },
    })
    await open()
    const detail = wrapper!.get('[aria-label="案件详情"]')
    expect(detail.text()).toContain('当前状态只读')
    expect(detail.get('.banner').text()).toBe('本版本命中涉校审核规则。')
    expect(detail.get('details').text()).toContain('涉校 12')
    expect(detail.get('details').text()).toContain('正文 2–4')
    expect(detail.get('mark').text()).toBe('校园')
  })
  it.each([
    ['accepted', '已选定应愿人'],
    ['matching', '应愿中'],
    ['withdrawn', '已撤回'],
  ])('首案回执丢失后同键重试取得 %s，下一案件可用新键提交并收到回执', async (state, label) => {
    const { createModerationTransport } = await vi.importActual<typeof contentService>(
      '@/services/content-transport',
    )
    function receipt(business: string) {
      return Response.json({
        code: 0,
        message: '成功',
        request_id: 'review',
        data: { content_decision: 'approved', business_outcome: business, version: 2 },
      })
    }
    const transport = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('首案回执丢失'))
      .mockResolvedValueOnce(receipt(state))
      .mockResolvedValueOnce(receipt('published'))
    const client = createModerationTransport('synthetic', () => true, transport)
    mocks.decide.mockImplementation((...args: Parameters<typeof client.decide>) =>
      client.decide(...args),
    )

    await flushPromises()
    await open(first.id)
    await confirm()
    const pending = useModerationCommands().pending
    expect(pending?.id).toBe(first.id)
    expect(pending?.key).toMatch(/\S/u)
    expect(wrapper?.text()).toContain('审核结果尚未确认')

    await button('原样重试').trigger('click')
    await flushPromises()
    expect(wrapper?.get('[aria-label="审核回执"]').text()).toContain('业务结果：' + label)
    expect(useModerationCommands().pending).toBeNull()

    await open(second.id)
    await confirm()
    expect(wrapper?.get('[aria-label="审核回执"]').text()).toContain('业务结果：已公开')
    expect(useModerationCommands().pending).toBeNull()

    const requests = transport.mock.calls.map(([url, init]) => ({
      url,
      key: new Headers(init?.headers).get('Idempotency-Key'),
      body: init?.body,
    }))
    const decision = JSON.stringify({ decision: 'approved', expected_version: 1 })
    expect(requests.map((request) => request.url)).toEqual([
      '/api/v1/admin/moderation-tasks/case-a/decision',
      '/api/v1/admin/moderation-tasks/case-a/decision',
      '/api/v1/admin/moderation-tasks/case-b/decision',
    ])
    expect(requests.map((request) => request.body)).toEqual([decision, decision, decision])
    expect(requests[0]?.key).toBe(pending?.key)
    expect(requests[1]?.key).toBe(pending?.key)
    expect(requests[2]?.key).toMatch(/\S/u)
    expect(requests[2]?.key).not.toBe(pending?.key)
  })
  it('内容通过与业务取消分开展示，不能把通过当作公开', async () => {
    await flushPromises()
    await open()
    await confirm()
    expect(wrapper?.text()).toContain('内容判定：通过')
    expect(wrapper?.text()).toContain('业务结果：业务已取消')
    expect(wrapper?.find('blockquote').exists()).toBe(false)
    expect(mocks.decide).toHaveBeenCalledWith(
      'case-a',
      { decision: 'approved', expected_version: 1 },
      expect.any(String),
      expect.any(AbortSignal),
    )
  })
  it('驳回必填去空白原因和建议，提交前可返回修改', async () => {
    await flushPromises()
    await open()
    await processing()
    await wrapper?.get('input[value="rejected"]').setValue()
    await wrapper?.get('#moderation-reason').setValue(' ')
    await wrapper?.get('#moderation-suggestion').setValue('请改写')
    expect(button('核对操作').attributes('disabled')).toBeDefined()
    await wrapper?.get('#moderation-reason').setValue(' 合成违规 ')
    await processing()
    await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
    expect(mocks.decide).not.toHaveBeenCalled()
    await button('返回修改').trigger('click')
    await confirm()
    expect(mocks.decide).toHaveBeenCalledWith(
      'case-a',
      {
        decision: 'rejected',
        expected_version: 1,
        reason: '合成违规',
        revision_suggestion: '请改写',
      },
      expect.any(String),
      expect.any(AbortSignal),
    )
  })
  it('409重新读取新正文版本并清空旧决定，不自动重提', async () => {
    await flushPromises()
    await open()
    mocks.decide.mockRejectedValueOnce(new ApiError(409))
    mocks.detail.mockResolvedValueOnce({
      ...first,
      version: 3,
      content_version: 4,
      body: '新版合成正文',
      school_related: false,
    })
    await confirm()
    expect(wrapper?.text()).toContain('新版合成正文')
    expect(wrapper?.text()).toContain('旧操作不会自动重试')
    expect(wrapper?.text()).not.toContain('合成涉校命中正文')
    expect(mocks.decide).toHaveBeenCalledTimes(1)
    expect(wrapper?.find('[aria-label="操作确认"]').exists()).toBe(false)
  })
  it('409重读期间切案，旧冲突提示不污染新案', async () => {
    await flushPromises()
    await open()
    const reread = deferred<ModerationCase>()
    mocks.decide.mockRejectedValueOnce(new ApiError(409))
    mocks.detail.mockReturnValueOnce(reread.promise)
    await confirm()
    await open('case-b')
    reread.resolve({ ...first, version: 3 })
    await flushPromises()
    expect(wrapper?.text()).toContain('另一合成正文')
    expect(wrapper?.text()).not.toContain('旧操作不会自动重试')
  })
  it('切案后旧正文和旧回执晚到不影响新案', async () => {
    await flushPromises()
    const old = deferred<ModerationCase>()
    mocks.detail.mockReturnValueOnce(old.promise)
    await open()
    await open('case-b')
    old.resolve(first)
    await flushPromises()
    expect(wrapper?.text()).toContain('另一合成正文')
    const write = deferred<ModerationOutcome>()
    mocks.decide.mockReturnValueOnce(write.promise)
    await processing()
    await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
    await button('确认提交').trigger('click')
    expect(wrapper?.findAll('button').some((item) => item.text() === '刷新列表')).toBe(false)
    wrapper?.unmount()
    const pinia = getActivePinia()
    if (!pinia) throw new Error('缺少会话')
    wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
    await flushPromises()
    await open()
    write.resolve({ content_decision: 'approved', business_outcome: 'published', version: 2 })
    await flushPromises()
    expect(wrapper?.text()).toContain('合成涉校命中正文')
    expect(wrapper?.find('[aria-label="审核回执"]').exists()).toBe(false)
  })
  it('重复提交只发一次，同内容失败重试使用同一幂等键', async () => {
    await flushPromises()
    await open()
    const pending = deferred<ModerationOutcome>()
    mocks.decide.mockReturnValueOnce(pending.promise)
    await processing()
    await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
    await button('确认提交').trigger('click')
    await button('正在提交…').trigger('click')
    expect(mocks.decide).toHaveBeenCalledTimes(1)
    pending.resolve({ content_decision: 'approved', business_outcome: 'ready', version: 2 })
    await flushPromises()
    await open()
    mocks.decide.mockRejectedValueOnce(new Error('offline'))
    await confirm()
    const key: unknown = mocks.decide.mock.calls[1]?.[2]
    await button('原样重试').trigger('click')
    await flushPromises()
    expect(mocks.decide.mock.calls[2]?.[2]).toBe(key)
  })
  it.each([new Error('offline'), new ApiError(503), new ApiError(408), new ApiError(429)])(
    '未知结果关闭重开只用原请求核实，不产生新决定：%s',
    async (failure) => {
      await flushPromises()
      await open()
      await processing()
      await wrapper?.get('input[value="rejected"]').setValue()
      await wrapper?.get('#moderation-reason').setValue('原始审核理由')
      await wrapper?.get('#moderation-suggestion').setValue('原始修改建议')
      mocks.decide.mockRejectedValueOnce(failure)
      await confirm()
      const original = mocks.decide.mock.calls[0]
      expect(original).toBeDefined()
      await button('取消处理').trigger('click')
      await flushPromises()
      expect(wrapper?.find('[aria-label="待确认审核"]').exists()).toBe(true)
      await processing()
      expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
      expect(wrapper?.text()).toContain('原始审核理由')
      expect(wrapper?.text()).toContain('原始修改建议')
      await button('原样重试').trigger('click')
      await flushPromises()
      expect(mocks.decide).toHaveBeenCalledTimes(2)
      expect(mocks.decide.mock.calls[1]?.slice(0, 3)).toEqual(original?.slice(0, 3))
      expect(useModerationCommands().pending).toBeNull()
    },
  )
  it('未知结果关闭案件、刷新及路由重入后仍保留原正文和键', async () => {
    await flushPromises()
    await open()
    mocks.decide.mockRejectedValueOnce(new Error('offline'))
    await confirm()
    const original = mocks.decide.mock.calls[0]
    await button('取消处理').trigger('click')
    await button('关闭案件').trigger('click')
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    wrapper?.unmount()
    const pinia = getActivePinia()
    if (!pinia) throw new Error('缺少会话')
    wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
    await flushPromises()
    expect(wrapper.find('[aria-label="待确认审核"]').exists()).toBe(true)
    await open('case-b')
    expect(wrapper.text()).not.toContain('处理内容审核')
    expect(wrapper.find('form[aria-label="审核决定"]').exists()).toBe(false)
    await button('原样重试').trigger('click')
    await flushPromises()
    expect(mocks.decide.mock.calls[1]?.slice(0, 3)).toEqual(original?.slice(0, 3))
    expect(wrapper.text()).toContain('审核回执')
  })
  it('未知审核命令在换号后清除，不向新账号恢复理由或原请求', async () => {
    await flushPromises()
    await open()
    mocks.decide.mockRejectedValueOnce(new Error('offline'))
    await confirm()
    expect(useModerationCommands().pending).not.toBeNull()
    const admin = useAdminStore()
    if (!admin.session) throw new Error('缺少会话')
    admin.session = {
      ...admin.session,
      token: 'another-session',
      account: { ...admin.session.account, id: 'another-operator' },
    }
    await flushPromises()
    expect(useModerationCommands().pending).toBeNull()
    expect(wrapper?.find('[aria-label="待确认审核"]').exists()).toBe(false)
    expect(wrapper?.text()).not.toContain('合成涉校命中正文')
  })
  it('只提供正式审核决定，不显示未交付的下线或解除入口', async () => {
    await flushPromises()
    expect(wrapper?.text()).not.toContain('合成内容处置样例')
    expect(wrapper?.text()).not.toContain('解除普通限制')
    expect(wrapper?.text()).not.toContain('普通违规下线')
  })
  it.each([401, 403])('%s 清空正文，401清会话而403进入拒绝流程', async (status) => {
    await flushPromises()
    await open()
    mocks.decide.mockRejectedValueOnce(new ApiError(status))
    await confirm()
    expect(wrapper?.find('blockquote').exists()).toBe(false)
    expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
    expect(useModerationCommands().pending).toBeNull()
    expect(useAdminStore().authenticated).toBe(status !== 401)
    expect(useAdminStore().forbidden).toBe(status === 403 ? 1 : 0)
  })
  it('权限收回和离开页面取消请求，旧内容不再展示', async () => {
    await flushPromises()
    await open()
    const current = useAdminStore().session
    if (!current) throw new Error('缺少合成会话')
    current.account.roles = ['crisis_operator']
    await flushPromises()
    expect(wrapper?.text()).not.toContain('合成涉校命中正文')
    expect(wrapper?.find('.business-table tbody button').exists()).toBe(false)
    const requestSignal: unknown = mocks.detail.mock.calls[0]?.[1]
    wrapper?.unmount()
    wrapper = undefined
    if (!(requestSignal instanceof AbortSignal)) throw new Error('缺少取消信号')
    expect(requestSignal.aborted).toBe(true)
  })
  it('列表失败可重试为空，分页清除正文；未知状态只读', async () => {
    await flushPromises()
    await open()
    mocks.list.mockRejectedValueOnce(new Error('offline'))
    await button('关闭案件').trigger('click')
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper?.find('blockquote').exists()).toBe(false)
    mocks.list.mockResolvedValueOnce({ items: [], next_cursor: null })
    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    await flushPromises()
    expect(wrapper?.text()).toContain('暂无审核案件')
    mocks.list.mockResolvedValue({
      items: [{ id: first.id, version: 1, status: 'human_required' }],
      next_cursor: 'next',
    })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    await open()
    await button('下一页').trigger('click')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith('next', expect.any(AbortSignal), {
      status: 'human_required',
      kind: '',
    })
    await button('上一页').trigger('click')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'human_required',
      kind: '',
    })
    mocks.detail.mockResolvedValueOnce({ ...first, status: 'future-state' })
    await open()
    expect(wrapper?.text()).toContain('当前状态只读')
    expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  })
})

it('列表与案件详情只读，取消处理清空意见但保留正文和当前查询', async () => {
  await flushPromises()
  await open()
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  expect(wrapper?.get('[aria-label="案件详情"]').find('textarea').exists()).toBe(false)
  await processing()
  await wrapper?.get('input[value="rejected"]').setValue()
  await wrapper?.get('#moderation-reason').setValue('旧原因')
  await wrapper?.get('#moderation-suggestion').setValue('旧建议')
  await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
  await button('取消处理').trigger('click')
  await flushPromises()
  expect(wrapper?.text()).toContain('合成涉校命中正文')
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  expect(mocks.list).toHaveBeenCalledTimes(1)
  expect(mocks.decide).not.toHaveBeenCalled()
  await processing()
  expect(wrapper?.get('input[value="approved"]').element).toHaveProperty('checked', true)
  expect(wrapper?.find('[aria-label="操作确认"]').exists()).toBe(false)
})
it('处理期间禁用切案和查询，提交期间不能取消，404后关闭失效正文', async () => {
  await flushPromises()
  await open()
  await processing()
  const pending = deferred<ModerationOutcome>()
  mocks.decide.mockReturnValueOnce(pending.promise)
  await wrapper?.get('form[aria-label="审核决定"]').trigger('submit')
  await button('确认提交').trigger('click')
  const done = vi.fn()
  const beforeClose = wrapper?.findComponent(ElDialog).props('beforeClose')
  if (typeof beforeClose !== 'function') throw new Error('缺少关闭拦截')
  beforeClose(done)
  expect(done).not.toHaveBeenCalled()
  await button('取消处理').trigger('click')
  await open('case-b')
  expect(wrapper?.text()).not.toContain('合成涉校命中正文')
  expect(wrapper?.text()).not.toContain('另一合成正文')
  expect(wrapper?.find('[aria-label="待确认审核"]').exists()).toBe(true)
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  pending.resolve(Promise.reject(new ApiError(404)))
  await flushPromises()
  expect(wrapper?.find('blockquote').exists()).toBe(false)
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
})
it('危机升级从详情显式打开独立抽屉，忙碌时禁止关闭，冲突后重读且清空抽屉', async () => {
  const session = useAdminStore().session
  if (!session) throw new Error('缺少会话')
  session.account.roles = ['review_operator', 'crisis_operator']
  await flushPromises()
  await open()
  expect(wrapper?.findComponent(CrisisEscalation).exists()).toBe(false)
  await button('升级危机').trigger('click')
  await flushPromises()
  const escalation = wrapper?.findComponent(CrisisEscalation)
  if (!escalation) throw new Error('缺少升级组件')
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  escalation.vm.$emit('busyChange', true)
  await flushPromises()
  await button('取消处理').trigger('click')
  expect(wrapper?.findComponent(CrisisEscalation).exists()).toBe(true)
  escalation.vm.$emit('busyChange', false)
  mocks.detail.mockResolvedValueOnce({ ...first, version: 4, content_version: 5 })
  escalation.vm.$emit('conflict')
  await flushPromises()
  expect(wrapper?.findComponent(CrisisEscalation).exists()).toBe(false)
  expect(wrapper?.text()).toContain('案件版本 4')
  expect(wrapper?.find('form[aria-label="审核决定"]').exists()).toBe(false)
  expect(mocks.decide).not.toHaveBeenCalled()
})
it('普通审核角色不展示危机升级入口', async () => {
  await flushPromises()
  await open()
  expect(wrapper?.findAll('button').some((item) => item.text() === '升级危机')).toBe(false)
})

it('危机升级确认后清除原正文与操作，并跳转危机工作台', async () => {
  const session = useAdminStore().session
  if (!session) throw new Error('缺少会话')
  session.account.roles = ['review_operator', 'crisis_operator']
  await flushPromises()
  await open()
  await button('升级危机').trigger('click')
  await flushPromises()
  wrapper
    ?.findComponent(CrisisEscalation)
    .vm.$emit('escalated', { id: 'crisis-new', version: 1, status: 'open' })
  await flushPromises()
  expect(mocks.push).toHaveBeenCalledWith({ path: '/crisis', query: { case: 'crisis-new' } })
  expect(wrapper?.find('blockquote').exists()).toBe(false)
  expect(wrapper?.findComponent(CrisisEscalation).exists()).toBe(false)
  expect(mocks.decide).not.toHaveBeenCalled()
})

it('通过关联入口直接读取授权审核案件，无需从列表手动匹配编号', async () => {
  await flushPromises()
  wrapper?.unmount()
  const pinia = getActivePinia()
  if (!pinia) throw new Error('缺少后台会话')
  mocks.query.case = second.id
  wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
  await flushPromises()
  expect(mocks.detail).toHaveBeenLastCalledWith(second.id, expect.any(AbortSignal))
  expect(wrapper.text()).toContain(second.body)
})

it('同页切换关联审核案件时只展示当前授权响应，移除链接时关闭详情', async () => {
  await flushPromises()
  const oldDetail = deferred<ModerationCase>()
  mocks.detail.mockReturnValueOnce(oldDetail.promise)
  mocks.query.case = first.id
  await flushPromises()
  const oldSignal: unknown = mocks.detail.mock.calls[0]?.[1]
  expect(oldSignal).toBeInstanceOf(AbortSignal)
  mocks.query.case = second.id
  await flushPromises()
  expect(mocks.detail).toHaveBeenLastCalledWith(second.id, expect.any(AbortSignal))
  expect(oldSignal).toHaveProperty('aborted', true)
  oldDetail.resolve(first)
  await flushPromises()
  expect(wrapper?.text()).toContain(second.body)
  expect(wrapper?.text()).not.toContain(first.body)
  delete mocks.query.case
  await flushPromises()
  expect(wrapper?.text()).not.toContain(second.body)
})

it('同页关联跳转先确认放弃未保存意见', async () => {
  await flushPromises()
  await open()
  await processing()
  await wrapper?.get('input[value="rejected"]').setValue()
  await wrapper?.get('#moderation-reason').setValue('尚未保存的理由')
  const guard = mocks.beforeUpdate.mock.calls[0]?.[0]
  if (!guard) throw new Error('缺少关联案件导航拦截')
  const target = { query: { case: second.id } }
  const from = { query: {} }
  vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(false)
  await expect(guard(target, from)).resolves.toBe(false)
  expect(wrapper?.get('#moderation-reason').element).toHaveProperty('value', '尚未保存的理由')
  await expect(guard(target, from)).resolves.toBe(true)
  expect(wrapper?.find('#moderation-reason').exists()).toBe(false)
})

describe('内容审核筛选与游标', () => {
  it('默认请求需要审核，类型和状态改变立即筛选，翻页保留筛选且换条件回首页', async () => {
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'human_required',
      kind: '',
    })
    mocks.list.mockResolvedValue({
      items: [
        { id: 'pending-z', status: 'human_required', version: 1 },
        { id: 'approved-a', status: 'approved', version: 1 },
      ],
      next_cursor: 'next-filtered',
    })
    const selects = wrapper?.get('form[aria-label="审核案件筛选"]').findAll('select') ?? []
    expect(selects).toHaveLength(2)
    await selects[0]?.setValue('all')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'all',
      kind: '',
    })
    await selects[1]?.setValue('wish')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'all',
      kind: 'wish',
    })
    expect(wrapper?.findAll('tbody tr')[0]?.text()).toContain('待人工审核')
    await button('下一页').trigger('click')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith('next-filtered', expect.any(AbortSignal), {
      status: 'all',
      kind: 'wish',
    })
    await selects[1]?.setValue('message')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'all',
      kind: 'message',
    })
    expect(button('上一页').attributes('disabled')).toBeDefined()
    await button('重置筛选').trigger('click')
    await flushPromises()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'human_required',
      kind: '',
    })
  })
  it('审核编辑期间锁定搜索筛选，审核完成沿用筛选刷新', async () => {
    await flushPromises()
    await open()
    await processing()
    expect(
      wrapper?.get('form[aria-label="审核案件筛选"] fieldset').attributes('disabled'),
    ).toBeDefined()
    await confirm()
    expect(mocks.list).toHaveBeenLastCalledWith(null, expect.any(AbortSignal), {
      status: 'human_required',
      kind: '',
    })
  })
})

it('缺少署名处理结果时不允许通过或驳回，重新读取后提交同版候选凭据', async () => {
  await flushPromises()
  const comment = { ...first, kind: 'wish_comment' }
  mocks.detail
    .mockResolvedValueOnce({ ...comment, commentReview: { state: 'blocked' } })
    .mockResolvedValueOnce({
      ...comment,
      commentReview: { state: 'masked', nickname: '🐟[已替换]', token: 'opaque' },
    })
  await open()
  expect(wrapper?.text()).toContain('暂不能通过或驳回')
  expect(wrapper?.text()).not.toContain('处理内容审核')
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  await flushPromises()
  expect(wrapper?.text()).toContain('🐟[已替换]')
  expect(wrapper?.text()).not.toContain('opaque')
  await confirm()
  expect(mocks.decide).toHaveBeenCalledWith(
    first.id,
    {
      decision: 'approved',
      expected_version: 1,
      expected_content_version: 2,
      candidate_token: 'opaque',
    },
    expect.any(String),
    expect.any(AbortSignal),
  )
})

it('同页切换任务盒心愿与评论来源，确认放弃草稿后清旧详情并取消上一队列读取', async () => {
  await flushPromises()
  await open()
  await processing()
  await wrapper?.get('input[value="rejected"]').setValue()
  await wrapper?.get('#moderation-reason').setValue('未提交原因')
  const guard = mocks.beforeUpdate.mock.calls[0]?.[0]
  if (!guard) throw new Error('缺少审核来源导航拦截')
  const target = { query: { source: 'task-box' } }
  vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(false)
  await expect(guard(target, { query: {} })).resolves.toBe(false)
  expect(wrapper?.get('#moderation-reason').element).toHaveProperty('value', '未提交原因')
  await expect(guard(target, { query: {} })).resolves.toBe(true)
  const slow = deferred<CursorPage<ModerationSummary>>()
  mocks.list.mockReturnValueOnce(slow.promise)
  const pinia = getActivePinia()
  if (!pinia) throw new Error('缺少会话')
  const switchTab = async (type: string) => {
    wrapper?.unmount()
    mocks.path = '/task-box/reviews'
    mocks.query.type = type
    wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
    await flushPromises()
  }
  await switchTab('wish')
  const previous = mocks.list.mock.calls.at(-1)
  expect(previous?.[2]).toMatchObject({ kind: 'task_box_wish' })
  expect(wrapper?.text()).not.toContain(first.body)
  await switchTab('comment')
  mocks.path = '/moderation'
  delete mocks.query.type
  expect(previous?.[1]).toHaveProperty('aborted', true)
  expect(mocks.list.mock.calls.at(-1)?.[2]).toMatchObject({ kind: 'task_box_comment' })
  slow.resolve({ items: [], next_cursor: null })
  await flushPromises()
  expect(wrapper?.findAll('.business-table tbody tr')).toHaveLength(2)
})

it('任务盒案件核对列表和详情的期次，缺少期次的旧响应禁止降级处理', async () => {
  await flushPromises()
  mocks.list.mockResolvedValue({
    items: [{ ...first, kind: 'wish', task_box_event_id: 'winter' }],
    next_cursor: null,
  })
  await wrapper
    ?.get('form[aria-label="审核案件筛选"] select:last-of-type')
    .setValue('human_required')
  await wrapper?.get('form[aria-label="审核案件筛选"]').trigger('submit')
  await flushPromises()
  await open()
  expect(wrapper?.text()).toContain('任务盒期次已变更')
  expect(wrapper?.text()).not.toContain(first.body)
})
it('临时失败自动补读，已失效案件不会在每次聚焦时重复调阅', async () => {
  await flushPromises()
  mocks.detail.mockRejectedValueOnce(new ApiError(503)).mockRejectedValueOnce(new ApiError(404))
  await open()
  globalThis.dispatchEvent(new Event('online'))
  await flushPromises()
  expect(mocks.detail).toHaveBeenCalledTimes(2)
  globalThis.dispatchEvent(new Event('focus'))
  await flushPromises()
  expect(mocks.detail).toHaveBeenCalledTimes(2)
  expect(wrapper?.text()).not.toContain(first.body)
})
it('任务盒确认和待核实均保留期次、版本与标题，窄屏数字带字段名，隐藏案件编号', async () => {
  await flushPromises()
  wrapper?.unmount()
  const pinia = getActivePinia()
  if (!pinia) throw new Error('测试会话不可用')
  const detail = {
    ...first,
    kind: 'wish',
    task_box_event_id: 'winter',
    event_name: '冬日期次',
    title: '希望期末顺利',
  }
  mocks.path = '/task-box/reviews'
  mocks.query.type = 'wish'
  mocks.list.mockResolvedValue({ items: [detail], next_cursor: null })
  mocks.detail.mockResolvedValue(detail)
  mocks.decide.mockRejectedValueOnce(new Error('网络失败'))
  try {
    wrapper = mount(ModerationView, { global: { plugins: [pinia], stubs: { RouterLink: true } } })
    await flushPromises()
    for (const label of ['本页序号', '案件版本', '正文版本', '提交时间', '状态', '操作'])
      expect(wrapper.find('tbody [data-label="' + label + '"]').exists()).toBe(true)
    await open()
    await confirm()
    expect(wrapper.text()).not.toContain(first.id)
    expect(wrapper.get('[aria-label="待确认审核"]').text()).toContain(detail.title)
    await button('取消处理').trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain(first.id)
    expect(wrapper.get('[aria-label="待确认审核"]').text()).toContain('冬日期次')
    expect(wrapper.get('[aria-label="待确认审核"]').text()).toContain('正文版本 2')
    mocks.decide.mockResolvedValueOnce({
      content_decision: 'approved',
      business_outcome: 'ready',
      version: first.version,
    })
    await button('原样重试').trigger('click')
    await flushPromises()
    expect(wrapper.find('[aria-label="待确认审核"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="审核回执"]').exists()).toBe(false)
    await button('原样重试').trigger('click')
    await flushPromises()
    expect(mocks.decide.mock.calls[0]?.slice(0, 3)).toEqual(mocks.decide.mock.calls[1]?.slice(0, 3))
  } finally {
    mocks.path = '/moderation'
    delete mocks.query.type
  }
})
