<script setup lang="ts">
import { nextTick, ref } from 'vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'

const kinds = defineModel<string[]>({ required: true })
defineProps<{ locked: boolean }>()
const colors = new Map([
  ['好好照顾自己', '#528663'],
  ['给你一点好运', '#bd8b2e'],
  ['去看点新的', '#d57839'],
  ['学点新东西', '#507bc1'],
  ['试一次没试过的', '#8866b8'],
])
const replacing = ref(false)
const editor = ref<HTMLElement | null>(null)
function focus(index: number) {
  void nextTick(() => {
    const field = editor.value?.querySelectorAll('input')[index]
    if (field) field.focus()
    else editor.value?.querySelector<HTMLButtonElement>('.kind-add')?.focus()
  })
}
function apply() {
  kinds.value = [...colors.keys()]
  replacing.value = false
  focus(0)
}
function add() {
  if (kinds.value.length >= 50) return
  kinds.value = [...kinds.value, '']
  focus(kinds.value.length - 1)
}
function change(index: number, event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return
  const value = event.target.value
  kinds.value = kinds.value.map((name, i) => (i === index ? value : name))
}
function remove(index: number) {
  kinds.value = kinds.value.filter((_, i) => i !== index)
  focus(Math.min(index, kinds.value.length - 1))
}
function move(index: number, to: number) {
  const copy = [...kinds.value]
  const name = copy[index]
  if (name === undefined || to < 0 || to >= copy.length) return
  copy.splice(index, 1)
  copy.splice(to, 0, name)
  kinds.value = copy
  focus(to)
}
</script>
<template>
  <fieldset ref="editor" class="kind-editor" :disabled="locked || replacing">
    <legend>投递任务类别（{{ kinds.length }} / 50）</legend>
    <div v-if="!locked" class="box-actions">
      <button
        type="button"
        @click="kinds.some((name) => name.trim()) ? (replacing = true) : apply()"
      >
        套用新年模板
      </button>
      <span class="box-note">可编辑 1–50 个类别，每项 1–40 字。</span>
    </div>
    <div v-for="(name, i) in kinds" :key="i" class="kind-row">
      <input
        :value="name"
        :aria-label="`任务类别 ${i + 1}`"
        placeholder="填写类别名称"
        required
        @input="change(i, $event)"
      />
      <template v-if="!locked">
        <button
          type="button"
          :aria-label="`上移第 ${i + 1} 个类别`"
          :disabled="i === 0"
          @click="move(i, i - 1)"
        >
          ↑
        </button>
        <button
          type="button"
          :aria-label="`下移第 ${i + 1} 个类别`"
          :disabled="i === kinds.length - 1"
          @click="move(i, i + 1)"
        >
          ↓
        </button>
        <button type="button" :aria-label="`删除第 ${i + 1} 个类别`" @click="remove(i)">
          删除
        </button>
      </template>
    </div>
    <button
      v-if="!locked"
      type="button"
      class="kind-add"
      :disabled="kinds.length >= 50"
      @click="add"
    >
      添加类别
    </button>
    <span class="box-note">投递时单选，按完整名称配色。自定义名称显示为灰青色。</span>
    <div class="box-actions" aria-label="类别颜色预览">
      <span
        v-for="(name, i) in kinds"
        :key="i"
        class="kind-chip"
        :style="{ '--kind': colors.get(name.trim()) ?? '#678080' }"
        >{{ name.trim() || '待填写' }}</span
      >
    </div>
  </fieldset>
  <p class="box-hint">所有活动统一执行，每人向同一盒投递的有效和待审任务合计最多 2 条。</p>
  <WorkspaceDrawer
    :open="replacing"
    presentation="dialog"
    centered
    title="替换现有任务类别？"
    @close="replacing = false"
  >
    <p>
      下方五个建议类别将替换已有条目。套用后可继续编辑。活动时段、类别、默认标签和开关保持不变。
    </p>
    <div class="box-actions">
      <span
        v-for="[name, color] in colors"
        :key="name"
        class="kind-chip"
        :style="{ '--kind': color }"
        >{{ name }}</span
      >
    </div>
    <template #footer
      ><div class="drawer-actions">
        <button type="button" @click="replacing = false">保留原类别</button>
        <button type="button" class="business-primary" @click="apply">确认替换</button>
      </div></template
    >
  </WorkspaceDrawer>
</template>
<style scoped>
.kind-row {
  display: flex;
  gap: 6px;
  align-items: center;
  min-width: 0;
}
.kind-row input {
  flex: 1;
  min-width: 0;
  width: 0;
}
.kind-row button {
  padding-inline: 9px;
  white-space: nowrap;
}
.kind-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  max-width: 100%;
  border: 1px solid color-mix(in srgb, var(--kind) 45%, var(--surface));
  background: color-mix(in srgb, var(--kind) 10%, var(--surface));
  color: var(--text-primary);
  border-radius: 18px;
  padding: 7px 11px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.kind-chip::before {
  content: '';
  width: 10px;
  height: 10px;
  flex: none;
  border-radius: 50%;
  background: var(--kind);
}
</style>
