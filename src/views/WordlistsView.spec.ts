import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
vi.mock('@/components/confirmDiscardChanges', () => ({
  confirmDiscardChanges: vi.fn(() => Promise.resolve(true)),
}))
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import type { Router } from 'vue-router'
import { router as applicationRouter } from '@/router'
import AppBreadcrumb from '@/components/AppBreadcrumb.vue'
import { useAdminStore } from '@/stores/admin'
import { ApiError } from '@/services/admin'
import type * as ContentServices from '@/services/content-transport'
import type { Wordlist, WordlistHead, WordlistPage, WordlistDetail } from '@/types/wordlists'
const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  create: vi.fn(),
  publish: vi.fn(),
  builtinEntries: vi.fn(),
  createBuiltin: vi.fn(),
  preview: vi.fn(),
  restore: vi.fn(),
}))
vi.mock('@/services/content-transport', () => ({ createWordlistTransport: () => mocks }))
const published: Wordlist = {
  id: 'school-old',
  kind: 'school',
  version: 2,
  status: 'published',
  base_effective_id: null,
}
const draft: Wordlist = {
  id: 'school-draft',
  kind: 'school',
  version: 1,
  status: 'draft',
  base_effective_id: 'school-old',
}
const heads: WordlistHead[] = [
  { kind: 'crisis', version: 1, effective_id: null },
  { kind: 'school', version: 7, effective_id: 'school-old' },
  { kind: 'ordinary_violation', version: 1, effective_id: null },
]
let wrapper: VueWrapper | undefined
let router: Router
async function go(path: string) {
  const previous = router.currentRoute.value.fullPath
  await router.push(path)
  await flushPromises()
  if (previous === path && path === '/wordlists') {
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
  }
}
async function detail(id = draft.id) {
  await go(`/wordlists/${id}`)
}
function button(label: string) {
  const value = wrapper?.findAll('button').find((item) => item.text() === label)
  if (!value) throw new Error(`未找到按钮：${label}`)
  return value
}
function deferred<T>() {
  let resolve: ((value: T) => void) | undefined
  return {
    promise: new Promise<T>((done) => {
      resolve = done
    }),
    finish(value: T) {
      if (!resolve) throw new Error('未准备')
      resolve(value)
    },
  }
}
async function prepare() {
  if (!wrapper?.find('#wordlist-entries').exists()) await button('编辑词单').trigger('click')
  await wrapper?.get('#wordlist-entries').setValue(' 合成新词 \n\n 第二条 ')
  await wrapper?.get('#wordlist-workspace-editor').trigger('submit')
}
async function submit() {
  const retry = wrapper?.findAll('button').find((item) => item.text() === '核实词库操作')
  await (retry ?? button('确认提交')).trigger('click')
  await flushPromises()
}
beforeEach(async () => {
  vi.resetAllMocks()
  vi.mocked(confirmDiscardChanges).mockResolvedValue(true)
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'synthetic',
    account: {
      login_name: 'synthetic-operator',
      id: 'reviewer',
      version: 1,
      active: true,
      roles: ['review_operator'],
    },
  }
  mocks.list.mockResolvedValue({ items: [published, draft], next_cursor: null, heads })
  mocks.detail.mockImplementation((id: string) =>
    Promise.resolve({ ...(id === published.id ? published : draft), id, entries: ['合成只读词'] }),
  )
  mocks.create.mockResolvedValue({ ...draft, id: 'new-draft', version: 3 })
  mocks.publish.mockResolvedValue({ ...draft, version: 3, status: 'published' })
  router = createRouter({
    history: createMemoryHistory(),
    routes: applicationRouter.options.routes,
  })
  await router.push('/wordlists')
  await router.isReady()
  wrapper = mount(
    { components: { RouterView, AppBreadcrumb }, template: '<AppBreadcrumb /><RouterView />' },
    {
      global: {
        plugins: [pinia, router],
        stubs: {
          ElDialog: {
            props: ['modelValue', 'title'],
            template:
              '<section v-if="modelValue" role="dialog" :aria-label="title"><slot /><slot name="footer" /></section>',
          },
        },
      },
    },
  )
  await flushPromises()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})
