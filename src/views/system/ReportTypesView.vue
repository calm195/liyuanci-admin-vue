<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import { onBeforeRouteLeave } from 'vue-router'
import './dictionary-management.css'
import { computed, onMounted, ref } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { ApiError } from '@/services/admin'
import { readReportTypes, saveReportType } from '@/services/report-types'
import type { ReportTypeItem, ReportTypesSnapshot } from '@/services/report-types'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import FloatingNotice from '@/components/FloatingNotice.vue'
const admin = useAdminStore()
const snapshot = ref<ReportTypesSnapshot>({ version: 0, items: [] })
const scopeLabels = {
  general: '通用举报',
  learning_offering_comment: '授课体验',
  learning_course_comment: '课程短评',
}
const filterScope = ref<ReportTypeItem['scope'] | ''>('')
const rows = computed(() =>
  snapshot.value.items.filter((item) => !filterScope.value || item.scope === filterScope.value),
)
const draft = ref<ReportTypeItem | null>(null)
const creating = ref(false)
const busy = ref(false)
const uncertain = ref(false)
const conflict = ref(false)
const inlineAction = ref(false)
let originalDraft = ''
const error = ref('')
const errorRevision = ref(0)
const notice = ref('')
let attempt: { item: ReportTypeItem; version: number; key: string } | null = null
const workspace = useAdminWorkspace(() => {
  snapshot.value = { version: 0, items: [] }
  draft.value = null
  originalDraft = JSON.stringify(draft.value)
  inlineAction.value = false
  attempt = null
  error.value = ''
  notice.value = ''
  busy.value = false
  uncertain.value = false
}, 'super_admin')
async function load() {
  if (busy.value) return
  const checkingUnknown = uncertain.value
  busy.value = true
  error.value = ''
  notice.value = ''
  await workspace.run(
    (signal) => readReportTypes(admin.session?.token ?? '', signal, workspace.allowed),
    (value) => {
      snapshot.value = value
      if (conflict.value && JSON.stringify(draft.value) === originalDraft) draft.value = null
      if (checkingUnknown) {
        // 查询新快照仅供核对，不能据此丢弃结果未知的原请求。
        notice.value = '已读取当前举报类型，原请求仍待确认，请继续原样重试'
      }
    },
    (failure) => {
      error.value = reviewErrorMessage(failure)
    },
    () => {
      busy.value = false
    },
  )
}
function edit(item?: ReportTypeItem) {
  if (busy.value || uncertain.value || snapshot.value.version < 1) return
  conflict.value = false
  creating.value = !item
  draft.value = item
    ? { ...item }
    : {
        code: '',
        label: '',
        published: false,
        scope: filterScope.value || 'general',
        sort_order: 0,
      }
  originalDraft = JSON.stringify(draft.value)
  inlineAction.value = false
  attempt = null
  error.value = ''
  notice.value = ''
}
async function toggleState(item: ReportTypeItem) {
  if (busy.value || uncertain.value || draft.value) return
  edit(item)
  draft.value = { ...item, published: !item.published }
  inlineAction.value = true
  await save()
  if (!uncertain.value) draft.value = null
}
async function save() {
  const item = draft.value
  if (!item || busy.value || conflict.value) return
  errorRevision.value++
  error.value = ''
  notice.value = ''
  if (
    !/^[A-Za-z0-9_-]{1,32}$/.test(item.code) ||
    !item.label.trim() ||
    [...item.label.trim()].length > 80
  ) {
    error.value = '代码须为1至32位字母、数字、下划线或连字符，名称须为1至80个字符'
    return
  }
  if (
    !Number.isSafeInteger(item.sort_order) ||
    item.sort_order < 0 ||
    item.sort_order > 2147483647
  ) {
    error.value = '显示顺序须为 0 至 2147483647 的整数'
    return
  }
  if (
    !uncertain.value &&
    creating.value &&
    snapshot.value.items.some((existing) => existing.code === item.code)
  ) {
    error.value = '该代码已存在，请编辑已有类型'
    return
  }
  if (!uncertain.value || !attempt)
    attempt = {
      item: { ...item, label: item.label.trim() },
      version: snapshot.value.version,
      key: globalThis.crypto.randomUUID(),
    }
  const current = attempt
  busy.value = true
  await workspace.run(
    (signal) =>
      saveReportType(
        admin.session?.token ?? '',
        current.item,
        current.version,
        current.key,
        signal,
        workspace.allowed,
      ),
    (value) => {
      snapshot.value = value
      if (filterScope.value) filterScope.value = current.item.scope
      draft.value = null
      attempt = null
      uncertain.value = false
      notice.value = '举报类型已保存，发布状态已更新'
    },
    (failure) => {
      conflict.value = failure instanceof ApiError && [404, 409].includes(failure.status)
      uncertain.value = !(
        failure instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(failure.status)
      )
      error.value = uncertain.value
        ? '保存结果尚未确认，请核对后原样重试'
        : reviewErrorMessage(failure)
      if (!uncertain.value) attempt = null
    },
    () => {
      busy.value = false
    },
  )
}
onBeforeRouteLeave(
  async () =>
    !busy.value &&
    !uncertain.value &&
    (!draft.value ||
      inlineAction.value ||
      JSON.stringify(draft.value) === originalDraft ||
      (await confirmDiscardChanges('离开将放弃尚未保存的配置。'))),
)
onMounted(() => {
  void load()
})
useAutomaticRefresh(
  () => load(),
  () =>
    workspace.allowed() &&
    !busy.value &&
    (!draft.value ||
      uncertain.value ||
      (conflict.value && JSON.stringify(draft.value) === originalDraft)),
)
</script>
<template>
  <main class="experience-page" aria-label="举报类型管理">
    <WorkspaceHeading title="举报类型" description="新增类型默认不发布。停用后保留历史举报记录。">
      <button
        class="business-primary"
        :disabled="busy || uncertain || snapshot.version < 1"
        @click="edit()"
      >
        新增类型
      </button>
    </WorkspaceHeading>
    <section class="experience-panel experience-table-panel">
      <div class="experience-toolbar">
        <select v-model="filterScope" aria-label="筛选适用范围" :disabled="busy || uncertain">
          <option value="">全部对象</option>
          <option v-for="(title, scope) in scopeLabels" :key="scope" :value="scope">
            {{ title }}
          </option>
        </select>
        <RouterLink to="/dictionaries">管理展示字典</RouterLink
        ><span class="experience-muted">当前版本：{{ snapshot.version }}</span>
      </div>

      <FloatingNotice v-if="busy" message="正在处理举报类型…" tone="pending" />
      <FloatingNotice v-if="error" :message="error" :revision="errorRevision" tone="error" />
      <FloatingNotice v-if="notice" :message="notice" tone="success" />
      <div class="business-table dictionary-table" tabindex="0" aria-label="可横向滚动的字典列表">
        <table>
          <thead>
            <tr>
              <th>代码</th>
              <th>名称</th>
              <th>适用范围</th>
              <th>显示顺序</th>
              <th>发布状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in rows" :key="item.code">
              <td>{{ item.code }}</td>
              <td>{{ item.label }}</td>
              <td>{{ scopeLabels[item.scope] }}</td>
              <td>{{ item.sort_order }}</td>
              <td>
                <button
                  class="inline-switch"
                  role="switch"
                  :aria-checked="item.published"
                  :aria-label="`发布 ${item.label}`"
                  :disabled="busy || uncertain || !!draft"
                  @click="toggleState(item)"
                >
                  <span aria-hidden="true"></span></button
                ><span>{{ item.published ? '已发布' : '未发布' }}</span>
              </td>
              <td><button :disabled="busy || uncertain" @click="edit(item)">编辑</button></td>
            </tr>
            <tr v-if="!busy && !error && !rows.length">
              <td colspan="6">当前范围还没有举报类型</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
    <section
      v-if="inlineAction && uncertain"
      class="experience-panel"
      aria-label="待核实的状态切换"
    >
      <p>状态切换结果尚未确认，请使用原请求核实。</p>
      <button :disabled="busy" @click="save">原样重试</button>
    </section>
    <WorkspaceDrawer
      :guard-route="false"
      presentation="dialog"
      :open="!!draft && !inlineAction"
      :dirty="!!draft && JSON.stringify(draft) !== originalDraft"
      :title="creating ? '新增举报类型' : '编辑举报类型'"
      :busy="busy || uncertain"
      @close="draft = null"
    >
      <p v-if="uncertain" class="experience-inline-error">
        保存结果尚未确认，请保持原请求重试，取得明确结果后再关闭或离开。
      </p>
      <p v-if="conflict && draft" role="alert">
        此记录已发生变化。本次输入仍保留，请关闭编辑后核对最新版本。
      </p>
      <form v-if="draft" id="dictionary-editor" class="experience-editor" @submit.prevent="save">
        <label
          >代码<input
            v-model="draft.code"
            required
            maxlength="32"
            :disabled="!creating || busy || uncertain"
        /></label>
        <label
          >名称<input v-model="draft.label" required maxlength="80" :disabled="busy || uncertain"
        /></label>
        <template v-if="creating">
          <label
            >适用范围
            <select v-model="draft.scope" aria-label="适用范围" :disabled="busy || uncertain">
              <option v-for="(title, scope) in scopeLabels" :key="scope" :value="scope">
                {{ title }}
              </option>
            </select>
          </label>
          <label
            >显示顺序<input
              v-model.number="draft.sort_order"
              required
              type="number"
              min="0"
              max="2147483647"
              step="1"
              :disabled="busy || uncertain"
          /></label>
          <p>保存后，代码、适用范围和显示顺序将固定。</p>
        </template>
        <p v-else>适用范围：{{ scopeLabels[draft.scope] }} · 显示顺序：{{ draft.sort_order }}</p>
        <label class="dictionary-toggle experience-toggle"
          ><input
            v-model="draft.published"
            type="checkbox"
            :disabled="busy || uncertain"
          />发布供用户选择</label
        >
        <p v-if="error">{{ error }}</p>
      </form>
      <template #footer
        ><div class="drawer-actions">
          <button data-overlay-close :disabled="busy || uncertain" @click="draft = null">
            取消
          </button>
          <button
            class="business-primary"
            form="dictionary-editor"
            type="submit"
            :disabled="busy || conflict"
          >
            {{ busy ? '正在保存…' : uncertain ? '原样重试' : '保存' }}
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
