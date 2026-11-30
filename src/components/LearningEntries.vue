<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, reactive } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { resourceRoles, type AdminResourceCategory } from '@/types/resources'
import { createResourcesClient, resourceErrorMessage } from '@/services/resources'
import {
  createEntriesClient,
  entryGroups,
  type Entry,
  type Guide,
} from '@/services/learning-entries'
import { learningMessage } from '@/services/learning'
import { useLearningCommand } from '@/composables/useLearningCommand'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { entryForm, entryInput, mergeEntryForm } from '@/utils/learning-entry-form'
import type { LearningConflictChoices } from '@/utils/learning-merge'
import FloatingNotice from './FloatingNotice.vue'
import LearningConflictFields from './LearningConflictFields.vue'
import WorkspaceHeading from './WorkspaceHeading.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
const props = defineProps<{ section: 'topics' | 'shortcuts' }>()
const entries = shallowRef<Entry[]>([]),
  categories = ref<AdminResourceCategory[]>([]),
  busy = ref(false),
  error = ref(''),
  notice = ref(''),
  keyword = ref('')
const selected = shallowRef<Entry | null>(null),
  latest = shallowRef<Entry | null>(null),
  mode = ref<'update' | 'publish' | 'withdraw'>('update'),
  validation = ref('')
const form = reactive(entryForm())
const choices = ref<LearningConflictChoices>({})
const merged = computed(() =>
  selected.value && latest.value && mode.value === 'update'
    ? mergeEntryForm(selected.value, form, latest.value, choices.value)
    : null,
)
const preview = computed(() =>
  mode.value === 'publish' ? selected.value?.draft_guide : selected.value?.guide,
)
const unresolved = computed(() => merged.value?.conflicts.some((item) => !choices.value[item.key]))
const visible = computed(() =>
  entries.value.filter(
    (e) =>
      (props.section === 'shortcuts' ? e.entry_type === 'quick' : e.entry_type !== 'quick') &&
      e.name.includes(keyword.value.trim()),
  ),
)
const title = computed(() => (props.section === 'topics' ? '学习专题' : '快捷分区'))
let reads = 0
let latestRead = 0
const workspace = useAdminWorkspace(() => {
  reads++
  entries.value = []
  categories.value = []
  selected.value = null
  resetLatest()
  validation.value = ''
  notice.value = ''
  error.value = ''
  command.clear()
  Object.assign(form, entryForm())
}, resourceRoles)
const token = useAdminStore().session?.token ?? '',
  client = createEntriesClient(token, workspace.allowed),
  resources = createResourcesClient(token, workspace.allowed)