describe('T017 REQ-015/018/019 词库页面', () => {
  it.each(['超长词条', '缺失规则词条'])(
    '本地校验拒绝%s后保持可编辑，修正后能保存',
    async (scenario) => {
      const { createWordlistTransport } = await vi.importActual<typeof ContentServices>(
        '@/services/content-transport',
      )
      const transport = vi
        .fn<typeof fetch>()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ code: 0, message: '成功', request_id: 'test', data: draft }),
            { status: 201 },
          ),
        )
      const client = createWordlistTransport('synthetic', () => true, transport)
      mocks.create.mockImplementation((...args: Parameters<typeof client.create>) =>
        client.create(...args),
      )
      await button('编辑词单').trigger('click')
      const entries = wrapper!.get('#wordlist-entries')
      await entries.setValue(scenario === '超长词条' ? '文'.repeat(1001) : '可用词')
      if (scenario === '缺失规则词条') {
        await button('添加词条规则').trigger('click')
        await wrapper!.get('.wordlist-rules input[maxlength]').setValue('不存在的词')
      }
      await wrapper!.get('#wordlist-workspace-editor').trigger('submit')
      await submit()
      expect(transport).not.toHaveBeenCalled()
      expect(wrapper!.text()).toContain(scenario === '超长词条' ? '1000' : '规则词条缺失或重复')
      expect(button('关闭').element).toHaveProperty('disabled', false)
      await button('关闭').trigger('click')
      if (scenario === '超长词条') await entries.setValue('可用词')
      else await wrapper!.get('.wordlist-rules input[maxlength]').setValue('可用词')
      await wrapper!.get('#wordlist-workspace-editor').trigger('submit')
      await submit()
      expect(transport).toHaveBeenCalledTimes(1)
    },
  )
  it('逐字输入多个变体保留分隔符，保存时提交独立且不重复的词条', async () => {
    await button('编辑词单').trigger('click')
    await button('添加词条规则').trigger('click')
    const editor = wrapper?.get('[aria-label="词条匹配与处置规则"]')
    const [entry, aliases] = editor?.findAll('input') ?? []
    if (!entry || !aliases) throw new Error('未找到词条及变体输入框')
    await entry.setValue('合成只读词')
    for (const character of 'abc,def，abc、丙') {
      await aliases.setValue(aliases.element.value + character)
    }
    expect(aliases.element.value).toBe('abc,def，abc、丙')
    await aliases.trigger('blur')
    expect(aliases.element.value).toBe('abc，def，丙')
    await button('保存草稿').trigger('click')
    await submit()
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        rules: [expect.objectContaining({ entry: '合成只读词', aliases: ['abc', 'def', '丙'] })],
      }),
      expect.any(String),
      expect.any(AbortSignal),
    )
  })
  it('旧草稿与详情链接进入同一工作区，选库后显式编辑并可取消', async () => {
    expect(wrapper?.find('#wordlist-entries').exists()).toBe(false)
    await go('/wordlists/drafts/new')
    expect(router.currentRoute.value.path).toBe('/wordlists')
    expect(wrapper?.find('#wordlist-entries').exists()).toBe(false)
    await button('编辑词单').trigger('click')
    await wrapper?.get('#wordlist-entries').setValue('未提交词条')
    vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(false)
    await button('取消编辑').trigger('click')
    expect(confirmDiscardChanges).toHaveBeenLastCalledWith('涉校词库的修改尚未保存。')
    expect(wrapper?.get('#wordlist-entries').element).toHaveProperty('value', '未提交词条')
    await button('取消编辑').trigger('click')
    await flushPromises()
    expect(confirmDiscardChanges).toHaveBeenLastCalledWith('涉校词库的修改尚未保存。')
    await flushPromises()
    await detail()
    expect(router.currentRoute.value.path).toBe('/wordlists')
    expect(router.currentRoute.value.query['version']).toBe(draft.id)
    expect(wrapper?.find('#wordlist-entries').exists()).toBe(false)
    expect(wrapper?.text()).not.toContain('未提交词条')
    expect(mocks.create).not.toHaveBeenCalled()
  })
  it('内置词条停用保存为草稿，发布前显示双词库命中差异', async () => {
    const builtin: Wordlist = { ...published, id: 'builtin-live', kind: 'builtin' }
    const next: Wordlist = {
      ...draft,
      id: 'builtin-draft',
      kind: 'builtin',
      base_effective_id: builtin.id,
    }
    const builtinHead: WordlistHead = { kind: 'builtin', version: 2, effective_id: builtin.id }
    mocks.list
      .mockResolvedValueOnce({
        items: [builtin],
        next_cursor: null,
        heads: [...heads, builtinHead],
      })
      .mockResolvedValueOnce({
        items: [builtin, next],
        next_cursor: null,
        heads: [...heads, { ...builtinHead, version: 3 }],
      })
    mocks.builtinEntries.mockResolvedValue({
      items: [
        { id: 'row', word: '内置词', label: 'example', enabled: true, disposition: 'review' },
      ],
      labels: ['example'],
      upstream_version: 'v0.3.0',
      total: 1,
    })
    mocks.createBuiltin.mockResolvedValue(next)
    mocks.preview.mockResolvedValue({
      effective: {
        routes: ['ordinary_violation'],
        matches: [
          {
            word: '内置词',
            source: 'builtin',
            kind: 'builtin',
            disposition: 'review',
            start: 2,
            end: 5,
          },
        ],
      },
      draft: {
        routes: ['school'],
        matches: [
          {
            word: '自定义词',
            source: 'custom',
            kind: 'school',
            disposition: 'review',
            start: 5,
            end: 9,
          },
        ],
      },
    })
    await go('/wordlists/builtin')
    await wrapper?.get('[role="switch"][aria-label="启用词条 内置词"]').trigger('click')
    const confirm = vi.mocked(confirmDiscardChanges).mockResolvedValue(false)
    try {
      await go('/wordlists/history')
      expect(router.currentRoute.value.name).toBe('wordlist-builtin')
      expect(confirm).toHaveBeenCalledOnce()
    } finally {
      confirm.mockResolvedValue(true)
    }
    await button('保存内置词库草稿').trigger('click')
    await submit()
    expect(mocks.createBuiltin).toHaveBeenCalledWith(
      { expected_version: 2, overrides: [{ id: 'row', enabled: false }] },
      expect.any(String),
      expect.any(AbortSignal),
    )
    await button('发布草稿').trigger('click')
    const preview = wrapper?.get('[aria-label="发布前试跑"]')
    await preview?.get('textarea').setValue('😀内置词自定义词')
    await preview?.get('form').trigger('submit')
    await flushPromises()
    expect(mocks.preview).toHaveBeenCalledWith(next.id, '😀内置词自定义词', expect.any(AbortSignal))
    expect(preview?.text()).toContain('新增 1 条、消失 1 条')
    expect(preview?.findAll('mark').map((item) => item.text())).toContain('自定义词')
    expect(mocks.publish).not.toHaveBeenCalled()
  })
  it('全选当前筛选结果跨页批量调整，并保存到同一草稿', async () => {
    const builtin: Wordlist = { ...published, id: 'builtin-live', kind: 'builtin' }
    mocks.list.mockResolvedValue({
      items: [builtin],
      next_cursor: null,
      heads: [...heads, { kind: 'builtin', version: 2, effective_id: builtin.id }],
    })
    const entries = Array.from({ length: 51 }, (_, index) => ({
      id: String(index),
      word: `合成词${index}`,
      label: 'inappropriate_oral',
      enabled: true,
      disposition: 'review' as const,
    }))
    mocks.builtinEntries.mockImplementation((_id: string, query: URLSearchParams) => {
      const offset = Number(query.get('offset'))
      return Promise.resolve({
        items: entries.slice(offset, offset + Number(query.get('limit'))),
        labels: ['inappropriate_oral'],
        upstream_version: 'v0.3.0',
        total: entries.length,
      })
    })
    mocks.createBuiltin.mockResolvedValue({ ...draft, kind: 'builtin' })
    await go('/wordlists/builtin')
    await wrapper?.get('input[type="search"]').setValue('合成词')
    await wrapper?.get('form').trigger('submit')
    await flushPromises()
    await wrapper?.get('input[aria-label^="全选"]').setValue(true)
    await flushPromises()
    expect(mocks.builtinEntries).toHaveBeenLastCalledWith(
      builtin.id,
      new URLSearchParams({ offset: '0', limit: '51', q: '合成词' }),
      expect.any(AbortSignal),
    )
    expect(wrapper?.text()).toContain('已选 51 条')
    await button('下一页').trigger('click')
    await flushPromises()
    expect(wrapper?.get('input[aria-label^="选择词条"]').element).toHaveProperty('checked', true)
    await wrapper?.get('select[aria-label="批量调整方式"]').setValue('disable')
    await button('批量调整').trigger('click')
    await button('保存内置词库草稿').trigger('click')
    await submit()
    expect(mocks.createBuiltin).toHaveBeenCalledWith(
      { expected_version: 2, overrides: entries.map(({ id }) => ({ id, enabled: false })) },
      expect.any(String),
      expect.any(AbortSignal),
    )
  })
  it('从发布记录恢复归档版本为草稿，并跳转到新版本', async () => {
    const archived: Wordlist = { ...published, id: 'archive', status: 'archived' }
    const restored: Wordlist = { ...draft, id: 'restored' }
    mocks.list.mockResolvedValue({ items: [archived, restored], next_cursor: null, heads })
    mocks.detail.mockImplementation((id: string) =>
      Promise.resolve({ ...(id === archived.id ? archived : restored), entries: ['恢复词'] }),
    )
    mocks.restore.mockResolvedValue(restored)
    await go('/wordlists/history')
    await wrapper?.get('a[href="/wordlists?version=archive"]').trigger('click')
    await flushPromises()
    await button('恢复为草稿').trigger('click')
    expect(wrapper?.text()).toContain('当前生效版继续使用')
    await submit()
    expect(mocks.restore).toHaveBeenCalledWith(
      archived.id,
      7,
      expect.any(String),
      expect.any(AbortSignal),
    )
    expect(router.currentRoute.value.path).toBe('/wordlists')
    expect(wrapper?.text()).toContain('恢复词')
    expect(mocks.publish).not.toHaveBeenCalled()
  })
  it('详情直达读取完整快照，响应标识不匹配时不展示或允许发布', async () => {
    mocks.detail.mockResolvedValueOnce({ ...draft, id: 'wrong-id', entries: ['不匹配词条'] })
    await detail()
    expect(wrapper?.find('[aria-label="词库只读详情"]').exists()).toBe(false)
    expect(wrapper?.text()).not.toContain('不匹配词条')
    expect(wrapper?.findAll('button').some((item) => item.text().startsWith('发布草稿'))).toBe(
      false,
    )
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper?.text()).toContain('合成只读词')
  })
  it('明确契约边界，创建使用heads而非列表资源最高版本', async () => {
    await flushPromises()
    expect(wrapper?.text()).toContain('不自动全量重扫历史')
    expect(wrapper?.text()).toContain('分类创建基准：7')
    await prepare()
    expect(mocks.create).not.toHaveBeenCalled()
    expect(wrapper?.text()).toContain('完整词条 2 条')
    await submit()
    expect(mocks.create).toHaveBeenCalledWith(
      {
        kind: 'school',
        entries: ['合成新词', '第二条'],
        disabled_entries: [],
        rules: [],
        expected_version: 7,
      },
      expect.any(String),
      expect.any(AbortSignal),
    )
    expect(mocks.publish).not.toHaveBeenCalled()
    expect(wrapper?.find('#wordlist-entries').exists()).toBe(false)
    expect(wrapper?.text()).toContain('尚未发布')
  })
  it('新分类也提交heads基准，空词条按契约允许，返回修改不写入', async () => {
    await flushPromises()
    await button('危机').trigger('click')
    await flushPromises()
    await button('编辑词单').trigger('click')
    await wrapper?.get('#wordlist-workspace-editor').trigger('submit')
    await button('关闭').trigger('click')
    expect(mocks.create).not.toHaveBeenCalled()
    await wrapper?.get('#wordlist-workspace-editor').trigger('submit')
    await submit()
    expect(mocks.create.mock.calls[0]?.[0]).toEqual({
      kind: 'crisis',
      entries: [],
      disabled_entries: [],
      rules: [],
      expected_version: 1,
    })
  })
  it('发布单独确认精确资源与head版本，归档只读', async () => {
    await flushPromises()
    await detail()
    await button('发布草稿').trigger('click')
    expect(mocks.publish).not.toHaveBeenCalled()
    await submit()
    expect(mocks.publish).toHaveBeenCalledWith(
      'school-draft',
      { expected_version: 1, expected_head_version: 7 },
      expect.any(String),
      expect.any(AbortSignal),
    )
    expect(wrapper?.text()).toContain('已完成扫描的案件保留原词库快照')
    await go('/wordlists')
    mocks.list.mockResolvedValue({
      items: [{ ...draft, status: 'archived' }],
      next_cursor: null,
      heads,
    })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    await button('版本记录').trigger('click')
    expect(wrapper?.text()).toContain('已归档')
    expect(wrapper?.findAll('button').some((value) => value.text().startsWith('发布草稿'))).toBe(
      false,
    )
  })
  it('重复提交只发送一次；不确定失败锁定输入且沿用原幂等键', async () => {
    await flushPromises()
    const pending = deferred<Wordlist>()
    mocks.create.mockReturnValueOnce(pending.promise)
    await prepare()
    await button('确认提交').trigger('click')
    await button('正在提交…').trigger('click')
    expect(mocks.create).toHaveBeenCalledTimes(1)
    pending.finish(draft)
    await flushPromises()
    mocks.create.mockRejectedValue(new Error('network'))
    await prepare()
    await submit()
    const key: unknown = mocks.create.mock.calls[1]?.[1]
    await submit()
    expect(mocks.create.mock.calls[2]?.[1]).toBe(key)
    expect(button('关闭').attributes('disabled')).toBeDefined()
    expect(wrapper?.get('#wordlist-entries').attributes('disabled')).toBeDefined()
    expect(mocks.create.mock.calls[2]?.[1]).toBe(key)
  })
  it('409重读全部分页并清空确认，不自动重提', async () => {
    await flushPromises()
    await prepare()
    mocks.create.mockRejectedValueOnce(new ApiError(409))
    mocks.list
      .mockResolvedValueOnce({
        items: [published],
        next_cursor: 'next',
        heads: heads.map((head) => (head.kind === 'school' ? { ...head, version: 9 } : head)),
      })
      .mockResolvedValueOnce({
        items: [{ ...draft, version: 5 }],
        next_cursor: null,
        heads: heads.map((head) => (head.kind === 'school' ? { ...head, version: 9 } : head)),
      })
    await submit()
    expect(mocks.list).toHaveBeenLastCalledWith('next', expect.any(AbortSignal))
    expect(wrapper?.text()).toContain('分类创建基准：9')
    expect(wrapper?.text()).toContain('不会自动重提')
    expect(wrapper?.find('[aria-label="词库操作确认"]').exists()).toBe(false)
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })
  it('分页循环或冲突重读失败时禁止基于不完整列表创建', async () => {
    await flushPromises()
    await prepare()
    mocks.create.mockRejectedValueOnce(new ApiError(409))
    mocks.list.mockResolvedValue({ items: [published], next_cursor: 'same', heads })
    await submit()
    expect(wrapper?.text()).toContain('重读失败')
    expect(button('保存草稿').attributes('disabled')).toBeDefined()
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })
  it.each([401, 403])('%s清空词条和版本，进入既有会话拒绝流程', async (code) => {
    await flushPromises()
    await prepare()
    mocks.create.mockRejectedValueOnce(new ApiError(code))
    await submit()
    expect(wrapper?.text()).not.toContain('合成新词')
    expect(wrapper?.find('form').exists()).toBe(false)
    expect(useAdminStore().authenticated).toBe(code !== 401)
    expect(useAdminStore().forbidden).toBe(code === 403 ? 1 : 0)
  })
  it('分页heads变化时失败关闭，不混合不同基准创建', async () => {
    await go('/wordlists')
    mocks.list
      .mockResolvedValueOnce({ items: [published], next_cursor: 'next', heads })
      .mockResolvedValueOnce({
        items: [draft],
        next_cursor: null,
        heads: heads.map((head) => ({ ...head, version: head.version + 1 })),
      })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper?.find('form').exists()).toBe(false)
    expect(wrapper?.find('[aria-label="词库基准"]').exists()).toBe(false)
  })
  it('旧生效基准草稿不可发布；发布409后清空确认并显示新生效指针', async () => {
    await flushPromises()
    await detail()
    await button('发布草稿').trigger('click')
    expect(wrapper?.text()).toContain('草稿资源版本 1')
    expect(wrapper?.text()).toContain('分类基准 7')
    mocks.publish.mockRejectedValueOnce(new ApiError(409))
    mocks.list.mockResolvedValue({
      items: [draft],
      next_cursor: null,
      heads: heads.map((head) =>
        head.kind === 'school' ? { ...head, version: 8, effective_id: 'new-effective' } : head,
      ),
    })
    await submit()
    expect(wrapper?.text()).not.toContain('new-effective')
    expect(wrapper?.text()).toContain('创建基准已被替代')
    expect(wrapper?.find('[aria-label="词库操作确认"]').exists()).toBe(false)
    expect(wrapper?.findAll('button').some((item) => item.text().startsWith('发布草稿'))).toBe(
      false,
    )
    expect(mocks.publish).toHaveBeenCalledTimes(1)
  })
  it('归档完整快照授权只读，切换/关闭详情拒绝旧响应，权限撤销清空词条', async () => {
    await flushPromises()
    const old = deferred<WordlistDetail>()
    mocks.detail.mockReturnValueOnce(old.promise)
    await detail(published.id)
    await detail(draft.id)
    await flushPromises()
    old.finish({ ...published, status: 'archived', entries: ['旧详情晚到词'] })
    await flushPromises()
    expect(wrapper?.get('[aria-label="词库只读详情"]').text()).toContain('合成只读词')
    expect(wrapper?.text()).not.toContain('旧详情晚到词')
    await go('/wordlists')
    expect(router.currentRoute.value.query['version']).toBeUndefined()
    mocks.detail.mockResolvedValueOnce({
      ...published,
      status: 'archived',
      entries: ['归档快照词'],
    })
    await detail(published.id)
    await flushPromises()
    expect(wrapper?.get('[aria-label="词库只读详情"]').text()).toContain('已归档')
    expect(wrapper?.get('[aria-label="词库只读详情"]').find('textarea').exists()).toBe(false)
    const session = useAdminStore().session
    if (!session) throw new Error('缺少会话')
    session.account.roles = ['crisis_operator']
    await flushPromises()
    expect(wrapper?.text()).not.toContain('归档快照词')
  })
  it('离开时取消详情请求，晚到的归档词条和错误不恢复', async () => {
    await flushPromises()
    const pending = deferred<WordlistDetail>()
    mocks.detail.mockReturnValueOnce(pending.promise)
    await detail(published.id)
    const signal: unknown = mocks.detail.mock.calls[0]?.[1]
    wrapper?.unmount()
    wrapper = undefined
    pending.finish({ ...published, status: 'archived', entries: ['离开后晚到'] })
    await flushPromises()
    if (!(signal instanceof AbortSignal)) throw new Error('缺少取消信号')
    expect(signal.aborted).toBe(true)
  })
  it('权限收回清空状态，晚到写入不显示回执', async () => {
    await flushPromises()
    const pending = deferred<Wordlist>()
    mocks.create.mockReturnValueOnce(pending.promise)
    await prepare()
    await button('确认提交').trigger('click')
    const session = useAdminStore().session
    if (!session) throw new Error('缺少会话')
    session.account.roles = ['crisis_operator']
    pending.finish(draft)
    await flushPromises()
    expect(wrapper?.find('form').exists()).toBe(false)
    expect(wrapper?.text()).not.toContain('草稿已创建')
  })
  it('离开取消请求，旧列表晚到不恢复；列表失败后可刷新为空', async () => {
    await go('/wordlists')
    mocks.list.mockRejectedValueOnce(new Error('network'))
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper?.find('form').exists()).toBe(false)
    mocks.list.mockResolvedValueOnce({ items: [], next_cursor: null, heads })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    await button('版本记录').trigger('click')
    expect(wrapper?.text()).toContain('暂无历史版本')
    await button('关闭').trigger('click')
    const pending = deferred<WordlistPage>()
    mocks.list.mockReturnValueOnce(pending.promise)
    globalThis.dispatchEvent(new Event('focus'))
    const signal: unknown = mocks.list.mock.calls.at(-1)?.[1]
    wrapper?.unmount()
    wrapper = undefined
    pending.finish({ items: [draft], next_cursor: null, heads })
    await flushPromises()
    expect(signal).toBeInstanceOf(AbortSignal)
    if (signal instanceof AbortSignal) expect(signal.aborted).toBe(true)
  })
})

