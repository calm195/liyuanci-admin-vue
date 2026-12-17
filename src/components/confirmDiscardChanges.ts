import { editFocusTarget } from '@/composables/useWorkspaceFocus'
import { h } from 'vue'
import DiscardChangesContent from './DiscardChangesContent.vue'
import { ElMessageBox } from 'element-plus'
import 'element-plus/theme-chalk/el-message-box.css'
import 'element-plus/theme-chalk/el-overlay.css'

let showing = false

/** 未保存修改统一使用可访问的确认框；取消、Esc和关闭均继续编辑。 */
export async function confirmDiscardChanges(message = '当前配置尚未保存。'): Promise<boolean> {
  // 多个切换事件同时到达时，只保留第一个目标。
  if (showing) return false
  showing = true
  const restore = editFocusTarget()
  try {
    await ElMessageBox.confirm(h(DiscardChangesContent, { message }), '未保存的修改', {
      confirmButtonText: '放弃修改',
      cancelButtonText: '继续编辑',
      closeOnClickModal: false,
      // 浏览器后退改变锚点时，默认关闭路径不会返回确认结果。
      closeOnHashChange: false,
      closeOnPressEscape: true,
      distinguishCancelAndClose: true,
      customClass: 'discard-changes-dialog',
      confirmButtonClass: 'discard-confirm',
      confirmButtonType: 'default',
      cancelButtonClass: 'discard-continue',
      autofocus: false,
    })
    return true
  } catch {
    globalThis.requestAnimationFrame(() => {
      if (!showing && restore?.isConnected) restore.focus({ preventScroll: true })
    })
    return false
  } finally {
    showing = false
  }
}