const command = useLearningCommand<Entry>(workspace, async (result) => {
  selected.value = null
  resetLatest()
  notice.value =
    result.name +
    (mode.value === 'publish'
      ? '的资格说明已发布'
      : mode.value === 'withdraw'
        ? '的资格说明已撤下'
        : '已保存')
  await load()
})
const { writing, pending, conflict, error: commandError } = command
const feedback = useOperationFeedback(() => !!error.value)
async function load() {
  const id = ++reads
  busy.value = true
  error.value = ''
  await workspace.run(
    async (signal) => {
      const entryList = client.all(signal)
      const categoryList = async () => {
        const all: AdminResourceCategory[] = []
        let cursor: string | null = null
        const seen = new Set<string>()
        do {
          const page = await resources.categories(null, cursor, signal, 100)
          all.push(...page.items)
          cursor = page.next_cursor
          if (cursor && seen.has(cursor)) throw new Error('分类分页游标重复，请重新读取')
          if (cursor) seen.add(cursor)
        } while (cursor)
        return all
      }
      return await Promise.all([entryList, categoryList()])
    },
    ([a, b]) => {
      if (id === reads) {
        entries.value = a
        categories.value = b
      }
    },
    (cause) => {
      if (id === reads)
        error.value =
          cause instanceof Error && cause.name === 'ResourceApiError'
            ? resourceErrorMessage(cause)
            : learningMessage(cause)
    },
    () => {
      if (id === reads) busy.value = false
    },
  )
}
function names(ids: string[]) {
  return ids.map((id) => categories.value.find((c) => c.id === id)?.name ?? id).join('、')
}
function resetLatest() {
  latestRead++
  latest.value = null
  choices.value = {}
}
function edit(entry: Entry, action: 'update' | 'publish' | 'withdraw') {
  if (writing.value || pending.value) return
  selected.value = entry
  resetLatest()
  command.clear()
  mode.value = action
  validation.value = ''
  notice.value = ''
  Object.assign(form, entryForm(entry))
}
function close() {
  selected.value = null
  resetLatest()
  validation.value = ''
  command.clear()
}
function guideComplete(g: Guide | null) {
  return !!(
    g &&
    g.academic_year.trim() &&
    g.audience.trim() &&
    g.source.trim() &&
    g.body.trim() &&
    g.updated_date
  )
}
function save() {
  const row = selected.value
  if (!row) return
  validation.value = ''
  const action = mode.value,
    body: Record<string, unknown> = { expected_version: row.version }
  if (action === 'update') {
    try {
      Object.assign(body, entryInput(row, form))
    } catch (cause) {
      validation.value = cause instanceof Error ? cause.message : '请核对输入'
      return
    }
  } else if (action === 'publish' && !guideComplete(row.draft_guide)) {
    validation.value = '请先保存完整的资格说明草稿，再预览并发布'
    return
  } else if (action === 'withdraw' && !row.guide) {
    validation.value = '当前没有已发布的资格说明'
    return
  }
  const key = globalThis.crypto.randomUUID()
  void command.submit((signal) => client.write(row.id, action, body, key, signal))
}
async function readLatest() {
  const row = selected.value
  if (!row) return
  resetLatest()
  const revision = latestRead
  validation.value = ''
  await workspace.run(
    (signal) => client.detail(row.id, signal),
    (result) => {
      if (selected.value === row && latestRead === revision) latest.value = result
    },
    (e) => {
      if (selected.value === row && latestRead === revision) validation.value = learningMessage(e)
    },
    () => {},
  )
}
function useLatest() {
  if (!latest.value || unresolved.value) return
  if (merged.value) Object.assign(form, merged.value.form)
  selected.value = latest.value
  resetLatest()
  command.clear()
  validation.value =
    mode.value === 'update'
      ? '已应用合并结果，请核对表单后保存'
      : '已读取最新说明，请核对预览后确认操作'
}
onMounted(load)
</script>
<template>
  <main class="experience-page study-admin-page" :aria-label="title">
    <WorkspaceHeading
      :title="title"
      :description="
        section === 'topics'
          ? '设置专题的资料范围，维护可追溯的资格说明。'
          : '调整四个快捷分区包含的资料分类。'
      "
    />
    <FloatingNotice v-if="notice" :message="notice" tone="success" /><FloatingNotice
      v-if="feedback.feedback.message"
      :message="feedback.feedback.message"
      :tone="feedback.feedback.tone"
      :revision="feedback.feedback.revision"
    />
    <section class="experience-panel">
      <div class="experience-filters">
        <label>关键词<input v-model="keyword" placeholder="输入名称查询" /></label
        ><button @click="feedback.run(load)">刷新</button
        ><button @click="keyword = ''">清除筛选</button>
      </div>
      <div class="study-result">
        <h2>查询结果</h2>
        <small v-if="!busy && !error">共 {{ visible.length }} 条</small>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="busy" role="status">正在读取入口…</p>
      <p v-else-if="!visible.length" class="experience-empty">暂无符合条件的入口</p>
      <div v-else class="business-table" tabindex="0">
        <table>
          <thead>
            <tr>
              <th>{{ section === 'topics' ? '专题入口' : '快捷分区' }}</th>
              <th>分类范围</th>
              <th>排序 / 状态</th>
              <th v-if="section === 'topics'">资格说明</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in visible" :key="row.id">
              <td>
                <strong>{{ row.name }}</strong
                ><small v-if="section === 'topics'">{{ entryGroups[row.group] }}</small>
              </td>
              <td>{{ names(row.category_ids) || '未关联分类' }}</td>
              <td>
                {{ row.sort_order }} ·
                <span class="study-status" :class="{ on: row.enabled }">{{
                  row.enabled ? '启用' : '停用'
                }}</span>
              </td>
              <td v-if="section === 'topics'">
                <span
                  v-if="row.entry_type === 'guide'"
                  class="study-status"
                  :class="row.guide ? 'on' : 'wait'"
                  >{{ row.guide ? '已发布' : '待补充' }}</span
                ><template v-else>—</template>
              </td>
              <td class="study-actions">
                <button @click="edit(row, 'update')">编辑</button>
                <template v-if="row.entry_type === 'guide'"
                  ><button @click="edit(row, 'publish')">预览并发布</button
                  ><button v-if="row.guide" @click="edit(row, 'withdraw')">
                    撤下说明
                  </button></template
                >
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <WorkspaceDrawer
      centered
      presentation="dialog"
      :open="!!selected"
      :title="
        mode === 'publish'
          ? '预览资格说明'
          : mode === 'withdraw'
            ? '撤下资格说明'
            : '编辑' + (selected?.name ?? '入口')
      "
      :busy="writing || !!pending"
      @close="close"
    >
      <form v-if="selected" id="learning-entry-form" class="entry-form" @submit.prevent="save">
        <fieldset v-if="mode === 'update'" :disabled="writing || !!pending || conflict">
          <label>入口名称<input v-model="form.name" required /></label
          ><label
            >排序<input v-model.number="form.sort_order" required type="number" min="0" max="9999"
          /></label>
          <label
            >状态<select v-model="form.enabled">
              <option :value="true">启用</option>
              <option :value="false">停用</option>
            </select></label
          >
          <fieldset>
            <legend>关联分类（取并集）</legend>
            <div class="entry-checkboxes">
              <label
                v-for="c in categories.filter((c) => c.enabled || form.category_ids.includes(c.id))"
                :key="c.id"
                ><input v-model="form.category_ids" type="checkbox" :value="c.id" />{{
                  c.name
                }}</label
              >
            </div>
            <p v-if="!form.category_ids.length">未关联分类时，资料列表为空。</p>
          </fieldset>
          <template v-if="selected.entry_type === 'guide'"
            ><h3>资格说明草稿</h3>
            <p>保存草稿后，可返回列表预览并发布。学生继续查看上次公开的内容。</p>
            <label>适用学年<input v-model="form.draft.academic_year" /></label
            ><label>适用范围<input v-model="form.draft.audience" /></label
            ><label>依据来源（单位与文件）<input v-model="form.draft.source" /></label>
            <label>正式通知地址（选填）<input v-model="form.draft.source_url" type="url" /></label
            ><label>依据更新日期<input v-model="form.draft.updated_date" type="date" /></label
            ><label>资格说明<textarea v-model="form.draft.body" rows="5" /></label>
          </template>
        </fieldset>
        <template v-else>
          <h3>{{ selected.name }}</h3>
          <p v-if="mode === 'withdraw' && preview">
            撤下说明后，学生将看到“资格说明待补充”。关联的已上架资料仍可查阅。
          </p>
          <template v-if="preview">
            <p>{{ preview.audience }} · {{ preview.academic_year }}</p>
            <p class="entry-body">{{ preview.body }}</p>
            <p>{{ preview.source }} · {{ preview.updated_date }}</p>
            <p v-if="preview.source_url">{{ preview.source_url }}</p>
          </template>
          <p v-else>
            {{ mode === 'publish' ? '资格说明草稿待补充。' : '当前没有已发布的资格说明。' }}
          </p>
        </template>
        <p v-if="validation || commandError" role="alert">{{ validation || commandError }}</p>
        <template v-if="conflict"
          ><button type="button" @click="readLatest">读取最新版本核对</button>
          <div v-if="latest">
            <p>服务器版本 {{ latest.version }} · {{ latest.name }}</p>
            <LearningConflictFields v-if="merged" v-model="choices" :conflicts="merged.conflicts" />
            <button type="button" :disabled="unresolved" @click="useLatest">
              {{ merged ? '应用合并结果' : '查看最新说明' }}
            </button>
          </div></template
        >
      </form>
      <template #footer="{ close: closeDialog }"
        ><div class="drawer-actions">
          <button type="button" :disabled="writing || !!pending" @click="closeDialog">取消</button>
          <button v-if="pending && !writing" type="button" @click="command.retry">原样重试</button
          ><button
            v-else
            form="learning-entry-form"
            class="business-primary"
            type="submit"
            :disabled="writing || conflict || (mode === 'withdraw' && !preview)"
          >
            {{
              mode === 'publish'
                ? '确认发布'
                : mode === 'withdraw'
                  ? '确认撤下'
                  : selected?.entry_type === 'guide'
                    ? '保存草稿'
                    : '保存'
            }}
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
.entry-form,
.entry-form fieldset,
.entry-form label {
  display: grid;
  gap: 10px;
}
.entry-form > fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
}
.entry-checkboxes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
}
.entry-checkboxes label {
  display: flex;
  align-items: center;
}
.entry-checkboxes input {
  min-height: 0;
}
.entry-body {
  white-space: pre-wrap;
}
.experience-filters {
  margin-bottom: 16px;
}
.business-table {
  overflow: auto;
}
</style>