describe('词条工作区', () => {
  it('筛选、查看、编辑、删除和启停单条词条，保存后再单独发布', async () => {
    mocks.detail.mockResolvedValueOnce({
      ...published,
      entries: ['校园合成词', '停用示例', '待删除词'],
      disabled_entries: ['停用示例'],
    })
    await go('/wordlists')
    expect(wrapper?.text()).not.toContain(published.id)
    const search = wrapper?.get('input[type="search"]')
    await search?.setValue('停用')
    expect(wrapper?.findAll('tbody tr')).toHaveLength(4)
    await button('查看').trigger('click')
    expect(wrapper?.get('[role="dialog"]').text()).toContain('停用示例')
    await button('关闭').trigger('click')
    await button('编辑词单').trigger('click')
    const disabledEntry = wrapper?.get('[role="switch"][aria-label="启用词条 停用示例"]')
    expect(disabledEntry?.attributes('aria-checked')).toBe('false')
    await disabledEntry?.trigger('click')
    expect(disabledEntry?.attributes('aria-checked')).toBe('true')
    await search?.setValue('校园')
    await button('编辑').trigger('click')
    await wrapper?.get('#wordlist-entry-text').setValue('修改后的词')
    await wrapper?.get('#wordlist-entry-form').trigger('submit')
    await search?.setValue('修改')
    const editedEntry = wrapper?.get('[role="switch"][aria-label="启用词条 修改后的词"]')
    expect(editedEntry?.attributes('aria-checked')).toBe('true')
    await editedEntry?.trigger('click')
    expect(editedEntry?.attributes('aria-checked')).toBe('false')
    await search?.setValue('待删除')
    await button('删除').trigger('click')
    await button('确认删除').trigger('click')
    expect(wrapper?.text()).not.toContain('待删除词')
    await button('新增词条').trigger('click')
    await wrapper?.get('#wordlist-entry-text').setValue('新增词条示例')
    await wrapper?.get('#wordlist-entry-form').trigger('submit')
    await button('保存草稿').trigger('click')
    expect(mocks.create).not.toHaveBeenCalled()
    mocks.detail.mockResolvedValueOnce({
      ...draft,
      id: 'new-draft',
      version: 3,
      entries: ['修改后的词', '停用示例', '新增词条示例'],
      disabled_entries: ['修改后的词'],
    })
    await submit()
    expect(mocks.create).toHaveBeenCalledWith(
      {
        kind: 'school',
        entries: ['修改后的词', '停用示例', '新增词条示例'],
        disabled_entries: ['修改后的词'],
        rules: [],
        expected_version: 7,
      },
      expect.any(String),
      expect.any(AbortSignal),
    )
    expect(mocks.publish).not.toHaveBeenCalled()
    await button('发布草稿').trigger('click')
    await submit()
    expect(mocks.publish).toHaveBeenCalledWith(
      'new-draft',
      { expected_version: 3, expected_head_version: 7 },
      expect.any(String),
      expect.any(AbortSignal),
    )
  })

  it('切换词库前确认未保存修改，冲突时保留编辑并禁止再次提交', async () => {
    await go('/wordlists')
    await button('编辑词单').trigger('click')
    await button('新增词条').trigger('click')
    await wrapper?.get('#wordlist-entry-text').setValue('未发布的新词')
    await wrapper?.get('#wordlist-entry-form').trigger('submit')
    vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(false)
    await button('危机').trigger('click')
    expect(confirmDiscardChanges).toHaveBeenLastCalledWith('涉校词库的修改尚未保存。')
    expect(wrapper?.text()).toContain('未发布的新词')
    await button('保存草稿').trigger('click')
    mocks.create.mockRejectedValueOnce(new ApiError(409))
    mocks.list.mockResolvedValue({
      items: [published],
      next_cursor: null,
      heads: heads.map((head) => (head.kind === 'school' ? { ...head, version: 8 } : head)),
    })
    await submit()
    expect(wrapper?.text()).toContain('未发布的新词')
    expect(wrapper?.text()).toContain('词库基准已变化')
    expect(button('保存草稿').attributes('disabled')).toBeDefined()
    await button('危机').trigger('click')
    await flushPromises()
    expect(confirmDiscardChanges).toHaveBeenLastCalledWith('涉校词库的修改尚未保存。')
    expect(wrapper?.text()).toContain('危机词库详情')
    expect(wrapper?.text()).not.toContain('未发布的新词')
  })
})
