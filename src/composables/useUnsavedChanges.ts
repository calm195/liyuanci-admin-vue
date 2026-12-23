import { onBeforeUnmount, onMounted } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'

/** 内联编辑器和弹窗共用站内放弃确认；关闭浏览器只能用原生退出保护。 */
export function useUnsavedChanges(
  dirty: () => boolean,
  message?: string | (() => string),
  options: { guardRoute?: () => boolean; busy?: () => boolean } = {},
) {
  function confirm() {
    if (options.busy?.()) return false
    return !dirty() || confirmDiscardChanges(typeof message === 'function' ? message() : message)
  }
  function allowRoute() {
    return options.guardRoute?.() === false || confirm()
  }
  function beforeUnload(event: BeforeUnloadEvent) {
    if (dirty() || options.busy?.()) {
      event.preventDefault()
      event.returnValue = ''
    }
  }
  onBeforeRouteLeave(allowRoute)
  onBeforeRouteUpdate(
    (to, from) =>
      (to.path === from.path &&
        ['source', 'tab', 'case', 'report', 'banner', 'appeal', 'type'].every(
          (key) => to.query[key] === from.query[key],
        )) ||
      allowRoute(),
  )
  onMounted(() => globalThis.addEventListener('beforeunload', beforeUnload))
  onBeforeUnmount(() => globalThis.removeEventListener('beforeunload', beforeUnload))
  return confirm
}
