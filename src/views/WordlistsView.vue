<script setup lang="ts">
import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import DiscardChangesContent from '@/components/DiscardChangesContent.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import LocalPagination from '@/components/LocalPagination.vue'
import { useLocalPagination } from '@/composables/useLocalPagination'
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteUpdate, useRoute } from 'vue-router'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import WordlistRulesEditor from '@/components/WordlistRulesEditor.vue'
import BuiltinWordlistEntries from '@/components/BuiltinWordlistEntries.vue'
import { wordlistRuleCategories } from '@/types/wordlists'
import { ElDialog } from 'element-plus'
import 'element-plus/theme-chalk/el-dialog.css'
import 'element-plus/theme-chalk/el-overlay.css'
import WordlistPreview from '@/components/WordlistPreview.vue'
import BusinessToolbar from '@/components/BusinessToolbar.vue'
import { useWordlists } from '@/composables/useWordlists'
import type { CustomWordlistKind, WordlistRule } from '@/types/wordlists'

type Entry = { text: string; enabled: boolean }
type Dialog =
  | { mode: 'add' | 'history' | 'import' }
  | { mode: 'view' | 'edit' | 'delete'; entry: Entry }
  | { mode: 'discard'; action: () => Promise<void> }

const {
  busy,
  writing,
  uncertain,
  error,
  notice,
  workspace,
  labels,
  load,
  items,
  heads,
  detail,
  detailBusy,
  loaded,
  resultId,
  kind,
  status,
  confirmation,
  publish,
  prepareRestore,
  submit,
  canPublish,
  openDetail,
  base,
} = useWordlists(undefined, false)

const route = useRoute()
const editing = ref(false)
const editRules = ref<WordlistRule[]>([])
const editSnapshot = ref('')
const dialog = ref<Dialog | null>(null)
const staged = ref<{ entries: Entry[]; headVersion: number; stale: boolean } | null>(null)
const keyword = ref('')
const editorText = ref('')
const editorError = ref('')
const selectedId = ref<string | null>(null)
const locked = computed(() => busy.value || writing.value || uncertain.value)
const rows = computed<Entry[]>(() => {
  if (staged.value) return staged.value.entries
  const disabled = new Set(detail.value?.disabled_entries)
  return detail.value?.entries.map((text) => ({ text, enabled: !disabled.has(text) })) ?? []
})
const visibleRows = computed(() => {
  const query = keyword.value.trim().toLocaleLowerCase()
  return rows.value.filter((entry) => entry.text.toLocaleLowerCase().includes(query))
})
const history = computed(() => items.value.filter((item) => item.kind === kind.value))
const { pageSize, page, pageRows } = useLocalPagination(visibleRows)
const {
  pageSize: historySize,
  page: historyPage,
  pageRows: historyRows,
} = useLocalPagination(history)
const conflicted = computed(
  () =>
    staged.value !== null &&
    (staged.value.stale || staged.value.headVersion !== base.value?.version),
)
const canEdit = computed(() => {
  if (
    !loaded.value ||
    locked.value ||
    detailBusy.value ||
    !base.value ||
    conflicted.value ||
    kind.value === 'builtin'
  )
    return false
  if (staged.value) return true
  if (!detail.value) return base.value.effective_id === null && selectedId.value === null
  return detail.value.id === base.value.effective_id || canPublish(detail.value)
})
const editable = computed(() => editing.value && canEdit.value)
const unsaved = computed(
  () =>
    editing.value &&
    JSON.stringify({ entries: rows.value, rules: editRules.value }) !== editSnapshot.value,
)
function beginEdit() {
  if (!canEdit.value || !base.value) return
  const entries = rows.value.map((entry) => ({ ...entry }))
  editRules.value = (detail.value?.rules ?? []).map((rule) => ({
    ...rule,
    aliases: [...rule.aliases],
  }))
  editSnapshot.value = JSON.stringify({ entries, rules: editRules.value })
  staged.value = { entries, headVersion: base.value.version, stale: false }
  editing.value = true
}
async function cancelEdit() {
  const id = selectedId.value ?? base.value?.effective_id ?? null
  await changeContext(async () => {
    await readVersion(id)
  })
}
const dialogTitle = computed(() => {
  if (confirmation.value)
    return 'entries' in confirmation.value
      ? '保存词库草稿'
      : 'restore' in confirmation.value
        ? '恢复历史版本'
        : '发布词库草稿'
  if (!dialog.value) return ''
  return {
    add: '新增词条',
    import: '批量导入词条',
    edit: '编辑词条',
    view: '词条详情',
    delete: '删除词条',
    history: '词库版本',
    discard: '未保存的修改',
  }[dialog.value.mode]
})
function clearEditor() {
  editing.value = false
  editRules.value = []
  editSnapshot.value = ''
  dialog.value = null
  staged.value = null
  editorText.value = ''
  editorError.value = ''
  keyword.value = ''
  selectedId.value = null
}
watch(
  workspace.allowed,
  (allowed) => {
    if (!allowed) clearEditor()
  },
  { flush: 'sync' },
)

