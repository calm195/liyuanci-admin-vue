<script setup lang="ts">
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { nextTick, onUpdated, ref, watch } from 'vue'
import { ElDialog, ElDrawer } from 'element-plus'
import 'element-plus/theme-chalk/el-drawer.css'
import 'element-plus/theme-chalk/el-dialog.css'
import 'element-plus/theme-chalk/el-overlay.css'
const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    description?: string
    busy?: boolean
    dirty?: boolean | undefined
    presentation?: 'drawer' | 'dialog'
    guardRoute?: boolean
    centered?: boolean
  }>(),
  { dirty: undefined, description: '', presentation: 'drawer', guardRoute: true },
)
const emit = defineEmits<{ close: [] }>()
const content = ref<HTMLElement | null>(null)
let initial = ''
let touched = false
let opener: HTMLElement | null = null
function values() {
  return JSON.stringify(
    [...(content.value?.querySelectorAll('input, textarea, select') ?? [])].map((element) => {
      if (element instanceof HTMLInputElement)
        return [element.name, element.type, element.value, element.checked]
      if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)
        return [element.name, element.value]
      return []
    }),
  )
}
function captureInitial() {
  if (!touched) initial = values()
}
function edited() {
  touched = true
}
const canClose = useUnsavedChanges(
  () => props.open && (props.dirty ?? (touched && values() !== initial)),
  () => `「${props.title}」的修改尚未保存。`,
  { guardRoute: () => props.open && props.guardRoute, busy: () => props.open && !!props.busy },
)
async function close() {
  if ((await canClose()) && props.open && !props.busy) emit('close')
}
function closeFromControl(event: MouseEvent) {
  if (!(event.target instanceof Element) || !event.target.closest('[data-overlay-close]')) return
  event.preventDefault()
  event.stopImmediatePropagation()
  void close()
}
watch(
  () => props.open,
  async (open, wasOpen) => {
    touched = false
    initial = ''
    if (open) {
      opener =
        globalThis.document.activeElement instanceof HTMLElement
          ? globalThis.document.activeElement
          : null
      await nextTick()
      captureInitial()
    } else if (wasOpen) {
      await nextTick()
      if (props.open) return
      if (opener?.isConnected && !opener.matches(':disabled')) opener.focus({ preventScroll: true })
      else
        globalThis.document
          .querySelector<HTMLElement>(
            '.workspace-content :is(button:not(:disabled),input:not(:disabled),a[href])',
          )
          ?.focus({ preventScroll: true })
    }
  },
  { immediate: true, flush: 'post' },
)
watch(content, captureInitial, { flush: 'post' })
onUpdated(captureInitial)
defineExpose({ close, closeForRoute: canClose })
</script>

<template>
  <component
    :is="presentation === 'dialog' ? ElDialog : ElDrawer"
    v-if="open"
    :model-value="open"
    :title="title"
    size="min(640px, 100vw)"
    width="min(640px, calc(100vw - 32px))"
    class="workspace-drawer experience-page"
    :class="{ 'centered-workspace-dialog': centered }"
    v-bind="presentation === 'dialog' ? { alignCenter: centered } : {}"
    :append-to-body="false"
    :destroy-on-close="true"
    :close-on-click-modal="!busy"
    :close-on-press-escape="!busy"
    :show-close="!busy && !centered"
    :before-close="close"
  >
    <template #header>
      <div class="workspace-drawer-heading">
        <div>
          <h2>{{ title }}</h2>
          <p v-if="description">{{ description }}</p>
        </div>
        <button
          v-if="centered"
          type="button"
          class="dialog-close-text"
          :disabled="busy"
          aria-label="关闭编辑窗口"
          @click="close"
        >
          关闭
        </button>
      </div>
    </template>
    <div
      ref="content"
      @input.capture="edited"
      @change.capture="edited"
      @click.capture="closeFromControl"
    >
      <slot :close="close" />
    </div>
    <template v-if="$slots['footer']" #footer>
      <div @click.capture="closeFromControl"><slot name="footer" :close="close" /></div>
    </template>
  </component>
</template>

<style>
.workspace-drawer {
  --el-drawer-padding-primary: 24px;
}
.workspace-drawer .el-drawer__header {
  margin-bottom: 0;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--border-color);
}
.workspace-drawer button.el-drawer__close-btn {
  padding: 0;
  width: 32px;
  height: 32px;
  min-height: 32px;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
}
.workspace-drawer .el-drawer__body {
  min-height: 0;
  overflow: auto;
  padding: 24px;
}
.workspace-drawer .el-drawer__footer {
  padding: 16px 24px;
  border-top: 1px solid var(--border-color);
}
.workspace-drawer-heading h2 {
  font-size: 20px;
  line-height: 28px;
  color: var(--text-primary);
  margin: 0;
}
.workspace-drawer-heading p {
  color: var(--text-secondary);
  font-size: 13px;
  margin: 6px 0 0;
}
.workspace-drawer .drawer-actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
@media (max-width: 600px) {
  .workspace-drawer {
    --el-drawer-padding-primary: 20px;
  }
  .workspace-drawer .el-drawer__body {
    padding: 20px;
  }
}

.workspace-drawer.el-dialog {
  display: flex;
  flex-direction: column;
  max-height: calc(100dvh - 48px);
  overflow: hidden;
}
.workspace-drawer:is(.el-dialog, .el-drawer)
  :is(.el-dialog__header, .el-dialog__footer, .el-drawer__header, .el-drawer__footer) {
  flex: none;
}
.workspace-drawer:is(.el-dialog, .el-drawer) :is(.el-dialog__body, .el-drawer__body) {
  min-height: 0;
  flex: 1 1 auto;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding-block: 16px;
  overflow-wrap: anywhere;
}
@media (max-height: 390px) {
  .workspace-drawer.el-dialog,
  .workspace-drawer.el-drawer {
    display: block;
    max-height: calc(100dvh - 12px);
    overflow: auto;
    overscroll-behavior: contain;
  }
  .workspace-drawer:is(.el-dialog, .el-drawer) :is(.el-dialog__body, .el-drawer__body) {
    overflow: visible;
  }
}
</style>
