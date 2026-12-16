import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, RouterView } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAdminStore } from '@/stores/admin'
import CareResourcesView from './CareResourcesView.vue'
import { parseCareResponse, careIssue } from '@/services/care-resources'

const data = {
  version: 5,
  revision: 'digest',
  verified_on: '2026-01-01',
  notice: '仅本人可见',
  channels: [
    {
      kind: 'hotline',
      use: 'hotline_24_hours',
      label: '演示热线',
      contact: '合成渠道',
      source_url: 'https://example.invalid/line',
    },
    {
      kind: 'school_appointment',
      use: 'appointment',
      label: '预约',
      contact: '原预约方式',
      source_url: 'https://example.invalid/school',
    },
    {
      kind: 'hotline',
      use: 'public',
      label: '其他热线',
      contact: '其他公共渠道',
      source_url: 'https://example.invalid/other',
    },
  ],
}
const response = () => Response.json({ code: 0, data })
afterEach(() => {
  vi.unstubAllGlobals()
})
describe('统一关怀配置', () => {
  it('旧目录不自动推定为全天渠道，缺失来源或日期不能发布', () => {
    const original = parseCareResponse({ code: 0, data })
    expect(careIssue(original)).toBe('')
    expect(careIssue({ ...original, verified_on: '2026-02-29' })).not.toBe('')
    expect(() => parseCareResponse({ code: 0, data: { ...data, channels: [] } })).toThrow()
    expect(
      careIssue({ ...original, channels: original.channels.map((c) => ({ ...c, use: 'public' })) }),
    ).not.toBe('')
    expect(
      careIssue({
        ...original,
        channels: original.channels.map((c) => ({ ...c, source_url: 'http://example.invalid' })),
      }),
    ).not.toBe('')
  })
  it('预览隔离、原键重放、已发卡不随新版本变化', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useAdminStore().session = {
      token: 'synthetic',
      account: {
        id: 'super',
        login_name: '测试',
        roles: ['super_admin'],
        active: true,
        version: 1,
      },
    }
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/', component: CareResourcesView }],
    })
    await router.push('/')
    const changed = { ...data, version: 6, revision: 'latest', notice: '更新的文案' }
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response())
      .mockRejectedValueOnce(new Error('丢失响应'))
      .mockImplementation(() => Promise.resolve(Response.json({ code: 0, data: changed })))
    vi.stubGlobal('fetch', fetcher)
    const app = mount(RouterView, {
      global: {
        plugins: [pinia, router],
        stubs: {
          FloatingNotice: true,
          WorkspaceDrawer: {
            props: ['open'],
            template: '<div v-if="open"><slot/><slot name="footer"/></div>',
          },
        },
      },
    })
    await flushPromises()
    const press = async (text: string) => {
      const b = app.findAll('button').find((b) => b.text() === text)
      if (!b) throw new Error('按钮未找到 ' + text)
      await b.trigger('click')
      await flushPromises()
    }
    await app.get('textarea').setValue('更新的文案')
    expect(app.get('aside').text()).not.toContain('更新的文案')
    expect(app.get('aside').text()).toContain('其他公共渠道')
    await press('本人关怀卡')
    expect(app.get('aside').text()).toContain('更新的文案')
    expect(app.get('aside').text()).not.toContain('其他公共渠道')
    await app.get('form').trigger('submit')
    await app.get('input[type="checkbox"]').setValue(true)
    await press('确认发布')
    expect(app.text()).toContain('发布结果待核实')
    await press('核实本次发布')
    const puts = fetcher.mock.calls.filter((c) => c[1]?.method === 'PUT')
    expect(puts).toHaveLength(2)
    expect(puts[0]?.[1]?.body).toEqual(puts[1]?.[1]?.body)
    const keys = puts.map((c) => new Headers(c[1]?.headers).get('Idempotency-Key'))
    expect(keys[0]).toBeTruthy()
    expect(keys[0]).toBe(keys[1])
    await press('已发旧卡示例')
    expect(app.get('aside').text()).toContain('仅本人可见')
    useAdminStore().clear()
    await flushPromises()
    expect(app.text()).not.toContain('仅本人可见')
    app.unmount()
  })
})
