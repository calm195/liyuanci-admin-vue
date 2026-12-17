<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
defineProps<{ message: string }>()
const content = ref<HTMLElement | null>(null)
onMounted(async () => {
  await nextTick()
  // 等待 Element Plus 完成初始焦点转移，再定位安全动作。
  globalThis.requestAnimationFrame(() => {
    const box = content.value?.closest('.discard-changes-dialog')
    box?.querySelector<HTMLElement>('.discard-continue')?.focus({ preventScroll: true })
  })
})
</script>

<template>
  <div ref="content" class="discard-copy">
    <strong>{{ message }}</strong>
    <p>放弃后，这次修改将无法恢复。已保存的内容不受影响。</p>
  </div>
</template>

<style>
.el-message-box.discard-changes-dialog {
  --el-messagebox-width: min(442px, calc(100vw - 28px));
  --el-messagebox-border-radius: 14px;
  --el-messagebox-padding-primary: 0px;
  display: inline-flex;
  flex-direction: column;
  vertical-align: middle;
  width: var(--el-messagebox-width);
  max-width: var(--el-messagebox-width);
  max-height: calc(100dvh - 28px);
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--border-color);
  background: var(--surface);
  box-shadow: 0 22px 65px rgb(8 35 30 / 20%);
}
.el-message-box.discard-changes-dialog .el-message-box__header {
  flex: none;
  padding: 22px 60px 12px 24px;
}
.discard-changes-dialog .el-message-box__title {
  display: flex;
  align-items: center;
  gap: 11px;
  font-size: 18px;
  font-weight: 650;
  line-height: 1.45;
  color: var(--text-primary);
}
.discard-changes-dialog .el-message-box__title::before {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 9px;
  color: var(--warning-text);
  background: var(--warning-surface);
  content: '✎';
  font-size: 23px;
}
.discard-changes-dialog button.el-message-box__headerbtn {
  position: absolute;
  top: 23px;
  right: 19px;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--text-secondary);
  border-radius: 7px;
}
.discard-changes-dialog .el-message-box__headerbtn .el-message-box__close {
  color: inherit;
  font-size: 20px;
}
.discard-changes-dialog button.el-message-box__headerbtn:hover {
  background: var(--surface-muted);
  color: var(--accent-color);
}
.el-message-box.discard-changes-dialog .el-message-box__content {
  padding: 0 24px 22px;
  color: var(--text-secondary);
  overflow: auto;
  overscroll-behavior: contain;
}
.discard-copy {
  overflow-wrap: anywhere;
  line-height: 1.75;
}
.discard-copy strong {
  color: var(--text-primary);
}
.discard-copy p {
  margin: 5px 0 0;
}
.el-message-box.discard-changes-dialog .el-message-box__btns {
  background: var(--surface-muted);
  flex: none;
  padding: 16px 24px;
  border-top: 1px solid var(--border-color);
  flex-wrap: wrap;
  gap: 10px;
}
.discard-changes-dialog .el-message-box__btns .el-button {
  height: 40px;
  margin: 0;
  padding-inline: 18px;
  border-radius: 6px;
}
.discard-changes-dialog .discard-continue {
  --el-button-bg-color: var(--accent-color);
  --el-button-text-color: var(--on-accent);
  --el-button-border-color: var(--accent-color);
  --el-button-hover-text-color: var(--on-accent);
  --el-button-hover-border-color: var(--accent-color);
  --el-button-hover-bg-color: color-mix(in srgb, var(--accent-color) 92%, var(--surface));
}
.discard-changes-dialog .discard-confirm {
  --el-button-bg-color: var(--surface);
  --el-button-text-color: var(--danger-color);
  --el-button-border-color: color-mix(in srgb, var(--danger-color) 38%, var(--surface));
  --el-button-hover-text-color: var(--danger-color);
  --el-button-hover-border-color: var(--danger-color);
  --el-button-hover-bg-color: color-mix(in srgb, var(--danger-color) 8%, var(--surface));
}
@media (max-height: 410px), (max-width: 390px) {
  .el-message-box.discard-changes-dialog .el-message-box__header {
    padding: 12px 50px 8px 16px;
  }
  .discard-changes-dialog button.el-message-box__headerbtn {
    top: 13px;
    right: 12px;
  }
  .el-message-box.discard-changes-dialog .el-message-box__content {
    padding: 3px 16px 12px;
  }
  .el-message-box.discard-changes-dialog .el-message-box__btns {
    padding: 10px 14px;
  }
}
</style>
