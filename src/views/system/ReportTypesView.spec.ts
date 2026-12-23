import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAdminStore } from '@/stores/admin'
import { readReportTypes, saveReportType } from '@/services/report-types'
import type * as ReportService from '@/services/report-types'
import ReportTypesView from './ReportTypesView.vue'
vi.mock('@/services/report-types', async (original) => ({
  ...(await original<typeof ReportService>()),
  readReportTypes: vi.fn(),
  saveReportType: vi.fn(),
}))
const general = { scope: 'general', sort_order: 0 } as const
const snapshot = {
  version: 3,
  items: [{ code: 'spam', label: '广告', published: true, ...general }],
}
let wrapper: VueWrapper
beforeEach(() => {
  vi.resetAllMocks()
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'synthetic',
    account: {
      id: 'op',
      login_name: '测试管理员',
      active: true,
      version: 1,
      roles: ['super_admin'],
    },
  }
  vi.mocked(readReportTypes).mockResolvedValue(structuredClone(snapshot))
  wrapper = mount(ReportTypesView, {
    global: {
      plugins: [pinia],
      stubs: { RouterLink: true, NoticePortal: { template: '<div><slot /></div>' } },
    },
  })
})
afterEach(() => wrapper.unmount())
function button(text: string) {
  const value = wrapper.findAll('button').find((item) => item.text() === text)
  if (!value) throw new Error(`找不到按钮 ${text}`)
  return value
}
describe('举报类型运营', () => {
  it('课程专用原因显示后端提供的适用范围、显示顺序及发布状态', async () => {
    await flushPromises()
    vi.mocked(readReportTypes).mockResolvedValue({
      version: 4,
      items: [
        ...snapshot.items,
        {
          code: 'course_inaccurate',
          label: '内容不实',
          scope: 'learning_offering_comment',
          sort_order: 3,
          published: false,
        },
      ],
    })
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    const rows = wrapper.findAll('tbody tr')
    expect(rows[0]?.text()).toContain('通用举报')
    expect(
      rows[1]
        ?.findAll('td')
        .slice(1, 5)
        .map((cell) => cell.text()),
    ).toEqual(['内容不实', '授课体验', '3', '未发布'])
    await rows[1]?.findAll('button').at(-1)?.trigger('click')
    expect(wrapper.get('form').text()).toContain('适用范围：授课体验 · 显示顺序：3')
  })
  it('新增默认不发布，不允许使用已有代码覆盖原类型', async () => {
    await flushPromises()
    await button('新增类型').trigger('click')
    const inputs = wrapper.findAll('form input')
    await inputs[0]?.setValue('spam')
    await inputs[1]?.setValue('新名称')
    expect(wrapper.get('form input[type="checkbox"]').element).toHaveProperty('checked', false)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveReportType).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('该代码已存在')
  })
  it('举报类型代码最多32位，允许维护大写和连字符的历史格式', async () => {
    await flushPromises()
    await button('新增类型').trigger('click')
    const inputs = wrapper.findAll('form input')
    await inputs[0]?.setValue('A'.repeat(33))
    await inputs[1]?.setValue('合成举报类型')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(saveReportType).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('1至32位')
    const code = `A-${'x'.repeat(30)}`
    await inputs[0]?.setValue(code)
    vi.mocked(saveReportType).mockResolvedValue({
      version: 4,
      items: [{ code, label: '合成举报类型', published: false, ...general }],
    })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(saveReportType).mock.calls[0]?.[1].code).toBe(code)
  })
  it('已有类型代码不可修改，停用沿用版本并且未知结果原样重试', async () => {
    await flushPromises()
    await button('编辑').trigger('click')
    expect(wrapper.findAll('form input')[0]?.attributes('disabled')).toBeDefined()
    await wrapper.get('form input[type="checkbox"]').setValue(false)
    vi.mocked(saveReportType)
      .mockRejectedValueOnce(new Error('断网'))
      .mockResolvedValueOnce({ version: 4, items: [{ ...snapshot.items[0]!, published: false }] })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.text()).toContain('保存结果尚未确认')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(saveReportType).mock.calls[1]?.slice(0, 4)).toEqual(
      vi.mocked(saveReportType).mock.calls[0]?.slice(0, 4),
    )
    expect(wrapper.text()).toContain('未发布')
  })
  it('新增结果未知后读取到同名代码，仍用原请求确认', async () => {
    await flushPromises()
    await button('新增类型').trigger('click')
    const inputs = wrapper.findAll('form input')
    await inputs[0]?.setValue('abuse')
    await inputs[1]?.setValue('不当内容')
    const updated = {
      version: 4,
      items: [
        ...snapshot.items,
        { code: 'abuse', label: '不当内容', published: false, ...general },
      ],
    }
    vi.mocked(saveReportType)
      .mockRejectedValueOnce(new Error('断网'))
      .mockResolvedValueOnce(updated)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    vi.mocked(readReportTypes).mockResolvedValue(updated)
    globalThis.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(wrapper.text()).toContain('原请求仍待确认')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(saveReportType).mock.calls[1]?.slice(0, 4)).toEqual(
      vi.mocked(saveReportType).mock.calls[0]?.slice(0, 4),
    )
    expect(wrapper.text()).toContain('举报类型已保存')
  })
})
