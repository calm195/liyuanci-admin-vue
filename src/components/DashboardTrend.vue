<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted, watch } from 'vue'
import type { Overview } from '@/services/dashboard'
const props = defineProps<{ data: Overview; kind: 'users' | 'content' }>()
const user = props.kind === 'users'
const heading = user ? '用户增长趋势' : '内容新增趋势'
const labels = user
  ? ['总注册数', '总认证数', '当日注册', '当日认证']
  : ['心愿数目', '悄悄话数目', '攻略数目', '资料数目']
const icons = user ? ['user', 'shield', 'clock', 'heart'] : ['star', 'chat', 'book', 'fish']
const names = user ? ['新增注册', '首次认证'] : ['心愿', '悄悄话', '攻略', '资料']
const units = user ? ['人', '人'] : ['条', '条', '篇', '份']
const colors = ['var(--accent-color)', '#0baa96', '#eb8c28', '#4284ea']
const icon = (name: string) => new URL(`../assets/icons/${name}.svg`, import.meta.url).href
const pretty = (n: number) => n.toLocaleString('zh-CN')
const plot = ref<HTMLElement>()
const width = ref(460)
const selected = ref<string>()
const points = computed(() => props.data.series)
const monthly = computed(() => props.data.range === 'year')
const end = computed(() => points.value.length - 1)
const idx = computed(() => points.value.findIndex((p) => p.date === selected.value))
const point = computed(() => points.value[idx.value])
const max = computed(() => {
  const peak = Math.max(1, ...points.value.flatMap((p) => p[props.kind]))
  const scale = Math.max(1, 10 ** Math.floor(Math.log10(peak / 4)))
  return Math.ceil(peak / 4 / scale) * scale * 4
})
const left = computed(() => Math.max(30, pretty(max.value).length * 7 + 9))
const x = (i: number) => left.value + ((width.value - left.value - 16) * i) / end.value
const y = (value: number) => 199 - (value * 187) / max.value
const ticks = computed(() => {
  const count = Math.max(2, Math.min(6, Math.floor(width.value / 78)))
  return Array.from({ length: count }, (_, i) => Math.round((i * end.value) / (count - 1)))
})
const curves = computed(() =>
  names.map((_, line) => {
    let d = ''
    let last = 0
    points.value.forEach((row, i) => {
      const h = y(row[props.kind][line] ?? 0)
      const step = (x(i) - x(i - 1)) * 0.36
      d += i ? ` C${x(i - 1) + step},${last} ${x(i) - step},${h} ${x(i)},${h}` : `M${x(i)},${h}`
      last = h
    })
    return d
  }),
)
const hintLeft = computed(() =>
  Math.max(
    0,
    Math.min(
      width.value - 180,
      x(idx.value) + 194 <= width.value ? x(idx.value) + 12 : x(idx.value) - 192,
    ),
  ),
)
const fullLabel = computed(() => point.value?.date.slice(0, monthly.value ? 7 : 10) ?? '')
function select(i: number) {
  selected.value = points.value[Math.min(end.value, Math.max(0, i))]?.date
}
function hide() {
  selected.value = undefined
}
function key(event: KeyboardEvent) {
  const at = idx.value < 0 ? end.value : idx.value
  switch (event.key) {
    case 'ArrowRight':
    case 'ArrowUp':
      select(at + 1)
      break
    case 'ArrowLeft':
    case 'ArrowDown':
      select(at - 1)
      break
    case 'Home':
      select(0)
      break
    case 'End':
      select(end.value)
      break
    case 'Escape':
      hide()
      break
    default:
      return
  }
  event.preventDefault()
}
function locate(event: PointerEvent, tap = false) {
  if (!plot.value || (!tap && event.pointerType === 'touch')) return
  const local = event.clientX - plot.value.getBoundingClientRect().left
  const i = Math.min(
    end.value,
    Math.max(0, Math.round(((local - left.value) / (x(end.value) - left.value)) * end.value)),
  )
  if (tap && idx.value === i && event.pointerType === 'touch') hide()
  else select(i)
}
function outside(event: PointerEvent) {
  if (event.target instanceof Node && !plot.value?.contains(event.target)) hide()
}
let observer: ResizeObserver | undefined
onMounted(() => {
  if (plot.value && typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => {
      width.value = plot.value?.clientWidth || 460
    })
    observer.observe(plot.value)
  }
  globalThis.document.addEventListener('pointerdown', outside)
})
onUnmounted(() => {
  observer?.disconnect()
  globalThis.document.removeEventListener('pointerdown', outside)
})
watch(() => props.data.range, hide)
</script>
<template>
  <section class="experience-panel chart">
    <dl>
      <div v-for="(v, i) in data[kind]" :key="i">
        <dt>
          <span :style="{ color: colors[i] }"
            ><i :style="{ maskImage: 'url(' + icon(icons[i] ?? 'star') + ')' }"></i></span
          >{{ labels[i] }}
        </dt>
        <dd>{{ pretty(v) }}</dd>
      </div>
    </dl>
    <header>
      <h2>{{ heading }}</h2>
      <div class="legend">
        <span v-for="(n, i) in names" :key="n"
          ><i :style="{ background: colors[i] }"></i>{{ n }}</span
        >
      </div>
    </header>
    <div
      ref="plot"
      class="plot"
      role="slider"
      tabindex="0"
      :aria-label="heading"
      aria-description="左右键切换日期，Home 和 End 到达首尾，Esc 收起"
      :aria-valuemin="1"
      :aria-valuemax="points.length"
      :aria-valuenow="idx < 0 ? points.length : idx + 1"
      :aria-valuetext="
        point
          ? fullLabel + ' ' + names.map((n, i) => n + point?.[kind][i] + units[i]).join(' ')
          : '按方向键读数'
      "
      @pointermove="locate($event)"
      @pointerdown="locate($event, true)"
      @pointerleave="$event.pointerType !== 'touch' && hide()"
      @keydown="key"
      @focus="idx < 0 && plot?.matches(':focus-visible') && select(end)"
      @blur="hide"
    >
      <svg :viewBox="'0 0 ' + width + ' 228'" width="100%" height="228" aria-hidden="true">
        <g v-for="j in [0, 1, 2, 3, 4]" :key="j">
          <text :x="left - 8" :y="y((max * j) / 4) + 4" text-anchor="end">
            {{ pretty((max * j) / 4) }}
          </text>
          <line
            :x1="left"
            :x2="width - 16"
            :y1="y((max * j) / 4)"
            :y2="y((max * j) / 4)"
            stroke="var(--border-color)"
            stroke-dasharray="4 4"
          />
        </g>
        <text
          v-for="j in ticks"
          :key="j"
          :x="j === end ? width : x(j)"
          y="222"
          :text-anchor="j === end ? 'end' : 'middle'"
        >
          {{
            monthly
              ? points[j]?.date.slice(5, 7) + '月'
              : points[j]?.date.slice(5).replace('-', '/')
          }}
        </text>
        <g v-for="(d, i) in curves" :key="i">
          <linearGradient :id="kind + i" x1="0" y1="0" x2="0" y2="1">
            <stop :stop-color="colors[i]" :stop-opacity="user ? 0.15 : 0.07" />
            <stop offset="1" :stop-color="colors[i]" stop-opacity="0" />
          </linearGradient>
          <path :d="d + ' L' + x(end) + ',199 H' + left + ' Z'" :fill="'url(#' + kind + i + ')'" />
          <path :d="d" :stroke="colors[i]" stroke-width="2.4" fill="none" />
          <circle
            :cx="x(end)"
            :cy="y(points[end]?.[kind][i] ?? 0)"
            r="4"
            :fill="colors[i]"
            stroke="var(--surface)"
            stroke-width="1.5"
          />
        </g>
        <g v-if="point">
          <line
            :x1="x(idx)"
            :x2="x(idx)"
            y1="12"
            y2="199"
            stroke="var(--text-secondary)"
            stroke-dasharray="3 3"
          />
          <circle
            v-for="(v, i) in point[kind]"
            :key="i"
            :cx="x(idx)"
            :cy="y(v)"
            r="4"
            fill="var(--surface)"
            :stroke="colors[i]"
            stroke-width="2"
          />
        </g>
      </svg>
      <div v-if="point" class="readout" :style="{ left: hintLeft + 'px' }" role="tooltip">
        <b>{{ fullLabel }}</b>
        <small v-if="idx === end">截至 {{ data.generated }}</small>
        <span v-for="(v, i) in point[kind]" :key="i"
          ><i :style="{ background: colors[i] }"></i>{{ names[i]
          }}<strong>{{ pretty(v) }} {{ units[i] }}</strong></span
        >
      </div>
    </div>
  </section>
