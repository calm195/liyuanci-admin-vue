import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import LearningCatalog from './LearningCatalog.vue'
import { confirmDiscardChanges } from './confirmDiscardChanges'

vi.mock('./confirmDiscardChanges', () => ({ confirmDiscardChanges: vi.fn() }))

const id = (n: number) => '70000000-0000-4000-8000-' + String(n).padStart(12, '0')
const course = (n: number) => ({
  id: id(n),
  version: n,
  name: '课程' + n,
  enabled: true,
  type: 'general_elective',
  credits: 2,
  credit_category: null,
})
function reply(data: unknown, status = 200) {
  return Response.json(
    { code: status === 200 ? 0 : status, data, message: '读取结果', request_id: 'test' },
    {
      status,
      headers: { 'X-Learning-Version': '2.2' },
    },
  )
}
let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

async function setup(start = 1) {
  const pinia = createPinia()
  useAdminStore(pinia).session = {
    token: 'test',
    account: {
      id: id(9),
      login_name: '审核',
      version: 1,
      roles: ['review_operator'],
      active: true,
    },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/learning/courses', component: LearningCatalog, props: { section: 'courses' } },
    ],
  })
  const requests: string[] = []
  const writes: { url: string; body: unknown }[] = []
  let finish: (response: Response) => void = () => {
    throw Error('没有待返回的课程详情')
  }
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (init.method === 'PUT') {
      writes.push({ url, body: JSON.parse(typeof init.body === 'string' ? init.body : '') })
      return reply({ ...course(1), version: 2 })
    }
    if (url.includes('?')) return reply({ items: [], total: 0, page: 1, page_size: 10 })
    requests.push(url)
    if (url.endsWith(id(2)))
      return new Promise<Response>((resolve) => {
        finish = resolve
      })
    return reply(course(url.endsWith(id(1)) ? 1 : 3))
  })
  const go = (n: number) => router.push({ path: '/learning/courses', query: { record_id: id(n) } })
  await go(start)
  const view = mount(RouterView, { global: { plugins: [pinia, router] } })
  wrapper = view
  await flushPromises()
  const name = () => view.get<HTMLInputElement>('input[placeholder="输入课程全称"]')
  const resolve = async (status = 200) => {
    finish(reply(course(2), status))
    await flushPromises()
  }
  return {
    view,
    go,
    name,
    resolve,
    requests,
    writes,
    current: () => router.currentRoute.value.query['record_id'],
  }
}

it('切换期间输入新稿，迟到的乙不能覆盖甲，保存仍提交甲的 ID 和版本', async () => {
  const h = await setup()
  expect(h.name().element.value).toBe('课程1')
  await h.go(2)
  await h.name().setValue('甲的新稿')
  await h.resolve()
  expect(h.name().element.value).toBe('甲的新稿')
  expect(h.current()).toBe(id(1))
  await h.view.get('form#learning-catalog-form').trigger('submit')
  await flushPromises()
  expect(h.writes).toHaveLength(1)
  expect(h.writes[0]?.url).toBe('/api/v1/admin/learning/courses/' + id(1))
  expect(h.writes[0]?.body).toMatchObject({ name: '甲的新稿', expected_version: 1 })
})

it('已确认放弃的草稿在目标读取失败时仍能继续编辑，重试再次询问', async () => {
  const h = await setup()
  await h.name().setValue('保留的原稿')
  vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await h.go(2)
  await h.resolve(503)
  expect(h.name().element.value).toBe('保留的原稿')
  expect(h.current()).toBe(id(1))
  expect(h.view.get('#learning-catalog-form [role="alert"]').text()).toContain('暂不可用')
  await h.go(2)
  expect(h.current()).toBe(id(1))
  expect(confirmDiscardChanges).toHaveBeenCalledTimes(2)
  expect(h.requests.filter((url) => url.endsWith(id(2)))).toHaveLength(1)
})

it('未修改时正常切换，快速改选丙后不受乙的迟到响应影响', async () => {
  const h = await setup()
  await h.go(2)
  await h.go(3)
  await flushPromises()
  await h.name().setValue('丙的新稿')
  await h.resolve()
  expect(h.current()).toBe(id(3))
  expect(h.name().element.value).toBe('丙的新稿')
  expect(confirmDiscardChanges).not.toHaveBeenCalled()
})

it('等待读取时关闭，迟到结果不会重新打开编辑器', async () => {
  const h = await setup()
  await h.go(2)
  await h.view.get('[aria-label="关闭编辑窗口"]').trigger('click')
  await flushPromises()
  await h.resolve()
  expect(h.view.find('#learning-catalog-form').exists()).toBe(false)
  expect(h.current()).toBeUndefined()
})

it('从链接打开的详情晚于手动新增，不覆盖新建课程', async () => {
  const h = await setup(2)
  const add = h.view.findAll('button').find((b) => b.text() === '新增课程')
  if (!add) throw Error('找不到新增课程入口')
  await add.trigger('click')
  await flushPromises()
  await h.name().setValue('待新增')
  await h.resolve()
  expect(h.name().element.value).toBe('待新增')
  expect(h.current()).toBeUndefined()
})

it('无新修改时仅加载一次目标，等待期间禁止提交旧表单', async () => {
  const h = await setup()
  await h.go(2)
  expect(h.view.get('button[form="learning-catalog-form"]').attributes('disabled')).toBeDefined()
  await h.view.get('#learning-catalog-form').trigger('submit')
  expect(h.writes).toHaveLength(0)
  await h.resolve()
  expect(h.name().element.value).toBe('课程2')
  expect(h.view.get('button[form="learning-catalog-form"]').attributes('disabled')).toBeUndefined()
  expect(h.requests).toHaveLength(2)
  expect(confirmDiscardChanges).not.toHaveBeenCalled()
})

it('切换期间修改下拉选项仍保留当前记录，过期失败不再报错', async () => {
  const h = await setup()
  await h.go(2)
  const select = h.view.get<HTMLSelectElement>('#learning-catalog-form select')
  await select.setValue('professional_required')
  await h.resolve(503)
  expect(h.current()).toBe(id(1))
  expect(select.element.value).toBe('professional_required')
  expect(h.view.find('#learning-catalog-form [role="alert"]').exists()).toBe(false)
  expect(h.view.text()).toContain('已取消切换')
})

it('允许放弃旧稿后若又开始中文输入，切换也应取消', async () => {
  const h = await setup()
  await h.name().setValue('旧稿')
  vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(true)
  await h.go(2)
  await h.name().trigger('compositionstart')
  await h.resolve()
  expect(h.current()).toBe(id(1))
  expect(h.name().element.value).toBe('旧稿')
  expect(confirmDiscardChanges).toHaveBeenCalledTimes(1)
})

it('已有草稿时只有确认放弃并成功读到目标才切换', async () => {
  const h = await setup()
  await h.name().setValue('旧稿')
  vi.mocked(confirmDiscardChanges).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  await h.go(2)
  expect(h.current()).toBe(id(1))
  expect(h.name().element.value).toBe('旧稿')
  expect(h.requests).toHaveLength(1)
  await h.go(2)
  expect(h.name().element.value).toBe('旧稿')
  await h.resolve()
  expect(h.name().element.value).toBe('课程2')
  expect(h.current()).toBe(id(2))
  expect(confirmDiscardChanges).toHaveBeenCalledTimes(2)
})
