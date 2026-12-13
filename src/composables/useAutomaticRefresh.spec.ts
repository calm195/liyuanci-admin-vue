import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { expect, it, vi } from 'vitest'
import { useAutomaticRefresh } from './useAutomaticRefresh'

it('可见工作区定时读取并在回到前台时重读，编辑中跳过且离页清理', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  let editing = false
  const read = vi.fn()
  const view = mount(
    defineComponent({
      setup() {
        useAutomaticRefresh(read, () => !editing)
        return () => null
      },
    }),
  )
  try {
    vi.advanceTimersByTime(30000)
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(1)
    editing = true
    vi.advanceTimersByTime(30000)
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(1)
    editing = false
    globalThis.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    view.unmount()
    vi.advanceTimersByTime(30000)
    globalThis.dispatchEvent(new Event('focus'))
    expect(read).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
