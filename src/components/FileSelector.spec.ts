import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import FileSelector from './FileSelector.vue'

describe('文件选择器', () => {
  it('只显示业务确认的文件名，清空控件让同名文件能再次选择', async () => {
    const wrapper = mount(FileSelector, {
      props: { file: null, buttonLabel: '选择 Excel 文件', accept: '.xlsx', hint: '仅限 .xlsx' },
    })
    const button = wrapper.get('button')
    const input = wrapper.get<HTMLInputElement>('input[type="file"]')
    const name = wrapper.get('[role="status"]')
    const file = new File(['版本一'], '资料.xlsx')
    const replacement = new File(['版本二'], file.name)
    expect(input.attributes()).toMatchObject({ accept: '.xlsx', hidden: '' })
    expect(button.attributes('aria-describedby')?.split(' ')).toHaveLength(2)
    expect(button.text()).toBe('选择 Excel 文件')
    const open = vi.spyOn(input.element, 'click')
    await button.trigger('click')
    expect(open).toHaveBeenCalledOnce()

    for (const selected of [file, replacement]) {
      Object.defineProperty(input.element, 'files', { value: [selected], configurable: true })
      Object.defineProperty(input.element, 'value', {
        value: selected.name,
        configurable: true,
        writable: true,
      })
      await input.trigger('change')
      expect(input.element.value).toBe('')
    }
    expect(wrapper.emitted('select')).toEqual([[file], [replacement]])
    expect(name.text()).toBe('')
    await wrapper.setProps({ file: replacement })
    expect(name.text()).toBe(replacement.name)

    Object.defineProperty(input.element, 'files', { value: [], configurable: true })
    await input.trigger('change')
    expect(wrapper.emitted('select')).toHaveLength(2)
    expect(name.text()).toBe(replacement.name)
    await wrapper.setProps({ file: null })
    expect(name.text()).toBe('')
    wrapper.unmount()
  })

  it('禁用时保留已选名称并暂停打开和选择', async () => {
    const file = new File(['资料'], '资料.pdf')
    const wrapper = mount(FileSelector, { props: { file, disabled: true } })
    const button = wrapper.get('button')
    const input = wrapper.get<HTMLInputElement>('input[type="file"]')
    expect(button.attributes()).toHaveProperty('disabled')
    expect(wrapper.get('[role="status"]').text()).toBe(file.name)
    const open = vi.spyOn(input.element, 'click')
    await button.trigger('click')
    expect(open).not.toHaveBeenCalled()
    Object.defineProperty(input.element, 'files', { value: [file] })
    await input.trigger('change')
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })
})
