<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { ref, watch } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { createEntriesClient, entryGroups } from '@/services/learning-entries'
import { learningMessage } from '@/services/learning'
import { useAutoSearch } from '@/composables/useAutoSearch'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import LearningConflictFields from '@/components/LearningConflictFields.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import PageSizeSelect from '@/components/PageSizeSelect.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import { useResourceCategories } from '@/composables/useResourceCategories'
const {
  pageSize,
  inlineAction,
  formDirty,
  toggleState,
  enabled,
  items,
  next,
  history,
  busy,
  loading,
  writing,
  error,
  detailError,
  notice,
  selected,
  detail,
  form,
  conflict,
  editMerge,
  pending,
  dirty,
  workspace,
  search,
  reloadPage,
  page,
  pageNumber,
  total,
  turn,
  open,
  create,
  close,
  refresh,
  save,
  runPending,
} = useResourceCategories()
const { fields: conflictingFields, choices, unresolved, apply: applyMerge } = editMerge
const learningEntries = createEntriesClient(useAdminStore().session?.token ?? '', workspace.allowed)
const references = ref<string[]>([]),
  referencesError = ref(''),
  referencesBusy = ref(false)
let referencesRevision = 0
async function readReferences() {
  const id = selected.value,
    current = ++referencesRevision
  references.value = []
  referencesError.value = ''
  referencesBusy.value = false
  if (!id || id === 'new' || inlineAction.value || !workspace.allowed()) return
  referencesBusy.value = true
  await workspace.run(
    (signal) => learningEntries.all(signal),
    (rows) => {
      if (current === referencesRevision)
        references.value = rows
          .filter((row) => row.category_ids.includes(id))
          .map((row) => entryGroups[row.group] + ' · ' + row.name)
    },
    (e) => {
      if (current === referencesRevision) referencesError.value = learningMessage(e)
    },
    () => {
      if (current === referencesRevision) referencesBusy.value = false
    },
  )
}
watch([selected, inlineAction], readReferences)
const { feedback: readFeedback, run: runRead } = useOperationFeedback(() => Boolean(error.value))
const automaticSearch = useAutoSearch(search, () => !writing.value && workspace.allowed())
function resetFilters() {
  automaticSearch.cancel()
  enabled.value = ''
  void runRead(search)
}
function resizePage(size: number) {
  pageSize.value = size
  return search()
}
useAutomaticRefresh(
  reloadPage,
  () =>
    workspace.allowed() &&
    !busy.value &&
    !dirty.value &&
    !writing.value &&
    !selected.value &&
    pageNumber.value === 1,
)
useAutomaticRefresh(
  refresh,
  () =>
    workspace.allowed() &&
    !!selected.value &&
    selected.value !== 'new' &&
    !loading.value &&
    !writing.value &&
    !pending.value &&
    conflictingFields.value.length === 0,
)
</script>
<template>
  <FloatingNotice
    v-if="readFeedback.message"
    :message="readFeedback.message"
    :tone="readFeedback.tone"
    :revision="readFeedback.revision"
  />
  <main class="experience-page study-admin-page category-page" aria-label="资料分类">
    <WorkspaceHeading title="资料分类" description="管理广场分类，专题和快捷分区按分类引用资料。">
      <button
        class="business-primary"
        type="button"
        :disabled="writing || !!pending"
        @click="create"
      >
        新建分类
      </button>
    </WorkspaceHeading>
    <template v-if="workspace.allowed()">
      <section class="experience-panel experience-table-panel">
        <form
          id="category-filters"
          class="experience-filters"
          @input="automaticSearch.input"
          @change="automaticSearch.change"
          @compositionstart="automaticSearch.start"
          @compositionend="automaticSearch.end"
          @submit="automaticSearch.cancel"
          @submit.prevent="runRead(() => search())"
        >
          <label
            >启用状态
            <select v-model="enabled">
              <option value="">全部</option>
              <option value="true">启用</option>
              <option value="false">停用</option>
            </select></label
          >
          <button :disabled="writing" type="button" @click="resetFilters">清除筛选</button>
        </form>
        <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
        <FloatingNotice v-if="notice" :message="notice" tone="info">{{ notice }}</FloatingNotice>
        <div class="study-result">
          <h2>查询结果</h2>
          <small v-if="total !== null">共 {{ total }} 条</small>
        </div>
        <p v-if="busy && !items.length" role="status">正在读取分类…</p>
        <p v-else-if="!error && !items.length" class="experience-empty">暂无符合条件的分类</p>
        <div
          v-if="items.length"
          class="business-table"
          tabindex="0"
          aria-label="可横向滚动的分类列表"
        >
          <table>
            <caption>
              资料分类查询结果
            </caption>
            <thead>
              <tr>
                <th scope="col">分类名称</th>
                <th scope="col">排序</th>
                <th scope="col">状态</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in items" :key="item.id">
                <td>
                  <strong>{{ item.name }}</strong>
                </td>
                <td>{{ item.sort_order }}</td>
                <td>
                  <button
                    class="inline-switch"
                    role="switch"
                    :aria-checked="item.enabled"
                    :aria-label="`启用分类 ${item.name}`"
                    :disabled="writing || !!pending || !!selected"
                    @click="toggleState(item)"
                  >
                    <span aria-hidden="true"></span></button
                  ><span class="study-status" :class="{ on: item.enabled }">{{
                    item.enabled ? '启用' : '停用'
                  }}</span>
                </td>
                <td>
                  <button
                    :disabled="writing"
                    :aria-label="`编辑分类 ${item.name}`"
                    @click="open(item.id)"
                  >
                    编辑分类
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          v-if="total !== null"
          :page="pageNumber"
          :total="total"
          :page-size="pageSize"
          :disabled="busy || writing"
          @turn="turn"
          @resize="resizePage"
        />
        <div v-else class="business-pagination" role="group" aria-label="分页操作">
          <PageSizeSelect v-model="pageSize" :disabled="busy || writing" @change="search" />
          <button :disabled="busy || dirty || !history.length" @click="page(false)">上一页</button
          ><button :disabled="busy || dirty || !next" @click="page(true)">下一页</button>
        </div>
      </section>
      <section v-if="inlineAction && pending" class="experience-panel">
        <p>{{ detailError || '请先核实本次分类状态切换。' }}</p>
        <button :disabled="writing" @click="runPending">核实本次操作</button>
      </section>
      <WorkspaceDrawer
        :guard-route="false"
        presentation="dialog"
        centered
        :open="!!selected && !inlineAction"
        :dirty="formDirty"
        :title="selected === 'new' ? '新建分类' : '编辑分类'"
        :busy="writing || !!pending"
        description="单级分类；改名会同步影响引用资料。"
        @close="close"
      >
        <p v-if="loading" role="status">正在读取分类…</p>
        <FloatingNotice v-if="detailError" :message="detailError" tone="error">{{
          detailError
        }}</FloatingNotice>
        <p v-if="pending">请先核实分类修改是否已生效。</p>
        <button v-if="pending" :disabled="writing" @click="runPending">核实本次操作</button
        ><AutomaticRead
          v-if="selected !== 'new' && !pending && (conflict || detailError)"
          :disabled="writing || loading"
          @read="runRead(() => refresh())"
        />
        <p v-if="conflict">更新后请核对当前分类与本地输入后再确认保存。</p>
        <template v-if="conflictingFields.length">
          <LearningConflictFields v-model="choices" :conflicts="conflictingFields" />
          <button type="button" :disabled="unresolved || loading || writing" @click="applyMerge">
            应用合并结果
          </button>
        </template>
        <form id="category-editor" class="experience-editor" @submit.prevent="save">
          <fieldset :disabled="writing || !!pending || loading || !!conflictingFields.length">
            <label
              >分类名称（1–30字）<input v-model="form.name" required autocomplete="off" /></label
            ><label
              >排序（0–9999）<input
                v-model.number="form.sort_order"
                type="number"
                min="0"
                max="9999"
                step="1"
                required /></label
            ><label v-if="selected !== 'new'" class="category-enabled"
              ><input v-model="form.enabled" type="checkbox" />启用此分类</label
            >
            <p v-else>新分类默认启用。</p>
            <p>改名会同步影响引用资料和入口的显示。停用前须处理全部资料及入口引用。</p>
            <template v-if="selected !== 'new'"
              ><p v-if="referencesBusy">正在查询入口引用…</p>
              <p v-else-if="referencesError" role="alert">
                {{ referencesError }}
                <AutomaticRead @read="readReferences" />
              </p>
              <p v-else>引用入口：{{ references.join('、') || '暂无' }}</p></template
            >
          </fieldset>
        </form>
        <RouterLink
          v-if="detail?.enabled"
          :to="{ path: '/resources', query: { category_id: detail.id } }"
          >查看此分类资料</RouterLink
        >
        <template #footer
          ><div class="drawer-actions">
            <button data-overlay-close :disabled="writing || !!pending" @click="close">取消</button>
            <button v-if="pending" class="business-primary" :disabled="writing" @click="runPending">
              核实本次操作
            </button>
            <button
              v-else
              class="business-primary"
              type="submit"
              form="category-editor"
              :disabled="
                writing ||
                loading ||
                conflict ||
                !!conflictingFields.length ||
                (selected !== 'new' && !detail)
              "
            >
              确认保存
            </button>
          </div></template
        >
      </WorkspaceDrawer>
    </template>
    <p v-else role="alert">当前会话无权管理分类，请重新登录或联系管理员。</p>
  </main>
</template>
<style scoped>
fieldset {
  display: grid;
  gap: 1rem;
  border: 0;
  padding: 1rem 0;
  min-width: 0;
}
label {
  display: grid;
  gap: 0.4rem;
}
input,
select {
  padding: 0.65rem;
  font: inherit;
  max-width: 100%;
}
.category-enabled {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}
.category-enabled input {
  width: auto;
}
</style>