</template>
<style scoped>
.chart {
  padding: clamp(16px, 1.7vw, 24px);
  font-variant-numeric: tabular-nums;
}
dl {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding-bottom: 21px;
  margin: 0;
  border-bottom: 1px solid var(--border-color);
}
dl div + div {
  border-left: 1px solid var(--border-color);
  padding-left: clamp(8px, 1vw, 20px);
}
dt,
header,
.legend,
.legend span,
.readout span {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 12px;
}
dt span {
  padding: 5px;
  background: color-mix(in srgb, currentColor 10%, transparent);
  border-radius: 8px;
}
dt i {
  display: block;
  background: currentColor;
  mask-size: contain;
  mask-repeat: no-repeat;
  width: 16px;
  height: 16px;
}
dd {
  font-size: clamp(21px, 1.9vw, 31px);
  font-weight: 650;
  letter-spacing: -0.025em;
  margin: 8px 0 0;
  overflow-wrap: anywhere;
  line-height: 1.2;
}
header {
  justify-content: space-between;
  flex-wrap: wrap;
  margin: 22px 0 15px;
  gap: 10px;
}
.legend {
  gap: 6px 12px;
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 17px;
  color: var(--text-primary);
}
span > i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.plot {
  position: relative;
  touch-action: pan-y;
  cursor: crosshair;
}
svg {
  display: block;
}
text {
  font-size: 11.5px;
  fill: var(--text-secondary);
}
.readout {
  background: var(--surface);
  border: 1px solid var(--border-color);
  border-radius: 12px;
  box-shadow: 0 8px 28px #10162e20;
  position: absolute;
  top: 5px;
  width: min(180px, 100%);
  padding: 12px;
  pointer-events: none;
  font-size: 13px;
  z-index: 1;
}
.readout span {
  margin-top: 7px;
  flex-wrap: wrap;
}
small {
  display: block;
  font-size: 11px;
  color: var(--text-secondary);
}
.readout strong {
  margin-left: auto;
  color: var(--text-primary);
}
@media (max-width: 560px) {
  dl {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    row-gap: 16px;
  }
  dl div:nth-child(3) {
    border: 0;
    padding: 0;
  }
  dd {
    font-size: 24px;
  }
}
</style>
