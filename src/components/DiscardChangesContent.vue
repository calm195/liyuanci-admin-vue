<script setup lang="ts">
defineProps<{ message: string }>()
</script>

<template>
  <div class="discard-copy">
    <span class="discard-symbol" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7">
        <path
          d="M12 7.5v5M12 16.5h.01M4.4 18.8l6.1-12.2a1.7 1.7 0 0 1 3 0l6.1 12.2a1 1 0 0 1-.9 1.5H5.3a1 1 0 0 1-.9-1.5Z"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </svg>
    </span>
    <p>{{ message }}</p>
  </div>
</template>

<style>
.discard-changes-dialog.el-message-box {
  --el-messagebox-width: min(440px, calc(100vw - 32px));
  --el-messagebox-border-radius: 18px;
  --el-messagebox-padding-primary: 24px;
  max-width: calc(100vw - 32px);
  border: 1px solid var(--border-color);
}
.discard-changes-dialog .el-message-box__title {
  font-weight: 650;
}
.discard-changes-dialog .el-message-box__content {
  padding-top: 12px;
  padding-bottom: 24px;
}
.discard-copy {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
.discard-copy p {
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 7px 0 0;
}
.discard-symbol {
  display: grid;
  flex: 0 0 42px;
  height: 42px;
  border-radius: 12px;
  place-items: center;
  background: var(--warning-surface);
  color: var(--warning-text);
}
.discard-symbol svg {
  width: 24px;
}
.discard-changes-dialog .discard-confirm {
  --el-button-bg-color: var(--danger-color);
  --el-button-border-color: var(--danger-color);
  --el-button-hover-bg-color: color-mix(in srgb, var(--danger-color) 86%, var(--surface));
  --el-button-hover-border-color: var(--danger-color);
  --el-button-text-color: var(--surface);
}
</style>
