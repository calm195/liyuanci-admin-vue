import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { useAutomaticRefresh } from './useAutomaticRefresh'

function observe(...args: Parameters<typeof useAutomaticRefresh>) {
  return mount(
    defineComponent({
      setup() {
        useAutomaticRefresh(...args)
        return () => null
      },
    }),
  )
}

it('可见工作区定时读取并在回到前台时重读，编辑中跳过且离页清理', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  let editing = false
  const read = vi.fn()
  const view = observe(read, () => !editing)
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

it('读取错误仅追加两次退避补读，网络恢复与前台事件合并，隐藏和离页停止', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  const failed = ref(false)
  const read = vi.fn()
  const view = observe(
    read,
    () => true,
    () => failed.value,
  )
  const visibility = vi.spyOn(document, 'visibilityState', 'get')
  try {
    failed.value = true
    await flushPromises()
    await vi.advanceTimersByTimeAsync(2999)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20000)
    expect(read).toHaveBeenCalledTimes(2)
    visibility.mockReturnValue('hidden')
    await vi.advanceTimersByTimeAsync(10000)
    globalThis.dispatchEvent(new Event('online'))
    expect(read).toHaveBeenCalledTimes(2)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    globalThis.dispatchEvent(new Event('focus'))
    expect(read).toHaveBeenCalledTimes(3)
    view.unmount()
    await vi.advanceTimersByTimeAsync(30000)
    expect(read).toHaveBeenCalledTimes(3)
  } finally {
    visibility.mockRestore()
    vi.useRealTimers()
  }
})