async function readVersion(id: string | null, background = false) {
  if (!background) selectedId.value = id
  await openDetail(id, background)
  if (background && (!id || detail.value?.id === id)) selectedId.value = id
  if (detail.value) kind.value = detail.value.kind
}
async function refresh(keepSearch = false) {
  if (!keepSearch) clearEditor()
  const refreshed = await load(keepSearch)
  if (refreshed)
    await readVersion(
      typeof route.query['version'] === 'string'
        ? route.query['version']
        : (base.value?.effective_id ?? null),
      keepSearch,
    )
}
async function changeContext(action: () => Promise<void>) {
  if (locked.value) return
  if (unsaved.value) {
    dialog.value = { mode: 'discard', action }
    return
  }
  clearEditor()
  await action()
}
async function discard() {
  if (dialog.value?.mode !== 'discard') return
  const { action } = dialog.value
  clearEditor()
  await action()
}
async function choose(next: CustomWordlistKind) {
  if (next === kind.value) return
  await changeContext(async () => {
    kind.value = next
    keyword.value = ''
    await readVersion(base.value?.effective_id ?? null)
  })
}
function openEditor(entry?: Entry) {
  editorText.value = entry?.text ?? ''
  editorError.value = ''
  dialog.value = entry ? { mode: 'edit', entry } : { mode: 'add' }
}
function stage(entries: Entry[]) {
  if (!editable.value || !base.value) return
  staged.value = {
    entries,
    headVersion: staged.value?.headVersion ?? base.value.version,
    stale: false,
  }
}
function openImport() {
  editorText.value = ''
  editorError.value = ''
  dialog.value = { mode: 'import' }
}
const importCheck = computed(() => {
  if (dialog.value?.mode !== 'import')
    return { entries: [], invalid: [], duplicate: [], equivalent: [] }
  const entries: Entry[] = []
  const invalid: number[] = []
  const duplicate: number[] = []
  const equivalent: number[] = []
  const seen = new Set(rows.value.map((entry) => entry.text))
  const fold = (value: string) => value.normalize('NFKC').toLowerCase()
  const folded = new Set(rows.value.map((entry) => fold(entry.text)))
  editorText.value.split(/\r?\n/u).forEach((line, index) => {
    const text = line.trim()
    if (!text) return
    if ([...text].length > 1000) invalid.push(index + 1)
    else if (seen.has(text)) duplicate.push(index + 1)
    else {
      if (folded.has(fold(text))) equivalent.push(index + 1)
      entries.push({ text, enabled: true })
      seen.add(text)
      folded.add(fold(text))
    }
  })
  return { entries, invalid, duplicate, equivalent }
})
function applyImport() {
  const changes = importCheck.value
  if (!editable.value || !changes.entries.length || changes.invalid.length) return
  stage([...rows.value, ...changes.entries])
  clearDialog()
}
function applyEditor() {
  const current = dialog.value
  if (!current || (current.mode !== 'add' && current.mode !== 'edit') || !editable.value) return
  const text = editorText.value.trim()
  const previous = current.mode === 'edit' ? current.entry : null
  if (!text || [...text].length > 1000) {
    editorError.value = '请输入 1 至 1000 个字符'
    return
  }
  if (text !== previous?.text && rows.value.some((entry) => entry.text === text)) {
    editorError.value = '词条已存在'
    return
  }
  if (previous && text !== previous.text)
    editRules.value = editRules.value.map((rule) =>
      rule.entry === previous.text ? { ...rule, entry: text } : rule,
    )
  if (previous)
    stage(rows.value.map((entry) => (entry.text === previous.text ? { ...entry, text } : entry)))
  else stage([...rows.value, { text, enabled: true }])
  clearDialog()
}
function deleteEntry(entry: Entry) {
  editRules.value = editRules.value.filter((rule) => rule.entry !== entry.text)
  stage(rows.value.filter((item) => item.text !== entry.text))
  clearDialog()
}
function toggle(entry: Entry) {
  stage(
    rows.value.map((item) =>
      item.text === entry.text ? { ...item, enabled: !item.enabled } : item,
    ),
  )
}
function replaceEntries(event: Event) {
  if (!(event.target instanceof HTMLTextAreaElement) || !editable.value) return
  const texts = [
    ...new Set(
      event.target.value
        .split(/\r?\n/u)
        .map((text) => text.trim())
        .filter(Boolean),
    ),
  ]
  const previous = new Map(rows.value.map((entry) => [entry.text, entry.enabled]))
  stage(texts.map((text) => ({ text, enabled: previous.get(text) ?? true })))
  editRules.value = editRules.value.filter((rule) => texts.includes(rule.entry))
}
function prepareSave() {
  const changes = staged.value
  if (!editable.value || !changes || kind.value === 'builtin') return
  confirmation.value = {
    kind: kind.value,
    entries: changes.entries.map((entry) => entry.text),
    disabled_entries: changes.entries.filter((entry) => !entry.enabled).map((entry) => entry.text),
    rules: editRules.value.map((rule) => ({ ...rule, aliases: [...rule.aliases] })),
    expected_version: changes.headVersion,
  }
}
const dialogDirty = computed(() => {
  const current = dialog.value
  if (current?.mode === 'edit') return editorText.value !== current.entry.text
  return (current?.mode === 'add' || current?.mode === 'import') && !!editorText.value
})
const confirmLeave = useUnsavedChanges(
  () => unsaved.value || dialogDirty.value,
  '离开将放弃尚未保存的词库调整。',
  { busy: () => writing.value || uncertain.value },
)
async function closeDialog() {
  if (writing.value || uncertain.value) return
  if (dialogDirty.value && !(await confirmDiscardChanges('关闭将放弃尚未保存的词条。'))) return
  clearDialog()
}
function clearDialog() {
  dialog.value = null
  confirmation.value = null
  editorText.value = ''
  editorError.value = ''
}
async function confirmWrite() {
  if (!confirmation.value || busy.value || writing.value) return
  await submit()
  if (!workspace.allowed()) return
  if (resultId.value && notice.value) {
    staged.value = null
    editing.value = false
    if (loaded.value) await readVersion(resultId.value)
  } else if (!confirmation.value) {
    // 冲突后保留待编辑词条，并禁止基于原快照再次提交。
    if (staged.value) staged.value.stale = true
    if (loaded.value) {
      const conflict = error.value
      await readVersion(base.value?.effective_id ?? null)
      if (!error.value) error.value = conflict
    }
  }
}
onBeforeRouteUpdate((to, from) => to.query['version'] === from.query['version'] || confirmLeave())
watch(
  () => route.query['version'],
  () => {
    void refresh()
  },
)
onMounted(() => {
  void refresh()
})
useAutomaticRefresh(
  () => refresh(true),
  () =>
    workspace.allowed() && !locked.value && !editing.value && !dialog.value && !confirmation.value,
)
</script>

