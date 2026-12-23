<script setup lang="ts">
import NoticePortal from './NoticePortal.vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useNoticesStore } from '@/stores/notices'
import type { NoticeTone } from '@/stores/notices'
const props = withDefaults(
  defineProps<{ message: string; tone?: NoticeTone; revision?: number; retain?: boolean }>(),
  { tone: 'info', revision: 0, retain: true },
)
const emit = defineEmits<{ dismiss: [revision: number] }>()
const notices = useNoticesStore()
const id = notices.allocate()
const element = ref<HTMLElement | null>(null)
const effectiveTone = computed(() =>
  props.tone !== 'pending' && /尚未确认|未获确认|未确认|不明确/.test(props.message)
    ? 'uncertain'
    : props.tone,
)
const visible = computed(() => notices.items.some((item) => item.id === id))
const glyphs = { error: '×', success: '✓', info: 'i', warning: '!', uncertain: '?', pending: '' }
let timer: ReturnType<typeof globalThis.setTimeout> | undefined
let remaining = 0
let started = 0
let pointerInside = false
let focusInside = false
function stopTimer() {
  if (timer !== undefined) {
    globalThis.clearTimeout(timer)
    timer = undefined
    remaining = Math.max(0, remaining - (Date.now() - started))
  }
}
function close() {
  stopTimer()
  pointerInside = false
  focusInside = false
  notices.remove(id)
  emit('dismiss', props.revision)
}
function resume() {
  if (
    pointerInside ||
    focusInside ||
    !visible.value ||
    timer !== undefined ||
    effectiveTone.value === 'pending'
  )
    return
  started = Date.now()
  timer = globalThis.setTimeout(close, remaining)
}
function pointer(value: boolean, event: PointerEvent) {
  if (event.pointerType === 'touch') return
  pointerInside = value
  if (value) stopTimer()
  else resume()
}
function focus(target: EventTarget | null) {
  focusInside =
    target instanceof HTMLElement &&
    element.value?.contains(target) === true &&
    target.matches(':focus-visible')
  if (focusInside) stopTimer()
  else resume()
}
watch(
  () => [props.message, props.tone, props.revision],
  () => {
    stopTimer()
    notices.show(id, props.message, effectiveTone.value)
    remaining = {
      success: 3000,
      warning: 5000,
      error: 6000,
      uncertain: 8000,
      info: 4000,
      pending: 0,
    }[effectiveTone.value]
    resume()
  },
  { immediate: true },
)
watch(
  element,
  (value, _, cleanup) => {
    if (!value) {
      stopTimer()
      pointerInside = false
      focusInside = false
      return
    }
    const measure = () => notices.measure(id, value.getBoundingClientRect().height || 76)
    const blurWindow = () => {
      pointerInside = false
      focus(null)
    }
    const focusWindow = () => focus(globalThis.document.activeElement)
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(value)
    globalThis.addEventListener('blur', blurWindow)
    globalThis.addEventListener('focus', focusWindow)
    cleanup(() => {
      observer?.disconnect()
      globalThis.removeEventListener('blur', blurWindow)
      globalThis.removeEventListener('focus', focusWindow)
    })
  },
  { flush: 'post' },
)
onBeforeUnmount(() => {
  stopTimer()
  notices.remove(id)
})
</script>
<template>
  <div
    v-if="
      retain &&
      !visible &&
      message &&
      (tone === 'error' || tone === 'warning' || effectiveTone === 'uncertain')
    "
    class="notice-retained"
  >
    <slot>{{ message }}</slot>
  </div>
  <NoticePortal>
    <aside
      v-if="visible"
      ref="element"
      class="floating-notice"
      :class="`floating-notice--${effectiveTone}`"
      :style="{ top: `${notices.offsets.get(id) ?? 16}px` }"
      :role="tone === 'error' ? 'alert' : 'status'"
      :aria-live="tone === 'error' ? 'assertive' : 'polite'"
      aria-atomic="true"
      @pointerenter="pointer(true, $event)"
      @pointerleave="pointer(false, $event)"
      @pointercancel="pointer(false, $event)"
      @focusin="focus($event.target)"
      @focusout="focus($event.relatedTarget)"
    >
      <span class="floating-notice-icon" aria-hidden="true">{{ glyphs[effectiveTone] }}</span>
      <div class="floating-notice-content">
        <slot>{{ message }}</slot>
      </div>
      <button class="floating-notice-close" type="button" aria-label="关闭提示" @click="close">
        ×
      </button>
    </aside>
  </NoticePortal>
</template>
<style scoped>
.floating-notice {
  position: fixed;
  z-index: 2147483000;
  left: 50vw;
  transform: translateX(-50%);
  width: max-content;
  max-width: min(420px, calc(100vw - 80px));
  max-height: max(56px, calc((100dvh - 160px) / 3));
  overflow-y: auto;
  /* 文案区域透传点击。指针真正进入关闭键或提示内的操作时，才触发悬停暂停。 */
  pointer-events: none;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid var(--border-color);
  border-left: 4px solid var(--accent-color);
  border-radius: 10px;
  background: var(--surface);
  color: var(--text-primary);
  box-shadow: 0 4px 16px rgb(0 0 0 / 16%);
  font-size: 14px;
  line-height: 1.6;
  box-sizing: border-box;
}
.floating-notice--warning,
.floating-notice--uncertain {
  border-left-color: #b7791f;
}
.notice-retained {
  color: var(--text-secondary);
  overflow-wrap: anywhere;
}
.floating-notice--error {
  border-left-color: #e5484d;
}
.floating-notice--success {
  border-left-color: #22946e;
}
.floating-notice-content {
  flex: 1;
  min-width: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.floating-notice-content :deep(p) {
  margin: 0;
}
.floating-notice-content :deep(:is(button, a, input, select, textarea)) {
  pointer-events: auto;
}
.floating-notice-icon {
  flex: 0 0 20px;
  text-align: center;
  font-weight: 700;
}
.floating-notice--pending .floating-notice-icon::before {
  content: '';
  display: inline-block;
  width: 12px;
  aspect-ratio: 1;
  border: 2px solid var(--accent-color);
  border-right-color: transparent;
  border-radius: 50%;
  animation: notice-spin 0.8s linear infinite;
}
@keyframes notice-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .floating-notice--pending .floating-notice-icon::before {
    animation: none;
  }
}
button.floating-notice-close {
  pointer-events: auto;
  flex: 0 0 28px;
  min-width: 28px;
  min-height: 28px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 22px;
  line-height: 1;
}
button.floating-notice-close:hover {
  background: var(--surface-muted);
}
</style>
