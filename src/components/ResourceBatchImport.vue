<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import FloatingNotice from './FloatingNotice.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { ApiError } from '@/services/admin'
import {
  createResourceImportClient,
  importFileError,
  resourceImportMessage,
  type ImportChoice,
  type ImportCommand,
  type ImportMode,
  type ImportPreview,
  type ImportPreviewRow,
  type ImportReceipt,
} from '@/services/resource-import'
import { useAdminStore } from '@/stores/admin'
import type { NoticeTone } from '@/stores/notices'
import { courseTypes, materialKinds, type CourseType } from '@/types/learning'
import { resourceRoles } from '@/types/resources'

defineProps<{ disabled?: boolean }>()
const emit = defineEmits<{ imported: [] }>()
const opened = ref(false)
const file = shallowRef<File | null>(null)
const preview = shallowRef<ImportPreview | null>(null)
const previewCurrent = ref(false)
const choices = shallowRef<ImportChoice[]>([])
const pending = shallowRef<ImportCommand | null>(null)
const result = shallowRef<ImportReceipt | null>(null)
const mode = ref<ImportMode>('draft')
const action = ref<'template' | 'preview' | 'commit' | null>(null)
const message = ref('')
const tone = ref<NoticeTone>('info')
const revision = ref(0)
const workspace = useAdminWorkspace(reset, resourceRoles)
const client = createResourceImportClient(useAdminStore().session?.token ?? '', workspace.allowed)
const {
  feedback,
  run: runRead,
  reset: resetReadFeedback,
} = useOperationFeedback(() => tone.value === 'error' || tone.value === 'warning')
const ready = computed(() => previewCurrent.value && !!preview.value?.preview_token)
const label = {
  title: '标题',
  category: '资料分类',
  description: '简介',
  download_url: '下载链接',
  extraction_code: '提取码',
  course: '课程',
  course_type: '课程类型',
  teacher: '教师',
  kind: '资料用途',
} as const

function notify(text: string, nextTone: NoticeTone) {
  message.value = text
  tone.value = nextTone
  revision.value++
}
function reset() {
  opened.value = false
  file.value = null
  preview.value = null
  previewCurrent.value = false
  choices.value = []
  pending.value = null
  result.value = null
  mode.value = 'draft'
  action.value = null
  notify('', 'info')
}
function close() {
  workspace.cancel()
  resetReadFeedback()
  reset()
}
function chooseFile(event: Event) {
  if (!(event.target instanceof HTMLInputElement) || action.value || pending.value) return
  const selected = event.target.files?.[0]
  if (!selected) return
  // 预检失败后可直接重新选择同名工作簿。
  event.target.value = ''
  resetReadFeedback()
  preview.value = null
  previewCurrent.value = false
  choices.value = []
  result.value = null
  mode.value = 'draft'
  const error = importFileError(selected)
  file.value = error ? null : selected
  notify(error, error ? 'error' : 'info')
}
function displayLabel(value: string, items: Readonly<Record<string, string>>) {
  return Object.hasOwn(items, value) ? items[value] : value
}
function rowChoice(rowNumber: number) {
  return choices.value.find((item) => item.row_number === rowNumber)
}
function showChoice(options: readonly unknown[], selected?: string) {
  return options.length > 1 || (options.length === 1 && !!selected)
}
function saveChoice(choice: ImportChoice) {
  resetReadFeedback()
  previewCurrent.value = false
  notify('', 'info')
  choices.value = choices.value.filter((item) => item.row_number !== choice.row_number)
  if (choice.course_id || choice.offering_id || choice.course_type)
    choices.value = [...choices.value, choice].sort((a, b) => a.row_number - b.row_number)
}
type ChoiceField = 'course_id' | 'offering_id' | 'course_type'
function isCourseType(value: string): value is CourseType {
  return Object.hasOwn(courseTypes, value)
}
function choose(row: ImportPreviewRow, field: ChoiceField, event: Event) {
  if (!(event.target instanceof HTMLSelectElement) || action.value || pending.value) return
  const value = event.target.value
  const next = { ...rowChoice(row.row_number), row_number: row.row_number }
  if (field === 'course_id') {
    delete next.course_type
    delete next.offering_id
    delete next.course_id
    if (row.course_options.some((option) => option.id === value)) next.course_id = value
  } else if (field === 'offering_id') {
    delete next.offering_id
    if (row.offering_options.some((option) => option.id === value)) next.offering_id = value
  } else {
    delete next.course_type
    if (isCourseType(value)) next.course_type = value
  }
  saveChoice(next)
}
async function downloadTemplate() {
  if (action.value || pending.value) return
  action.value = 'template'
  notify('', 'info')
  await runRead(
    () =>
      workspace.run(
        (signal) => client.template(signal),
        (blob) => {
          const url = URL.createObjectURL(blob)
          const link = globalThis.document.createElement('a')
          link.href = url
          link.download = '资料批量导入模板.xlsx'
          link.click()
          globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000)
        },
        (error) => notify(resourceImportMessage(error), 'error'),
        () => {
          action.value = null
        },
      ),
    '模板已下载',
  )
}
async function checkFile() {
  const selected = file.value
  if (!selected || action.value || pending.value) return
  const selections = choices.value
  action.value = 'preview'
  previewCurrent.value = false
  notify('', 'info')
  await runRead(
    () =>
      workspace.run(
        (signal) => client.preview(selected, selections, signal),
        (checked) => {
          preview.value = checked
          previewCurrent.value = true
          if (!checked.preview_token) notify('请根据预检结果修正工作簿或补充选择。', 'warning')
        },
        (error) => notify(resourceImportMessage(error), 'error'),
        () => {
          action.value = null
        },
      ),
    '工作簿预检通过',
  )
}
async function commit() {
  const selected = file.value
  const checked = preview.value
  if (!selected || !checked || action.value) return
  if (!pending.value && !ready.value) return
  const command = pending.value ?? {
    file: selected,
    choices: choices.value,
    preview_token: checked.preview_token,
    mode: mode.value,
    key: globalThis.crypto.randomUUID(),
  }
  pending.value = command
  action.value = 'commit'
  resetReadFeedback()
  notify('正在导入资料，请稍候…', 'pending')
  await workspace.run(
    async (signal) => {
      const receipt = await client.commit(command, signal)
      if (receipt.count !== checked.rows.length) throw new Error('资料导入数量不符合预检结果')
      return receipt
    },
    (receipt) => {
      result.value = receipt
      pending.value = null
      file.value = null
      preview.value = null
      previewCurrent.value = false
      choices.value = []
      notify(
        receipt.mode === 'publish'
          ? `已上架 ${receipt.count} 条资料`
          : `已导入 ${receipt.count} 条资料草稿`,
        'success',
      )
      emit('imported')
    },
    (error) => {
      if (
        !(error instanceof ApiError) ||
        error.status >= 500 ||
        [408, 429].includes(error.status)
      ) {
        notify('导入结果尚未确认，请使用原工作簿核实本次导入。', 'uncertain')
        return
      }
      pending.value = null
      previewCurrent.value = false
      notify(resourceImportMessage(error), 'error')
    },
    () => {
      action.value = null
    },
  )
}
</script>

