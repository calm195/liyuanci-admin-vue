import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import ResourceBatchImport from './ResourceBatchImport.vue'
import { useAdminStore } from '@/stores/admin'

const courseId = 'ac230000-0000-4000-8000-000000000001'
const otherId = 'ac230000-0000-4000-8000-000000000002'
const resourceIds = ['ac230000-0000-4000-8000-000000000003', 'ac230000-0000-4000-8000-000000000004']
const workbook = new File(['合成数据'], '资料.xlsx')
let wrapper: VueWrapper | undefined

function response(data: unknown) {
  return Response.json(
    { code: 0, message: '成功', request_id: '合成请求', data },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
function row(row_number: number) {
  return {
    row_number,
    title: '示例课程笔记',
    category: '课程',
    course: '示例课程',
    teacher: '',
    new_category: false,
    new_course: false,
    issues: [],
    course_options: [],
    offering_options: [],
    needs_course_type: false,
  }
}
function button(label: string) {
  const found = wrapper?.findAll('button').find((item) => item.text() === label)
  if (!found) throw new Error(`缺少按钮 ${label}`)
  return found
}
function uploadBody(options: RequestInit | undefined) {
  const body = options?.body
  if (!(body instanceof FormData)) throw new Error('未发送工作簿表单')
  return body
}
async function chooseWorkbook(component: VueWrapper, selection: File) {
  const input = component.get('input[name="resource-import-file"]')
  Object.defineProperty(input.element, 'files', { configurable: true, value: [selection] })
  await input.trigger('change')
}
async function start(transport: typeof fetch) {
  vi.stubGlobal('fetch', transport)
  const pinia = createPinia()
  setActivePinia(pinia)
  useAdminStore().session = {
    token: 'operator-token',
    account: {
      id: 'operator',
      login_name: '运营',
      version: 1,
      active: true,
      roles: ['review_operator'],
    },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: ResourceBatchImport }],
  })
  await router.push('/')
  const component = mount(ResourceBatchImport, {
    global: {
      plugins: [pinia, router],
      stubs: {
        ElDialog: {
          props: ['modelValue'],
          template: '<section v-if="modelValue"><slot /><slot name="footer" /></section>',
        },
      },
    },
  })
  wrapper = component
  await button('批量导入').trigger('click')
  await chooseWorkbook(component, workbook)
  await button('预检工作簿').trigger('click')
  await flushPromises()
  return component
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllGlobals()
})

describe('资料批量导入', () => {
  it('重新预检人工选择后可上架，结果未知时沿用原表格、选择、令牌和提交键', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        response({
          preview_token: '',
          rows: [
            {
              ...row(2),
              issues: [{ field: 'course', message: '存在同名课程，请选择' }],
              course_options: [
                { id: courseId, label: '示例课程 · 通选课' },
                { id: otherId, label: '示例课程 · 专业必修课' },
              ],
            },
            {
              ...row(4),
              course: '新课程',
              new_course: true,
              needs_course_type: true,
            },
          ],
        }),
      )
      .mockResolvedValueOnce(response({ preview_token: 'preview-one', rows: [row(2), row(4)] }))
      .mockRejectedValueOnce(new Error('连接中断'))
      .mockResolvedValueOnce(response({ count: 2, mode: 'publish', resource_ids: resourceIds }))
    const component = await start(transport)
    expect(component.get('.file-selector-name').text()).toBe(workbook.name)
    expect(component.text()).toContain('存在同名课程，请选择')
    expect(component.text()).not.toContain('确认导入草稿')

    await component.get('select[aria-label="第 2 行匹配课程"]').setValue(courseId)
    await component.get('select[aria-label="第 4 行新增课程类型"]').setValue('general_elective')
    expect(component.text()).toContain('请重新预检后再提交')
    await button('重新预检').trigger('click')
    await flushPromises()
    const [previewPath, previewOptions] = transport.mock.calls[1] ?? []
    expect(previewPath).toBe('/api/v1/admin/resources/import/preview')
    expect(new Headers(previewOptions?.headers).get('Authorization')).toBe('Bearer operator-token')
    const choices = uploadBody(previewOptions).get('choices')
    expect(choices).toBe(
      JSON.stringify([
        { row_number: 2, course_id: courseId },
        { row_number: 4, course_type: 'general_elective' },
      ]),
    )
    expect(component.text()).toContain('确认导入草稿')

    await component.get('input[value="publish"]').setValue(true)
    await button('确认导入并上架').trigger('click')
    await flushPromises()
    expect(component.emitted('imported')).toBeUndefined()
    expect(component.get('input[name="resource-import-file"]').attributes()).toHaveProperty(
      'disabled',
    )
    await button('核实本次导入').trigger('click')
    await flushPromises()
    const [firstPath, firstOptions] = transport.mock.calls[2] ?? []
    const [retryPath, retryOptions] = transport.mock.calls[3] ?? []
    expect(firstPath).toBe('/api/v1/admin/resources/import/commit')
    expect(retryPath).toBe(firstPath)
    const key = new Headers(firstOptions?.headers).get('Idempotency-Key')
    expect(key).toMatch(/^[a-f0-9-]{36}$/)
    expect(new Headers(retryOptions?.headers).get('Idempotency-Key')).toBe(key)
    for (const options of [firstOptions, retryOptions]) {
      const body = uploadBody(options)
      expect(body.get('file')).toBe(workbook)
      expect(body.get('choices')).toBe(choices)
      expect(body.get('preview_token')).toBe('preview-one')
      expect(body.get('mode')).toBe('publish')
    }
    expect(component.text()).toContain('已上架 2 条资料')
    expect(component.get('.file-selector-name').text()).toBe('')
    expect(component.emitted('imported')).toHaveLength(1)
  })

  it('过期结果要求重新预检，草稿状态为默认项', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ preview_token: 'old', rows: [row(2)] }))
      .mockResolvedValueOnce(
        Response.json({ code: 409, error_code: 'RESOURCE_IMPORT_PREVIEW_STALE' }, { status: 409 }),
      )
      .mockResolvedValueOnce(response({ preview_token: 'fresh', rows: [row(2)] }))
    const component = await start(transport)
    await button('确认导入草稿').trigger('click')
    await flushPromises()
    expect(uploadBody(transport.mock.calls[1]?.[1]).get('mode')).toBe('draft')
    expect(component.text()).toContain('请重新预检后再提交')
    expect(component.text()).not.toContain('核实本次导入')
    await button('重新预检').trigger('click')
    await flushPromises()
    expect(component.text()).toContain('确认导入草稿')
  })

  it('无效工作簿清除旧名称和旧预检，修正后可重新选择同名文件', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ preview_token: 'initial', rows: [row(2)] }))
      .mockResolvedValueOnce(response({ preview_token: 'rechecked', rows: [row(2)] }))
    const component = await start(transport)
    await chooseWorkbook(component, new File(['文本'], '资料.csv'))
    expect(component.text()).toContain('请选择 .xlsx 工作簿')
    expect(component.get('.file-selector-name').text()).toBe('')
    expect(button('预检工作簿').attributes()).toHaveProperty('disabled')
    expect(component.text()).not.toContain('确认导入草稿')

    const repaired = new File(['修正内容'], workbook.name)
    await chooseWorkbook(component, repaired)
    expect(component.get('.file-selector-name').text()).toBe(repaired.name)
    await button('预检工作簿').trigger('click')
    await flushPromises()
    expect(uploadBody(transport.mock.calls[1]?.[1]).get('file')).toBe(repaired)
    expect(component.text()).toContain('确认导入草稿')
  })
})