<template>
  <main class="experience-page workflow wordlist-workspace" aria-label="词库管理">
    <WorkspaceHeading
      title="词库管理"
      description="编辑完整词条快照，试跑并核对后发布；历史命中依据保持原版本。"
    />
    <template v-if="workspace.allowed()">
      <FloatingNotice v-if="notice" :message="notice" tone="info">{{ notice }}</FloatingNotice>
      <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
      <p v-if="busy && !heads.length" role="status">正在读取词库版本…</p>
      <div class="workflow-grid wordlist-grid">
        <section class="experience-panel wordlist-kinds" aria-labelledby="wordlist-choices">
          <h2 id="wordlist-choices">选择词库</h2>
          <div class="business-table">
            <table>
              <thead>
                <tr>
                  <th scope="col">词库</th>
                  <th scope="col">生效状态</th>
                </tr>
              </thead>
              <tbody>
                <tr
                  v-for="head in heads.filter((head) => head.kind !== 'builtin')"
                  :key="head.kind"
                  :class="{ 'is-current': kind === head.kind }"
                >
                  <th scope="row">
                    <button
                      type="button"
                      :aria-pressed="kind === head.kind"
                      :disabled="locked"
                      @click="head.kind !== 'builtin' && choose(head.kind)"
                    >
                      {{ labels[head.kind] }}
                    </button>
                  </th>
                  <td>{{ head.effective_id ? '有生效版本' : '尚未发布' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <section
          class="experience-panel"
          :aria-label="detail && !editing ? '词库只读详情' : '词库词单'"
          aria-labelledby="wordlist-detail"
          :aria-busy="detailBusy"
        >
          <h2 id="wordlist-detail">{{ labels[kind] }}词库详情</h2>
          <p v-if="detail">{{ status(detail.status) }} · 资源版本 {{ detail.version }}</p>
          <p class="experience-muted">
            分类创建基准：{{ base?.version ?? '未读取' }}；发布仅影响后续扫描，不自动全量重扫历史。
          </p>
          <p v-if="detail?.status === 'draft' && !canPublish(detail)">
            创建基准已被替代，请基于当前生效版创建新快照。
          </p>
          <p v-if="detailBusy" role="status">正在读取词条…</p>
          <p v-if="unsaved">有未保存的词条修改。</p>
          <p v-if="uncertain" role="alert">请先核实这次词库修改是否已生效。</p>
          <p v-if="conflicted" role="alert">
            词库基准已变化，请查看当前词库并核对保留的修改。刷新后可基于最新版本重新编辑。
          </p>
          <details v-if="conflicted && detail">
            <summary>对照当前生效词条</summary>
            <ul>
              <li v-for="entry in detail.entries" :key="entry">
                {{ entry }} · {{ detail.disabled_entries?.includes(entry) ? '停用' : '启用' }}
              </li>
            </ul>
            <p v-if="!detail.entries.length">当前生效版为空。</p>
          </details>
          <div class="experience-filters">
            <label
              >搜索词条 <input v-model="keyword" type="search" placeholder="输入词条关键词"
            /></label>
          </div>
          <BusinessToolbar label="词条操作栏">
            <button
              v-if="!editing && kind !== 'builtin'"
              class="business-primary"
              :disabled="!canEdit"
              @click="beginEdit"
            >
              编辑词单
            </button>
            <button v-if="editing" :disabled="locked" @click="cancelEdit">取消编辑</button>
            <button
              v-if="detail?.status === 'archived'"
              :disabled="locked || editing"
              @click="prepareRestore(detail)"
            >
              恢复为草稿
            </button>
            <button
              v-if="editing"
              class="business-primary"
              type="button"
              :disabled="!editable"
              @click="openEditor()"
            >
              新增词条
            </button>
            <button v-if="editing" type="button" :disabled="!editable" @click="openImport">
              批量导入
            </button>
            <button
              v-if="editing"
              type="button"
              :disabled="!editable || (!unsaved && !!detail)"
              @click="prepareSave"
            >
              保存草稿
            </button>
            <button
              v-if="detail && canPublish(detail)"
              class="business-primary"
              type="button"
              :disabled="locked || editing"
              @click="publish(detail)"
            >
              发布草稿
            </button>
            <template #tools>
              <button
                type="button"
                :disabled="locked || !loaded"
                @click="dialog = { mode: 'history' }"
              >
                版本记录
              </button>
            </template>
          </BusinessToolbar>
          <p v-if="loaded && !detailBusy && !visibleRows.length && !error">暂无匹配词条</p>
          <BuiltinWordlistEntries
            v-if="detail?.kind === 'builtin'"
            :id="detail.id"
            :key="detail.id"
            :locked="locked"
          />
          <div v-else class="business-table" role="region" aria-label="词条明细" tabindex="0">
            <table>
              <caption>
                词条明细
              </caption>
              <thead>
                <tr>
                  <th scope="col">词条</th>
                  <th scope="col">状态</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="entry in pageRows" :key="entry.text">
                  <th scope="row">{{ entry.text }}</th>
                  <td>
                    <div class="wordlist-state">
                      <button
                        v-if="editing"
                        class="wordlist-switch"
                        type="button"
                        role="switch"
                        :aria-label="`启用词条 ${entry.text}`"
                        :aria-checked="entry.enabled"
                        :disabled="!editable"
                        @click="toggle(entry)"
                      ></button>
                      <span>{{ entry.enabled ? '启用' : '停用' }}</span>
                    </div>
                  </td>
                  <td>
                    <div class="business-row-actions">
                      <button
                        type="button"
                        :disabled="locked"
                        @click="dialog = { mode: 'view', entry }"
                      >
                        查看
                      </button>
                      <button
                        v-if="editing"
                        type="button"
                        :disabled="!editable"
                        @click="openEditor(entry)"
                      >
                        编辑
                      </button>
                      <button
                        v-if="editing"
                        type="button"
                        :disabled="!editable"
                        class="business-danger"
                        @click="dialog = { mode: 'delete', entry }"
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <details v-if="editing">
            <summary>批量编辑完整词条</summary>
            <form id="wordlist-workspace-editor" @submit.prevent="prepareSave">
              <label for="wordlist-entries">完整词条，每行一条；空输入表示空版本</label
              ><textarea
                id="wordlist-entries"
                :value="rows.map((entry) => entry.text).join('\n')"
                :disabled="!editable"
                rows="8"
                @input="replaceEntries"
              />
            </form>
          </details>
          <details v-if="editing" class="wordlist-rules">
            <summary>高级匹配与处置规则</summary>
            <fieldset :disabled="locked || conflicted">
              <WordlistRulesEditor
                v-model="editRules"
                :allow-hints="kind === 'ordinary_violation'"
              />
            </fieldset>
          </details>
          <section v-else-if="detail?.rules?.length" aria-label="当前词条规则">
            <h3>匹配与处置</h3>
            <p v-for="rule in detail.rules" :key="rule.entry">
              {{ rule.entry }} ·
              {{ wordlistRuleCategories[rule.category] ?? (rule.category || '未分类') }} ·
              {{ rule.match_mode === 'word' ? '完整词匹配' : '包含匹配' }} ·
              {{ rule.action === 'hint' ? '提示' : '人工复核' }} · 变体
              {{ rule.aliases.join('、') || '无' }}
            </p>
          </section>
          <LocalPagination
            v-if="kind !== 'builtin'"
            v-model:page="page"
            v-model:size="pageSize"
            :total="visibleRows.length"
            :disabled="locked"
          />
        </section>
      </div>
      <ElDialog
        :model-value="!!dialog || !!confirmation"
        :title="dialogTitle"
        class="business-dialog"
        :class="{ 'wordlist-discard-dialog': dialog?.mode === 'discard' }"
        :width="
          dialog?.mode === 'discard'
            ? 'min(440px, calc(100vw - 32px))'
            : 'min(42rem, calc(100vw - 2rem))'
        "
        top="2rem"
        :close-on-click-modal="false"
        :close-on-press-escape="!writing && !uncertain"
        :show-close="!writing && !uncertain"
        :before-close="closeDialog"
      >
        <template v-if="confirmation">
          <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
          <p v-if="'entries' in confirmation">
            完整词条 {{ confirmation.entries.length }} 条，{{
              confirmation.disabled_entries?.length ?? 0
            }}
            条停用。保存草稿后可另行发布。
          </p>
          <p v-else-if="'restore' in confirmation">
            将此归档版本复制为新草稿，当前生效版继续使用，核对后另行发布。
          </p>
          <template v-else-if="'item' in confirmation">
            <p>
              草稿资源版本 {{ confirmation.input.expected_version }} · 分类基准
              {{ confirmation.input.expected_head_version }}
            </p>
            <p>发布将替换{{ labels[kind] }}词库的生效版本，已完成扫描的案件保留原词库快照。</p>
            <WordlistPreview
              :id="confirmation.item.id"
              :key="confirmation.item.id"
              :disabled="writing"
            />
          </template>
        </template>
        <form
          v-else-if="dialog?.mode === 'add' || dialog?.mode === 'edit'"
          id="wordlist-entry-form"
          @submit.prevent="applyEditor"
        >
          <label for="wordlist-entry-text">词条文本</label>
          <input id="wordlist-entry-text" v-model="editorText" required autocomplete="off" />
          <p v-if="editorError" role="alert">{{ editorError }}</p>
        </form>
        <form
          v-else-if="dialog?.mode === 'import'"
          id="wordlist-import-form"
          @submit.prevent="applyImport"
        >
          <label for="wordlist-import-text">粘贴词条，每行一条</label>
          <textarea id="wordlist-import-text" v-model="editorText" rows="8" />
          <p>可加入 {{ importCheck.entries.length }} 条词条。</p>
          <p v-if="importCheck.invalid.length" role="alert">
            以下行超过 1000 个字符，请修正后继续：{{ importCheck.invalid.join('、') }}
          </p>
          <p v-if="importCheck.duplicate.length">
            完全重复的行将跳过：{{ importCheck.duplicate.join('、') }}
          </p>
          <p v-if="importCheck.equivalent.length">
            以下行在全半角或大小写折叠后可能与已有词条重复：{{ importCheck.equivalent.join('、') }}
          </p>
        </form>
        <template v-else-if="dialog?.mode === 'delete'">
          <p>从待发布版本删除「{{ dialog.entry.text }}」？</p>
        </template>
        <dl v-else-if="dialog?.mode === 'view'">
          <dt>词条</dt>
          <dd>{{ dialog.entry.text }}</dd>
          <dt>状态</dt>
          <dd>{{ dialog.entry.enabled ? '启用' : '停用' }}</dd>
        </dl>
        <template v-else-if="dialog?.mode === 'history'">
          <button
            type="button"
            @click="changeContext(() => readVersion(base?.effective_id ?? null))"
          >
            查看当前生效版
          </button>
          <p v-if="!history.length">暂无历史版本</p>
          <div v-else class="business-table" role="region" aria-label="词库版本记录" tabindex="0">
            <table>
              <thead>
                <tr>
                  <th scope="col">状态</th>
                  <th scope="col">资源版本</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(item, index) in historyRows" :key="item.id">
                  <td>
                    {{ status(item.status) }} · 记录
                    {{ (historyPage - 1) * historySize + index + 1 }}
                  </td>
                  <td>{{ item.version }}</td>
                  <td>
                    <button type="button" @click="changeContext(() => readVersion(item.id))">
                      查看版本
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <LocalPagination
            v-model:page="historyPage"
            v-model:size="historySize"
            :total="history.length"
            :disabled="locked"
          />
        </template>
        <DiscardChangesContent
          v-else-if="dialog?.mode === 'discard'"
          message="继续操作将放弃尚未保存的词条修改。"
        />
        <template #footer>
          <div class="business-dialog-actions">
            <button type="button" :disabled="writing || uncertain" @click="closeDialog">
              {{ dialog?.mode === 'discard' ? '继续编辑' : '关闭' }}
            </button>
            <button
              v-if="confirmation"
              class="business-primary"
              type="button"
              :disabled="writing"
              @click="confirmWrite"
            >
              {{ writing ? '正在提交…' : uncertain ? '核实词库操作' : '确认提交' }}
            </button>
            <button
              v-else-if="dialog?.mode === 'add' || dialog?.mode === 'edit'"
              class="business-primary"
              type="submit"
              form="wordlist-entry-form"
            >
              确认词条
            </button>
            <button
              v-else-if="dialog?.mode === 'import'"
              class="business-primary"
              type="submit"
              form="wordlist-import-form"
              :disabled="!importCheck.entries.length || !!importCheck.invalid.length"
            >
              加入草稿
            </button>
            <button
              v-else-if="dialog?.mode === 'delete'"
              class="business-danger"
              type="button"
              @click="deleteEntry(dialog.entry)"
            >
              确认删除
            </button>
            <button
              v-else-if="dialog?.mode === 'discard'"
              class="business-danger"
              type="button"
              @click="discard"
            >
              放弃并继续
            </button>
          </div>
        </template>
      </ElDialog>
    </template>
  </main>
</template>

<style scoped>
.wordlist-grid {
  grid-template-columns: 280px minmax(0, 1fr);
  gap: 24px;
  margin: 0;
  align-items: start;
}
.wordlist-grid th button[aria-pressed] {
  padding: 0;
  background: transparent;
  border-color: transparent;
  color: inherit;
}
.wordlist-grid .is-current {
  background: var(--selected-surface);
  color: var(--accent-color);
}
.wordlist-state {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}
button.wordlist-switch[role='switch'] {
  position: relative;
  width: 34px;
  height: 20px;
  min-height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 20px;
  background: var(--text-secondary);
}
button.wordlist-switch[aria-checked='true'] {
  background: var(--accent-color);
}
.wordlist-switch::before {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  content: '';
}
.wordlist-switch[aria-checked='true']::before {
  left: 16px;
}
@media (max-width: 1000px) {
  .wordlist-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

<style scoped>
.wordlist-kinds .business-table table {
  min-width: 0;
}
.wordlist-kinds .business-table :is(th, td) {
  padding-inline: 12px;
}
.experience-panel > h2 {
  margin: 0 0 20px;
  font-size: 16px;
  line-height: 24px;
}
</style>
