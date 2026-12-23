<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { computed, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import { onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import { resourceRoles } from '@/types/resources'
import {
  courseTypes,
  creditCategories,
  gradingFields,
  type Catalog,
  type CatalogItem,
  type College,
  type Course,
  type Teacher,
} from '@/types/learning'
import { createLearningClient, learningMessage } from '@/services/learning'
import { resourceId } from '@/services/resources'
import {
  catalogForm,
  catalogInput,
  catalogNames,
  courseCreditInput,
  mergeCatalogForm,
} from '@/utils/learning-form'
import { courseLabel, creditLabel, learningOptions, teacherLabel } from '@/utils/learning-labels'
import type { LearningConflictChoices } from '@/utils/learning-merge'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useAutoSearch } from '@/composables/useAutoSearch'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { useLearningCommand } from '@/composables/useLearningCommand'
import FloatingNotice from './FloatingNotice.vue'
import LearningConflictFields from './LearningConflictFields.vue'
import LearningCreditSelect from './LearningCreditSelect.vue'
import WorkspaceDrawer from './WorkspaceDrawer.vue'
import WorkspaceHeading from './WorkspaceHeading.vue'
import NumberedPagination from './NumberedPagination.vue'
const props = defineProps<{ section: 'teachers' | 'courses' | 'offerings' }>()
const route = useRoute(),
  router = useRouter()
const descriptions = {
  teachers: '选择学院查看教师，维护教师档案与所属学院。',
  courses: '维护课程档案与学分，查询各类课程的登记情况。',
  offerings: '同一门课程的每位开课教师各有一条记录。',
}
const titles = { teachers: '教师与学院', courses: '课程管理', offerings: '开课管理' }
const rows = shallowRef<CatalogItem[]>([]),
  colleges = ref<College[]>([]),
  teachers = ref<Teacher[]>([]),
  courses = ref<Course[]>([])
const courseOptions = computed(() => learningOptions(courses.value, courseLabel))
const teacherOptions = computed(() => learningOptions(teachers.value, teacherLabel))
const routeCourse = computed(() =>
  typeof route.query['course_id'] === 'string' ? route.query['course_id'] : '',
)
const routeRecord = computed(() => route.query['record_id'])
const filters = reactive({
  q: '',
  college_id: '',
  teacher_id: '',
  type: '',
  credits: '',
  credit_category: '',
  course_id: routeCourse.value,
})
const filterReset = ref(0)
const page = ref(1),
  size = ref(10),
  total = ref(0),
  busy = ref(false),
  referenceBusy = ref(false),
  listError = ref(''),
  referenceError = ref(''),
  notice = ref('')
const editor = ref<Catalog | null>(null),
  original = shallowRef<CatalogItem | null>(null),
  latest = shallowRef<CatalogItem | null>(null),
  form = reactive(catalogForm(null)),
  validation = ref('')
const editorDrawer = ref<InstanceType<typeof WorkspaceDrawer> | null>(null)
// 原归属发生变动时保留当前值供核对，重新读取后再判断能否保存。
const referenceProblem = computed(() => {
  if (editor.value !== 'teachers' && editor.value !== 'offerings') return ''
  if (referenceBusy.value) return '正在读取关联名录…'
  if (referenceError.value) return '关联名录读取失败，更新后请核对。'
  if (editor.value === 'teachers') {
    if (form.college_id && !colleges.value.some((c) => c.id === form.college_id && c.enabled))
      return '当前学院已停用或不可用。'
    if (!colleges.value.some((c) => c.enabled)) return '暂无可选学院。'
  } else {
    if (form.course_id && !courses.value.some((c) => c.id === form.course_id && c.enabled))
      return '当前课程已停用或不可用。'
    if (form.teacher_id && !teachers.value.some((t) => t.id === form.teacher_id && t.enabled))
      return '当前开课教师已停用或不可用。'
    if (!courses.value.some((c) => c.enabled) || !teachers.value.some((t) => t.enabled))
      return '暂无可选课程或教师。'
  }
  return ''
})
const choices = ref<LearningConflictChoices>({})
const merged = computed(() =>
  original.value && latest.value
    ? mergeCatalogForm(
        original.value,
        form,
        latest.value,
        choices.value,
        (id) => colleges.value.find((college) => college.id === id)?.name ?? id,
      )
    : null,
)
const unresolved = computed(() => merged.value?.conflicts.some((item) => !choices.value[item.key]))
const blockerNames = { teachers: '教师', offerings: '开课', resources: '资料' }
const selectedCollege = computed(() => colleges.value.find((c) => c.id === filters.college_id))
const gradeTotal = computed(
  () => Number(form.regular) + Number(form.exam) + Number(form.paper) + Number(form.lab),
)
let listRequest = new AbortController()
let referenceRevision = 0
let latestRead = 0
const workspace = useAdminWorkspace(() => {
  listRequest.abort()
  cancelRecordRead()
  rows.value = []
  colleges.value = []
  teachers.value = []
  courses.value = []
  editor.value = null
  original.value = null
  resetLatest()
  Object.assign(form, catalogForm(null))
  notice.value = ''
  listError.value = ''
  referenceError.value = ''
  recordError.value = ''
  command.clear()
}, resourceRoles)
const client = createLearningClient(useAdminStore().session?.token ?? '', workspace.allowed)
const command = useLearningCommand<CatalogItem>(workspace, async (result) => {
  if (!original.value && result.entity === 'colleges') {
    filters.college_id = result.id
    filters.q = ''
    page.value = 1
  }
  clearRecordQuery()
  editor.value = null
  original.value = null
  resetLatest()
  notice.value = catalogNames[result.entity] + '已保存'
  await Promise.all([load(), references()])
})
const { writing, pending, error: commandError, conflict, blockers } = command
const feedback = useOperationFeedback(() => !!(listError.value || referenceError.value))
const automatic = useAutoSearch(search, () => !writing.value && workspace.allowed())
async function references() {
  const revision = ++referenceRevision
  referenceError.value = ''
  referenceBusy.value = true
  await workspace.run(
    async (signal) => {
      const result = await Promise.all([
        props.section === 'teachers' ? client.all('colleges', {}, signal) : Promise.resolve([]),
        props.section !== 'teachers' ? client.all('teachers', {}, signal) : Promise.resolve([]),
        props.section === 'offerings' ? client.all('courses', {}, signal) : Promise.resolve([]),
      ])
      return result
    },
    ([a, b, c]) => {
      if (revision !== referenceRevision) return
      colleges.value = a
      teachers.value = b
      courses.value = c
    },
    (e) => {
      if (revision === referenceRevision) referenceError.value = learningMessage(e)
    },
    () => {
      if (revision === referenceRevision) referenceBusy.value = false
    },
  )
}
async function load(automatic = false) {
  listRequest.abort()
  listRequest = new AbortController()
  const current = listRequest
  busy.value = true
  listError.value = ''
  if (!automatic) {
    rows.value = []
    total.value = 0
  }
  let credits: number | undefined
  if (props.section === 'courses') {
    try {
      credits = courseCreditInput(filters.credits) ?? undefined
    } catch {
      busy.value = false
      listError.value = '筛选学分须为正整数，查询全部学分可留空。'
      return
    }
  }
  const query = {
    q: filters.q.trim(),
    page: page.value,
    limit: size.value,
    ...(props.section === 'teachers'
      ? { college_id: filters.college_id }
      : props.section === 'courses'
        ? {
            teacher_id: filters.teacher_id,
            type: filters.type,
            credits,
            credit_category: filters.credit_category,
          }
        : { course_id: filters.course_id }),
  }
  await workspace.run(
    (signal) => client.list(props.section, query, AbortSignal.any([signal, current.signal])),
    (data) => {
      if (!current.signal.aborted) {
        rows.value = data.items
        total.value = data.total
        page.value = data.page
      }
    },
    (e) => {
      if (!current.signal.aborted) listError.value = learningMessage(e)
    },
    () => {
      if (!current.signal.aborted) busy.value = false
    },
  )
}
function manualSearch(task: () => Promise<void>) {
  automatic.cancel()
  void feedback.run(task)
}
function search() {
  page.value = 1
  return load()
}
function selectCollege(id: string) {
  filters.college_id = id
  void search()
}
function reset() {
  Object.assign(filters, {
    q: '',
    type: '',
    credits: '',
    credit_category: '',
    college_id: '',
    teacher_id: '',
    course_id: '',
  })
  filterReset.value++
  if (props.section === 'offerings' && routeCourse.value)
    void router.replace({ query: { ...route.query, course_id: undefined } })
  return search()
}
async function changeCourseFilter() {
  automatic.cancel()
  await router.push({ query: { ...route.query, course_id: filters.course_id || undefined } })
  await search()
}
watch(routeCourse, (id) => {
  if (props.section !== 'offerings' || filters.course_id === id) return
  filters.course_id = id
  automatic.cancel()
  void search()
})
function turn(value: number) {
  page.value = value
  void load()
}
function resize(value: number) {
  size.value = value
  void search()
}
function resetLatest() {
  latestRead++
  latest.value = null
  choices.value = {}
}
function edit(kind: Catalog, row: CatalogItem | null = null) {
  if (writing.value || pending.value) return
  // 从列表手动编辑或新增时，链接发起的读取不能再接管编辑器。
  if (recordRead.value || recordError.value) clearRecordQuery()
  validation.value = ''
  notice.value = ''
  command.clear()
  resetLatest()
  editor.value = kind
  original.value = row
  Object.assign(form, catalogForm(row, filters.college_id, filters.course_id))
}
function save() {
  if (
    !editor.value ||
    recordRead.value ||
    referenceProblem.value ||
    referenceBusy.value ||
    writing.value ||
    pending.value ||
    conflict.value
  )
    return
  validation.value = ''
  try {
    const data = catalogInput(editor.value, form),
      kind = editor.value,
      id = original.value?.id ?? null
    if (original.value) data['expected_version'] = original.value.version
    const key = globalThis.crypto.randomUUID()
    void command.submit((signal) => client.write(kind, id, data, key, signal))
  } catch (cause) {
    validation.value = cause instanceof Error ? cause.message : '请核对输入'
  }
}
function clearRecordQuery() {
  cancelRecordRead()
  recordError.value = ''
  switchNotice.value = ''
  if (routeRecord.value !== undefined) replaceRecordQuery(undefined)
}
function close() {
  clearRecordQuery()
  editor.value = null
  resetLatest()
  original.value = null
  validation.value = ''
  command.clear()
}
watch(conflict, (changed) => {
  if (changed) void readLatest()
})
async function readLatest() {
  const current = original.value
  if (!current) return
  resetLatest()
  const revision = latestRead
  validation.value = ''
  await workspace.run(
    (signal) => client.detail(current.entity, current.id, signal),
    (result) => {
      if (original.value === current && latestRead === revision) latest.value = result
    },
    (e) => {
      if (original.value === current && latestRead === revision)
        validation.value = learningMessage(e)
    },
    () => {},
  )
}
function useLatest() {
  if (!latest.value || !merged.value || unresolved.value) return
  Object.assign(form, merged.value.form)
  original.value = latest.value
  resetLatest()
  command.clear()
  validation.value = '已应用合并结果，请核对表单后保存'
}
const recordError = ref('')
const switchNotice = ref('')
const recordRead = shallowRef<AbortController | null>(null)
function cancelRecordRead() {
  recordRead.value?.abort()
  recordRead.value = null
}
function replaceRecordQuery(id: string | undefined) {
  void router.replace({ query: { ...route.query, record_id: id }, hash: route.hash })
}
function retainEditor() {
  cancelRecordRead()
  // 学院与教师共用一个页面，学院 ID 不能用作教师详情链接。
  replaceRecordQuery(original.value?.entity === props.section ? original.value.id : undefined)
}
function keepDraft() {
  if (!recordRead.value) return
  retainEditor()
  switchNotice.value = '已取消切换，当前修改已保留。'
}
function recordFailed(message: string) {
  if (!editor.value) {
    recordError.value = message
    return
  }
  retainEditor()
  validation.value = '未能切换记录。' + message
}
async function openRouteRecord() {
  cancelRecordRead()
  const target = routeRecord.value
  recordError.value = ''
  if (target === undefined || (editor.value === props.section && original.value?.id === target))
    return
  switchNotice.value = ''
  let id: string
  try {
    id = resourceId(target)
  } catch {
    recordFailed('记录标识无效，请返回列表选择记录。')
    return
  }
  const current = new AbortController()
  recordRead.value = current
  await workspace.run(
    (signal) => client.detail(props.section, id, AbortSignal.any([signal, current.signal])),
    (row) => {
      if (current.signal.aborted || routeRecord.value !== target) return
      recordRead.value = null
      edit(row.entity, row)
    },
    (cause) => {
      if (!current.signal.aborted && routeRecord.value === target)
        recordFailed(learningMessage(cause))
    },
    () => {
      if (recordRead.value === current) recordRead.value = null
    },
  )
}
onBeforeRouteUpdate(async (to, from) => {
  const target = to.query['record_id']
  if (
    target === undefined ||
    target === from.query['record_id'] ||
    target === original.value?.id ||
    !editor.value
  )
    return
  if (writing.value || pending.value) return false
  return (await editorDrawer.value?.closeForRoute()) === true
})
// 等字段值写入表单再取消切换，避免原生输入事件捕获阶段重新渲染旧值。
watch(form, keepDraft, { flush: 'sync' })
watch(routeRecord, openRouteRecord)
onMounted(() => {
  void references()
  void load()
  void openRouteRecord()
})
useAutomaticRefresh(
  () => load(true),
  () => workspace.allowed() && !busy.value && !editor.value && !pending.value,
)
</script>
<template>
  <main class="experience-page study-admin-page" :aria-label="titles[section]">
    <WorkspaceHeading :title="titles[section]" :description="descriptions[section]"
      ><button
        v-if="section !== 'teachers'"
        type="button"
        class="business-primary"
        @click="edit(section)"
      >
        {{ section === 'courses' ? '新增课程' : '新建' + catalogNames[section] }}
      </button></WorkspaceHeading
    >
    <FloatingNotice v-if="notice" :message="notice" tone="success" />
    <FloatingNotice
      v-if="feedback.feedback.message"
      :message="feedback.feedback.message"
      :tone="feedback.feedback.tone"
      :revision="feedback.feedback.revision"
    />
    <p v-if="referenceError" role="alert">
      {{ referenceError }} <AutomaticRead @read="references" />
    </p>
    <p v-if="recordError" role="alert">
      {{ recordError }} <AutomaticRead @read="openRouteRecord" />
    </p>
    <div :class="{ 'learning-directory': section === 'teachers' }">
      <section v-if="section === 'teachers'" class="experience-panel" aria-label="学院名录">
        <div class="learning-heading">
          <h2>学院名录</h2>
          <button type="button" @click="edit('colleges')">新建学院</button>
        </div>
        <div class="college-list">
          <button
            class="college-select"
            :aria-pressed="!filters.college_id"
            @click="selectCollege('')"
          >
            全部学院
          </button>
          <div v-for="c in colleges" :key="c.id">
            <button
              class="college-select"
              :aria-pressed="filters.college_id === c.id"
              @click="selectCollege(c.id)"
            >
              {{ c.name }}{{ c.enabled ? '' : '（停用）' }}</button
            ><button
              class="table-action"
              :aria-label="'编辑学院 ' + c.name"
              @click="edit('colleges', c)"
            >
              编辑
            </button>
          </div>
        </div>
      </section>
      <section class="experience-panel" aria-label="列表与筛选">
        <div v-if="section === 'teachers'" class="learning-heading">
          <h2>{{ selectedCollege?.name ?? '全部学院' }} · 教师</h2>
          <button
            class="business-primary"
            :disabled="selectedCollege?.enabled === false"
            @click="edit('teachers')"
          >
            新建教师
          </button>
        </div>
        <form
          class="experience-filters"
          :class="{ 'course-search-filters': section === 'courses' }"
          @input="automatic.input"
          @change="automatic.change"
          @compositionstart="automatic.start"
          @compositionend="automatic.end"
          @submit.prevent="manualSearch(search)"
        >
          <label
            >{{
              section === 'teachers'
                ? '教师姓名'
                : section === 'courses'
                  ? '课程或教师关键词'
                  : '关键词'
            }}<input
              v-model="filters.q"
              :placeholder="section === 'teachers' ? '输入教师姓名' : '输入名称查询'"
          /></label>
          <template v-if="section === 'courses'">
            <label>
              <select
                v-model="filters.type"
                aria-label="课程类型"
                @change="filters.type !== 'general_elective' && (filters.credit_category = '')"
              >
                <option value="">全部课程类型</option>
                <option v-for="(label, key) in courseTypes" :key="key" :value="key">
                  {{ label }}
                </option>
              </select></label
            >
            <label>
              <select
                v-model="filters.credit_category"
                aria-label="通选课学分类别"
                @change="filters.credit_category && (filters.type = 'general_elective')"
              >
                <option value="">全部类别</option>
                <option v-for="(label, key) in creditCategories" :key="key" :value="key">
                  {{ label }}
                </option>
              </select></label
            >
            <label>
              <select v-model="filters.teacher_id" aria-label="开课教师">
                <option value="">全部教师</option>
                <option v-for="t in teacherOptions" :key="t.id" :value="t.id">{{ t.text }}</option>
              </select></label
            >
            <div class="course-filter-credits">
              <LearningCreditSelect
                :key="filterReset"
                v-model="filters.credits"
                empty-label="不限学分"
              />
              <button type="button" @click="manualSearch(reset)">清空筛选</button>
            </div>
          </template>
          <label v-if="section === 'offerings'"
            >课程<select v-model="filters.course_id" @change.stop="changeCourseFilter">
              <option value="">全部课程</option>
              <option v-for="c in courseOptions" :key="c.id" :value="c.id">{{ c.text }}</option>
            </select></label
          >
          <button v-if="section === 'courses'" type="submit" class="business-primary">查询</button
          ><button v-if="section !== 'courses'" type="button" @click="manualSearch(reset)">
            清除筛选
          </button>
        </form>
        <div class="study-result">
          <h2>
            {{
              section === 'teachers' ? '教师列表' : section === 'courses' ? '课程目录' : '查询结果'
            }}
          </h2>
          <small v-if="!busy && !listError"
            >共 {{ total }} {{ section === 'courses' ? '门' : '条' }}</small
          >
        </div>
        <p v-if="listError" role="alert">{{ listError }}</p>
        <p v-else-if="busy && !rows.length" role="status">正在查询…</p>
        <p v-else-if="!rows.length" class="experience-empty">
          暂无符合条件的{{ catalogNames[section] }}
        </p>
        <div v-else class="business-table" tabindex="0">
          <table>
            <thead>
              <tr>
                <th>
                  {{
                    section === 'offerings'
                      ? '课程 / 教师'
                      : section === 'teachers'
                        ? '教师姓名'
                        : '课程名称'
                  }}
                </th>
                <th v-if="section !== 'offerings'">
                  {{ section === 'teachers' ? '所属学院' : '课程类型' }}
                </th>
                <th v-if="section === 'courses'">学分</th>
                <template v-if="section === 'offerings'"
                  ><th>平时 / 考试 / 论文 / 实验</th>
                  <th>课室 / 实验</th></template
                >
                <th v-else>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in rows" :key="row.id">
                <template v-if="row.entity === 'offerings'">
                  <td>
                    <strong>{{ row.course_name }}</strong
                    ><span v-if="!row.enabled" class="study-status">停用</span
                    ><small>{{ row.teacher_name }} · {{ row.college_name }}</small>
                  </td>
                  <td>
                    <template v-if="row.grading">{{
                      [row.grading.regular, row.grading.exam, row.grading.paper, row.grading.lab]
                        .map((n) => n + '%')
                        .join(' / ')
                    }}</template
                    ><span v-else class="study-status wait">计分待补充</span>
                  </td>
                  <td>
                    {{ row.classroom_weeks === null ? '待补充' : row.classroom_weeks + ' 周' }} /
                    {{ row.lab_weeks === null ? '待补充' : row.lab_weeks + ' 周' }}
                  </td> </template
                ><template v-else>
                  <td>
                    <strong>{{ row.name }}</strong>
                  </td>
                  <td>
                    {{
                      row.entity === 'teachers'
                        ? row.college_name
                        : row.entity === 'courses'
                          ? courseTypes[row.type]
                          : ''
                    }}
                  </td>
                  <td v-if="row.entity === 'courses'">{{ creditLabel(row) }}</td>
                  <td>
                    <span class="study-status" :class="{ on: row.enabled }">{{
                      row.enabled ? '启用' : '停用'
                    }}</span>
                  </td>
                </template>
                <td class="study-actions">
                  <button
                    v-if="row.entity === 'courses'"
                    @click="
                      router.push({ path: '/learning/offerings', query: { course_id: row.id } })
                    "
                  >
                    管理开课</button
                  ><button @click="edit(row.entity, row)">编辑</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          :page="page"
          :total="total"
          :page-size="size"
          :disabled="busy"
          @turn="turn"
          @resize="resize"
        />
      </section>
    </div>
    <WorkspaceDrawer
      ref="editorDrawer"
      :key="original?.id ?? editor ?? 'catalog'"
      presentation="dialog"
      centered
      :open="!!editor"
      :title="
        (original ? '编辑' : editor === 'courses' ? '新增' : '新建') +
        (editor ? catalogNames[editor] : '')
      "
      :busy="writing || !!pending"
      @close="close"
    >
      <form
        v-if="editor"
        id="learning-catalog-form"
        class="learning-form"
        @compositionstart="keepDraft"
        @change="keepDraft"
        @submit.prevent="save"
      >
        <p v-if="recordRead" role="status">正在切换记录，继续编辑将取消切换。</p>
        <p v-else-if="switchNotice" role="status">{{ switchNotice }}</p>
        <p v-if="original" class="study-hint">记录标识 {{ original.id }}</p>
        <p v-if="referenceProblem" role="status">
          {{ referenceProblem }}
          <AutomaticRead
            v-if="!referenceBusy"
            :disabled="writing || !!pending"
            @read="references"
          />
        </p>
        <fieldset :disabled="writing || !!pending || conflict">
          <label v-if="editor !== 'offerings'"
            >{{ editor === 'teachers' ? '教师姓名' : catalogNames[editor] + '名称'
            }}<input
              v-model="form.name"
              :placeholder="
                editor === 'teachers'
                  ? '输入教师全名'
                  : editor === 'courses'
                    ? '输入课程全称'
                    : undefined
              "
              required
          /></label>
          <template v-if="editor === 'courses'">
            <div class="learning-pair">
              <label
                >课程类型<select
                  v-model="form.type"
                  @change="form.type !== 'general_elective' && (form.credit_category = '')"
                >
                  <option v-for="(label, key) in courseTypes" :key="key" :value="key">
                    {{ label }}
                  </option>
                </select></label
              >
              <LearningCreditSelect
                v-model="form.credits"
                caption="学分（选填）"
                :original="original?.entity === 'courses' ? original.credits : null"
                :empty-label="
                  original?.entity === 'courses' && original.credits != null
                    ? '清空学分'
                    : '暂不填写'
                "
              />
            </div>
            <label v-if="form.type === 'general_elective'"
              >通选课学分类别（选填）<select v-model="form.credit_category">
                <option value="">待补充</option>
                <option v-for="(label, key) in creditCategories" :key="key" :value="key">
                  {{ label }}
                </option>
              </select></label
            >
            <p
              v-else-if="original?.entity === 'courses' && original.credit_category"
              class="study-hint"
            >
              保存后清除原通选类别，学分仍按本次填写的值保留。
            </p>
          </template>
          <label v-if="editor === 'teachers'"
            >所属学院<select
              v-model="form.college_id"
              :class="{ 'selected-college': !!form.college_id }"
              required
            >
              <option value="" disabled>请选择学院</option>
              <option
                v-if="form.college_id && !colleges.some((c) => c.id === form.college_id)"
                :value="form.college_id"
                disabled
              >
                原学院 · {{ form.college_id }}
              </option>
              <option
                v-for="c in colleges.filter((c) => c.enabled || c.id === form.college_id)"
                :key="c.id"
                :value="c.id"
                :disabled="!c.enabled"
              >
                {{ c.name }}{{ c.enabled ? '' : '（停用）' }}
              </option>
            </select></label
          >
          <template v-if="editor === 'offerings'"
            ><p v-if="original" class="study-hint">
              开课归属已固定。若更换课程或教师，请新建开课，以保留原资料与评价的归属。
            </p>
            <div class="learning-pair">
              <label
                >所属课程<select v-model="form.course_id" required :disabled="!!original">
                  <option value="" disabled>请选择课程</option>
                  <option
                    v-if="form.course_id && !courses.some((item) => item.id === form.course_id)"
                    :value="form.course_id"
                    disabled
                  >
                    原课程 · {{ form.course_id }}
                  </option>
                  <option
                    v-for="c in courseOptions.filter((c) => c.enabled || c.id === form.course_id)"
                    :key="c.id"
                    :value="c.id"
                    :disabled="!c.enabled"
                  >
                    {{ c.text }}{{ c.enabled ? '' : '（停用）' }}
                  </option>
                </select></label
              >
              <label
                >开课教师<select v-model="form.teacher_id" required :disabled="!!original">
                  <option value="" disabled>请选择教师</option>
                  <option
                    v-if="form.teacher_id && !teachers.some((item) => item.id === form.teacher_id)"
                    :value="form.teacher_id"
                    disabled
                  >
                    原教师 · {{ form.teacher_id }}
                  </option>
                  <option
                    v-for="t in teacherOptions.filter((t) => t.enabled || t.id === form.teacher_id)"
                    :key="t.id"
                    :value="t.id"
                    :disabled="!t.enabled"
                  >
                    {{ t.text }}{{ t.enabled ? '' : '（停用）' }}
                  </option>
                </select></label
              >
            </div>
            <div class="learning-pair">
              <label
                >课室周数<input
                  v-model="form.classroom_weeks"
                  type="text"
                  inputmode="numeric"
                  placeholder="待补充" /></label
              ><label
                >实验周数<input
                  v-model="form.lab_weeks"
                  type="text"
                  inputmode="numeric"
                  placeholder="待补充"
              /></label>
            </div>
            <fieldset class="study-score">
              <legend>计分占比</legend>
              <label
                >计分方式<select v-model="form.known">
                  <option :value="false">待补充</option>
                  <option :value="true">已知占比</option>
                </select></label
              >
              <template v-if="form.known"
                ><div class="study-scores">
                  <label v-for="(label, key) in gradingFields" :key="key"
                    >{{ label }}（%）<input
                      v-model="form[key]"
                      required
                      type="text"
                      inputmode="numeric"
                  /></label>
                </div>
                <p :class="gradeTotal === 100 ? 'score-valid' : 'score-invalid'">
                  计分合计 {{ gradeTotal }}%（须为 100%）
                </p></template
              >
              <p v-if="!form.known" class="study-hint">学生端显示“计分待补充”。</p>
            </fieldset>
          </template>
          <label
            >状态<select v-model="form.enabled">
              <option :value="true">启用</option>
              <option :value="false">停用</option>
            </select></label
          >
        </fieldset>
        <p v-if="validation || commandError" role="alert">{{ validation || commandError }}</p>
        <div v-if="blockers">
          <p>共有 {{ blockers.total }} 条关联记录需要处理。</p>
          <ul>
            <li v-for="item in blockers.items" :key="`${item.kind}:${item.id}`">
              <RouterLink
                :to="{
                  path: item.kind === 'resources' ? '/resources' : `/learning/${item.kind}`,
                  query: { record_id: item.id },
                }"
              >
                {{ blockerNames[item.kind] }} · {{ item.name }}
              </RouterLink>
            </li>
          </ul>
          <p v-if="blockers.items.length < blockers.total">
            处理以上记录后，可再次停用查看其余关联。
          </p>
        </div>
        <template v-if="conflict"
          ><AutomaticRead v-if="!latest && validation" @read="readLatest" />
          <div v-if="latest && merged">
            <p>服务器版本 {{ latest.version }}</p>
            <LearningConflictFields v-model="choices" :conflicts="merged.conflicts" />
            <button type="button" :disabled="unresolved" @click="useLatest">应用合并结果</button>
          </div></template
        >
      </form>
      <template #footer="{ close: closeDialog }"
        ><div class="drawer-actions">
          <button type="button" :disabled="writing || !!pending" @click="closeDialog">取消</button>
          <button
            v-if="pending && !writing"
            class="business-primary"
            type="button"
            @click="command.retry"
          >
            原样重试
          </button>
          <button
            v-else
            type="submit"
            form="learning-catalog-form"
            class="business-primary"
            :disabled="!!recordRead || writing || conflict || referenceBusy || !!referenceProblem"
          >
            保存
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
.learning-directory {
  display: grid;
  grid-template-columns: minmax(230px, 1fr) minmax(0, 3fr);
  gap: 18px;
  align-items: start;
}
.learning-heading,
.college-list > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.learning-heading {
  margin-bottom: 16px;
}
.learning-heading h2 {
  margin: 0;
}
.college-list,
.learning-form,
.learning-form fieldset {
  display: grid;
  gap: 12px;
}
.college-list button:first-child {
  flex: 1;
  text-align: left;
}
.college-list button[aria-pressed='true'] {
  color: var(--accent-color);
  background: var(--selected-surface);
}
.learning-form fieldset {
  border: 0;
  padding: 0;
  min-width: 0;
}
.learning-form label {
  display: grid;
  gap: 5px;
}
.learning-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.experience-filters {
  margin-bottom: 18px;
}
.business-table {
  overflow: auto;
}
@media (max-width: 900px) {
  .learning-directory {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