<template>
  <button type="button" :disabled="disabled" @click="opened = true">批量导入</button>
  <WorkspaceDrawer
    :open="opened"
    :busy="!!action || !!pending"
    :dirty="!!file"
    title="批量导入资料"
    presentation="dialog"
    @close="close"
  >
    <FloatingNotice
      v-if="feedback.message"
      :message="feedback.message"
      :tone="feedback.tone"
      :revision="feedback.revision"
    />
    <FloatingNotice v-if="message" :message="message" :tone="tone" :revision="revision" />
    <div class="resource-import-form">
      <button type="button" :disabled="!!action || !!pending" @click="downloadTemplate">
        下载 Excel 模板
      </button>
      <label>
        Excel 工作簿（.xlsx，最多 200 条、900 KiB）
        <input
          name="resource-import-file"
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          :disabled="!!action || !!pending"
          @change="chooseFile"
        />
      </label>
      <p v-if="file">已选工作簿：{{ file.name }}</p>
      <button type="button" :disabled="!file || !!action || !!pending" @click="checkFile">
        {{ preview ? '重新预检' : '预检工作簿' }}
      </button>
    </div>
    <p v-if="result" role="status">
      {{ result.mode === 'publish' ? '已上架' : '已保存为草稿' }} {{ result.count }} 条资料。
    </p>
    <section v-if="preview" aria-label="预检结果">
      <h3>预检结果</h3>
      <p>
        共 {{ preview.rows.length }} 条资料。
        {{ !previewCurrent ? '请重新预检后再提交。' : ready ? '已通过校验。' : '有待处理的行。' }}
      </p>
      <div class="business-table resource-import-results">
        <table>
          <thead>
            <tr>
              <th scope="col">行号</th>
              <th scope="col">资料</th>
              <th scope="col">校验与匹配</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in preview.rows" :key="row.row_number">
              <th scope="row">{{ row.row_number }}</th>
              <td>
                <strong>{{ row.title || '未填写标题' }}</strong>
                <div v-if="row.category">
                  {{ row.category }}<template v-if="row.new_category">（新增分类）</template>
                </div>
                <div v-if="row.matched_course || row.course">
                  {{ row.matched_course || row.course
                  }}<template v-if="row.new_course">（新增课程）</template>
                </div>
                <div v-if="row.course_type">{{ displayLabel(row.course_type, courseTypes) }}</div>
                <div v-if="row.matched_offering || row.teacher">
                  {{ row.matched_offering || row.teacher }}
                </div>
                <div v-if="row.kind">{{ displayLabel(row.kind, materialKinds) }}</div>
              </td>
              <td>
                <ul v-if="row.issues.length">
                  <li v-for="(issue, index) in row.issues" :key="index">
                    {{ displayLabel(issue.field, label) }}：{{ issue.message }}
                  </li>
                </ul>
                <label v-if="showChoice(row.course_options, rowChoice(row.row_number)?.course_id)">
                  匹配课程
                  <select
                    :aria-label="`第 ${row.row_number} 行匹配课程`"
                    :value="rowChoice(row.row_number)?.course_id ?? ''"
                    :disabled="!!action || !!pending"
                    @change="choose(row, 'course_id', $event)"
                  >
                    <option value="">选择已有课程</option>
                    <option
                      v-for="option in row.course_options"
                      :key="option.id"
                      :value="option.id"
                    >
                      {{ option.label }}
                    </option>
                  </select>
                </label>
                <label
                  v-if="showChoice(row.offering_options, rowChoice(row.row_number)?.offering_id)"
                >
                  匹配开课
                  <select
                    :aria-label="`第 ${row.row_number} 行匹配开课`"
                    :value="rowChoice(row.row_number)?.offering_id ?? ''"
                    :disabled="!!action || !!pending"
                    @change="choose(row, 'offering_id', $event)"
                  >
                    <option value="">选择已有开课</option>
                    <option
                      v-for="option in row.offering_options"
                      :key="option.id"
                      :value="option.id"
                    >
                      {{ option.label }}
                    </option>
                  </select>
                </label>
                <label v-if="row.needs_course_type">
                  新增课程类型
                  <select
                    :aria-label="`第 ${row.row_number} 行新增课程类型`"
                    :value="rowChoice(row.row_number)?.course_type ?? ''"
                    :disabled="!!action || !!pending"
                    @change="choose(row, 'course_type', $event)"
                  >
                    <option value="">选择课程类型</option>
                    <option v-for="(name, value) in courseTypes" :key="value" :value="value">
                      {{ name }}
                    </option>
                  </select>
                </label>
                <button
                  v-if="rowChoice(row.row_number)"
                  type="button"
                  :disabled="!!action || !!pending"
                  @click="saveChoice({ row_number: row.row_number })"
                >
                  清除此行选择
                </button>
                <span v-else-if="!row.issues.length && !row.needs_course_type">通过</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <fieldset v-if="ready" class="resource-import-modes" :disabled="!!action || !!pending">
      <legend>导入方式</legend>
      <label
        ><input v-model="mode" type="radio" name="import-mode" value="draft" /> 保存为草稿</label
      >
      <label
        ><input v-model="mode" type="radio" name="import-mode" value="publish" /> 导入并上架</label
      >
      <p v-if="mode === 'publish'">上架后，已认证学生可查看本批次资料。</p>
    </fieldset>
    <template #footer>
      <div class="drawer-actions">
        <button type="button" data-overlay-close :disabled="!!action || !!pending">关闭</button>
        <button
          v-if="pending"
          type="button"
          class="business-primary"
          :disabled="!!action"
          @click="commit"
        >
          核实本次导入
        </button>
        <button
          v-else-if="ready"
          type="button"
          class="business-primary"
          :disabled="!!action"
          @click="commit"
        >
          {{ mode === 'publish' ? '确认导入并上架' : '确认导入草稿' }}
        </button>
      </div>
    </template>
  </WorkspaceDrawer>
</template>

<style scoped>
.resource-import-form {
  display: grid;
  justify-items: start;
  gap: 8px;
}
.resource-import-form p,
.resource-import-modes p {
  margin: 0;
}
.resource-import-form label,
.resource-import-results label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.resource-import-form input,
.resource-import-results select {
  width: 100%;
  min-width: 0;
}
.resource-import-results {
  max-height: 42vh;
  overflow: auto;
  overflow-wrap: anywhere;
}
.business-table.resource-import-results table {
  min-width: 0;
  table-layout: fixed;
}
.resource-import-results th:first-child {
  width: 60px;
}
.resource-import-results td {
  vertical-align: top;
}
.resource-import-results td > ul {
  padding-inline-start: 20px;
  margin: 0;
}
.resource-import-modes {
  display: grid;
  gap: 6px;
  margin-top: 16px;
}
</style>
