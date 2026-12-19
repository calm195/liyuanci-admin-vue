import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRoute, useRouter } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { useResourceEditMerge } from './useResourceEditMerge'
import {
  localResourceDraft,
  mergeResourceDraft,
  resourceDraft,
  type ResourceDraft,
  type UploadCommand,
} from '@/utils/resource-form'
import { useAdminWorkspace } from './useAdminWorkspace'
import {
  createResourcesClient,
  resourceId,
  normalizeResourceFilters,
  normalizeResourceInput,
  normalizeResourceText,
  ResourceApiError,
  resourceErrorMessage,
  resourceUploadFileError,
} from '@/services/resources'
import { resourceRoles } from '@/types/resources'
import type {
  AdminResourceCategory,
  ResourceDetail,
  ResourceFile,
  ResourceFilters,
  ResourceInput,
  ResourceSummary,
} from '@/types/resources'

const defaults = (): ResourceFilters => ({ q: '', category_id: '', status: '', limit: 10 })
const blank = (): ResourceInput => ({
  title: '',
  category_id: '',
  description: '',
  download_url: '',
  extraction_code: null,
  file_id: '',
  course_id: null,
  offering_id: null,
  kind: null,
})
type Pending =
  | { key: string; kind: 'create'; input: ResourceInput }
  | { key: string; kind: 'update'; id: string; input: ResourceInput & { expected_version: number } }
  | { key: string; kind: 'publish'; id: string; version: number }
  | { key: string; kind: 'offline'; id: string; version: number; reason: string; edit: boolean }
export function useResources() {
  const route = useRoute(),
    router = useRouter()
  const filters = reactive(defaults()),
    submitted = ref(defaults())
  const items = ref<ResourceSummary[]>([]),
    categories = ref<AdminResourceCategory[]>([])
  const cursor = ref<string | null>(null),
    next = ref<string | null>(null),
    history = ref<(string | null)[]>([])
  const error = ref(''),
    categoryError = ref(''),
    notice = ref(''),
    detailError = ref('')
  const busy = ref(false),
    loading = ref(false),
    writing = ref(false),
    categoriesBusy = ref(false)
  const selected = ref(''),
    detail = ref<ResourceDetail | null>(null)
  const mode = ref<'detail' | 'create' | 'edit' | 'offline'>('detail'),
    afterOfflineEdit = ref(false)
  const source = ref<'file' | 'link'>('file')
  const uploadedFile = ref<ResourceFile | null>(null)
  const uploadPending = ref<UploadCommand | null>(null)
  const bindingRevision = ref(0)
  const form = reactive(blank()),
    reason = ref(''),
    conflict = ref(false),
    pending = ref<Pending | null>(null)
  const editMerge = useResourceEditMerge<ResourceDetail, ResourceDraft>(
    (original, latest, choices) =>
      mergeResourceDraft(
        original,
        localResourceDraft(form, source.value, uploadedFile.value, uploadPending.value),
        latest,
        choices,
        categories.value,
      ),
    writeDraft,
  )
  function writeDraft(draft: ResourceDraft) {
    if (
      form.course_id !== draft.binding.course_id ||
      form.offering_id !== draft.binding.offering_id
    )
      bindingRevision.value++
    const file = draft.source.kind === 'file' ? draft.source.file : null
    Object.assign(form, draft.binding, {
      title: draft.title,
      description: draft.description,
      file_id: file?.id ?? '',
      download_url: draft.source.kind === 'link' ? draft.source.url : '',
      extraction_code: draft.source.kind === 'link' ? draft.source.code : null,
    })
    source.value = draft.source.kind
    uploadedFile.value = file
    uploadPending.value = draft.source.kind === 'file' ? draft.source.pending : null
  }
  let listRequest = new AbortController(),
    detailRequest = new AbortController(),
    categoryRequest = new AbortController()
  const workspace = useAdminWorkspace(clear, resourceRoles)
  const client = createResourcesClient(useAdminStore().session?.token ?? '', workspace.allowed)
  const inlineAction = ref(false)
  const dirty = computed(() => JSON.stringify(filters) !== JSON.stringify(submitted.value))
  const hasDraft = computed(() => !!selected.value && mode.value !== 'detail')
  function resetDetail() {
    detailRequest.abort()
    selected.value = ''
    editMerge.start(null)
    inlineAction.value = false
    detail.value = null
    detailError.value = ''
    mode.value = 'detail'
    conflict.value = false
    pending.value = null
    loading.value = false
    writing.value = false
    reason.value = ''
    source.value = 'file'
    uploadedFile.value = null
    uploadPending.value = null
    Object.assign(form, blank())
  }
  function clear() {
    listRequest.abort()
    categoryRequest.abort()
    resetDetail()
    items.value = []
    categories.value = []
    next.value = null
    history.value = []
    cursor.value = null
    busy.value = false
    categoriesBusy.value = false
    error.value = ''
    categoryError.value = ''
    notice.value = ''
    Object.assign(filters, defaults())
    submitted.value = defaults()
  }
  async function canLeave() {
    if (pending.value || (uploadPending.value?.key && writing.value)) {
      detailError.value ||= '请先核实本次资料操作。'
      return false
    }
    return (
      !writing.value &&
      (!hasDraft.value ||
        (await confirmDiscardChanges('放弃尚未保存的输入？已下架的资料仍保持下架。')))
    )
  }
  async function close(confirmed: unknown = false) {
    if (confirmed === true ? !writing.value && !pending.value : await canLeave()) {
      if (route.query['record_id'] === selected.value)
        void router.replace({ query: { ...route.query, record_id: undefined } })
      resetDetail()
    }
  }
  onBeforeRouteLeave(canLeave)
  onBeforeRouteUpdate(async (to, from) => {
    if (to.query['record_id'] === from.query['record_id']) return
    if (!(await canLeave())) return false
    resetDetail()
  })
  const pageNumber = ref(1)
  const total = ref<number | null>(null)
  function turn(target: number) {
    if (busy.value || target === pageNumber.value) return
    pageNumber.value = target
    return load()
  }
  async function load(automatic = false) {
    listRequest.abort()
    const request = new AbortController()
    listRequest = request
    busy.value = true
    if (!automatic) {
      items.value = []
      next.value = null
    }
    error.value = ''
    await workspace.run(
      (signal) =>
        client.list(
          submitted.value,
          cursor.value,
          AbortSignal.any([signal, request.signal]),
          cursor.value === null ? pageNumber.value : undefined,
        ),
      (result) => {
        if (!request.signal.aborted) {
          items.value = [...new Map(result.items.map((item) => [item.id, item])).values()]
          next.value = result.next_cursor
          total.value = result.total ?? null
          pageNumber.value = result.page ?? history.value.length + 1
        }
      },
      (cause) => {
        if (!request.signal.aborted) error.value = resourceErrorMessage(cause)
      },
      () => {
        if (!request.signal.aborted) busy.value = false
      },
    )
  }
  async function search() {
    try {
      submitted.value = normalizeResourceFilters(filters)
      Object.assign(filters, submitted.value)
    } catch (cause) {
      error.value = resourceErrorMessage(cause)
      return
    }
    cursor.value = null
    history.value = []
    pageNumber.value = 1
    await load()
  }
  async function page(forward: boolean) {
    if (busy.value || dirty.value) return
    if (forward) {
      if (!next.value) return
      history.value.push(cursor.value)
      cursor.value = next.value
    } else {
      if (!history.value.length) return
      cursor.value = history.value.pop() ?? null
    }
    await load()
  }
  async function loadCategories() {
    categoryRequest.abort()
    const request = new AbortController()
    categoryRequest = request
    categoriesBusy.value = true
    categoryError.value = ''
    categories.value = []
    await workspace.run(
      async (signal) => {
        const all = new Map<string, AdminResourceCategory>(),
          seen = new Set<string>()
        let pageCursor: string | null = null
        do {
          const result = await client.categories(
            true,
            pageCursor,
            AbortSignal.any([signal, request.signal]),
          )
          for (const item of result.items) all.set(item.id, item)
          pageCursor = result.next_cursor
          if (pageCursor && seen.has(pageCursor)) throw new Error('分类分页异常')
          if (pageCursor) seen.add(pageCursor)
        } while (pageCursor)
        return [...all.values()]
      },
      (result) => {
        if (!request.signal.aborted) categories.value = result
      },
      (cause) => {
        if (!request.signal.aborted) categoryError.value = resourceErrorMessage(cause)
      },
      () => {
        if (!request.signal.aborted) categoriesBusy.value = false
      },
    )
  }
  async function read(id: string, keepInput = false, background = false) {
    detailRequest.abort()
    const request = new AbortController()
    detailRequest = request
    loading.value = true
    detailError.value = ''
    if (!background) detail.value = null
    const startedMode = mode.value
    const current = () =>
      !request.signal.aborted &&
      (!background || (selected.value === id && mode.value === startedMode && !inlineAction.value))
    await workspace.run(
      (signal) => client.detail(id, AbortSignal.any([signal, request.signal])),
      (result) => {
        if (current()) {
          detail.value = result
          conflict.value = false
          if (keepInput) editMerge.reread(result)
          else mode.value = 'detail'
          if (keepInput && result.status === 'published')
            detailError.value = '资料已上架，当前输入不能保存；请重新核对并执行下架后编辑'
        }
      },
      (cause) => {
        if (current()) {
          if (cause instanceof ResourceApiError && cause.status === 404) {
            resetDetail()
            items.value = items.value.filter((item) => item.id !== id)
            error.value = resourceErrorMessage(cause)
          } else detailError.value = resourceErrorMessage(cause)
        }
      },
      () => {
        if (!request.signal.aborted) loading.value = false
      },
    )
  }
  async function open(id: string) {
    if (!(await canLeave())) return
    resetDetail()
    selected.value = id
    await read(id)
  }
  async function openLinkedRecord() {
    const target = route.query['record_id']
    if (target === undefined) return
    let id: string
    try {
      id = resourceId(target)
    } catch {
      error.value = '资料标识无效，请返回列表选择资料。'
      return
    }
    resetDetail()
    selected.value = id
    await read(id)
  }
  watch(() => route.query['record_id'], openLinkedRecord)
  async function inlineStatus({ id, version }: ResourceSummary, action: 'publish' | 'offline') {
    if (!(await canLeave()) || writing.value || pending.value) return
    resetDetail()
    inlineAction.value = true
    selected.value = id
    error.value = ''
    const reading = read(id)
    const request = detailRequest
    await reading
    if (
      request.signal.aborted ||
      !workspace.allowed() ||
      selected.value !== id ||
      !inlineAction.value
    )
      return
    if (!detail.value?.allowed_actions.includes(action)) {
      error.value = detailError.value || '资料状态已变化，请刷新列表后重新核对可用操作'
      resetDetail()
      return
    }
    if (detail.value.version !== version) {
      inlineAction.value = false
      detailError.value = '资料版本已变化，请核对最新内容和状态后重新操作。'
      return
    }
    if (action === 'publish') {
      await publish()
      if (!pending.value) resetDetail()
    } else offline(false)
  }
  async function create() {
    if (!(await canLeave())) return
    resetDetail()
    selected.value = 'new'
    mode.value = 'create'
  }
  function edit() {
    if (!detail.value?.allowed_actions.includes('update') || pending.value) return
    editMerge.start(detail.value)
    writeDraft(resourceDraft(detail.value))
    mode.value = 'edit'
    conflict.value = false
    detailError.value = ''
  }
  function offline(editAfter: boolean) {
    if (!detail.value?.allowed_actions.includes('offline') || pending.value) return
    mode.value = 'offline'
    reason.value = ''
    afterOfflineEdit.value = editAfter
  }
  async function cancelEditing() {
    if (writing.value || pending.value || !(await canLeave())) return
    Object.assign(form, blank())
    reason.value = ''
    mode.value = 'detail'
    conflict.value = false
  }
  function refreshDetail() {
    if (
      !selected.value ||
      selected.value === 'new' ||
      (mode.value !== 'detail' && mode.value !== 'edit') ||
      inlineAction.value
    )
      return
    return read(selected.value, mode.value === 'edit', true)
  }
  async function refresh() {
    if (pending.value || !selected.value || selected.value === 'new' || writing.value) return
    await read(selected.value, mode.value === 'edit')
  }
  async function runPending() {
    const command = pending.value
    if (!command || writing.value) return
    writing.value = true
    detailError.value = ''
    notice.value = ''
    await workspace.run(
      (signal) => {
        if (command.kind === 'create') return client.create(command.input, command.key, signal)
        if (command.kind === 'update')
          return client.update(command.id, command.input, command.key, signal)
        if (command.kind === 'publish')
          return client.publish(command.id, command.version, command.key, signal)
        return client.offline(command.id, command.version, command.reason, command.key, signal)
      },
      async (result) => {
        pending.value = null
        selected.value = result.id
        detail.value = result
        mode.value = 'detail'
        Object.assign(form, blank())
        reason.value = ''
        notice.value = '操作已成功，正在刷新当前资料'
        await read(result.id)
        if (!workspace.allowed()) return
        const refreshFailed = !!detailError.value || !detail.value
        if (!refreshFailed && command.kind === 'offline' && command.edit) edit()
        cursor.value = null
        history.value = []
        await load()
        if (workspace.allowed())
          notice.value =
            refreshFailed || error.value
              ? '操作已成功，刷新失败，请重新读取核对；无需重复提交'
              : '操作已成功，当前状态已刷新'
      },
      async (cause) => {
        detailError.value = resourceErrorMessage(cause)
        if (
          cause instanceof ResourceApiError &&
          cause.status < 500 &&
          ![408, 429].includes(cause.status)
        ) {
          pending.value = null
          if (cause.status === 409) {
            conflict.value = command.kind !== 'create'
            if (command.kind === 'create' && cause.errorCode === 'STATE_CONFLICT') {
              detailError.value = '资料关联的状态已变化，请核对可用分类、课程和来源后重新保存草稿'
              await loadCategories()
            }
          }
          if (cause.status === 404) {
            const id = selected.value
            resetDetail()
            items.value = items.value.filter((item) => item.id !== id)
            error.value = resourceErrorMessage(cause)
          }
        } else {
          const action = {
            create: '新建资料',
            update: '更新资料',
            publish: '上架资料',
            offline: '下架资料',
          }[command.kind]
          detailError.value = describeUnconfirmedOperation(cause, action)
        }
      },
      () => {
        writing.value = false
        if (inlineAction.value && !pending.value) {
          const failure = detailError.value
          resetDetail()
          if (failure) error.value = failure
        }
      },
    )
  }
  function selectFile(file: File) {
    if (writing.value || pending.value) return
    const failure = resourceUploadFileError(file)
    if (failure) {
      detailError.value = failure
      return
    }
    uploadPending.value = { file, key: crypto.randomUUID() }
    detailError.value = ''
  }
  async function upload() {
    const command = uploadPending.value
    if (!command || writing.value || pending.value) return
    writing.value = true
    detailError.value = ''
    await workspace.run(
      (signal) => client.upload(command.file, command.key, signal),
      (result) => {
        uploadedFile.value = result
        form.file_id = result.id
        form.download_url = ''
        form.extraction_code = null
        uploadPending.value = null
        notice.value = '文件已上传，请保存资料以完成绑定'
      },
      (cause) => {
        detailError.value = resourceErrorMessage(cause)
      },
      () => {
        writing.value = false
      },
    )
  }
  async function save() {
    if (
      pending.value ||
      writing.value ||
      conflict.value ||
      editMerge.fields.value.length ||
      (mode.value === 'edit' && !detail.value?.allowed_actions.includes('update'))
    )
      return
    try {
      if (source.value === 'file' && (!form.file_id || uploadPending.value)) {
        detailError.value = '请先完成资料文件上传，再保存资料'
        return
      }
      const category = categories.value.find((item) => item.id === form.category_id)
      if (mode.value === 'create' && !category?.enabled) {
        detailError.value = '请选择已启用的资料分类'
        return
      }
      const courseCategory = category?.is_course
      if (courseCategory && (!form.course_id || !form.kind)) {
        detailError.value = '请选择所属课程和资料用途'
        return
      }
      const draft = { ...form }
      if (source.value === 'file') {
        delete draft.download_url
        delete draft.extraction_code
      } else delete draft.file_id
      const input = normalizeResourceInput(draft)
      pending.value =
        mode.value === 'create'
          ? { kind: 'create', key: crypto.randomUUID(), input }
          : detail.value
            ? {
                kind: 'update',
                key: crypto.randomUUID(),
                id: detail.value.id,
                input: { ...input, expected_version: detail.value.version },
              }
            : null
    } catch (cause) {
      detailError.value = resourceErrorMessage(cause)
      return
    }
    await runPending()
  }
  async function publish() {
    if (
      !detail.value?.allowed_actions.includes('publish') ||
      pending.value ||
      writing.value ||
      !window.confirm('确认上架当前资料，向已认证学生展示？')
    )
      return
    pending.value = {
      kind: 'publish',
      key: crypto.randomUUID(),
      id: detail.value.id,
      version: detail.value.version,
    }
    await runPending()
  }
  async function confirmOffline() {
    if (!detail.value?.allowed_actions.includes('offline') || pending.value || writing.value) return
    try {
      pending.value = {
        kind: 'offline',
        key: crypto.randomUUID(),
        id: detail.value.id,
        version: detail.value.version,
        reason: normalizeResourceText('reason', reason.value),
        edit: afterOfflineEdit.value,
      }
    } catch (cause) {
      detailError.value = resourceErrorMessage(cause)
      return
    }
    await runPending()
  }
  onMounted(() => {
    const initialCategory = route.query['category_id']
    if (initialCategory !== undefined) {
      try {
        filters.category_id = resourceId(initialCategory)
      } catch (cause) {
        error.value = resourceErrorMessage(cause)
        void loadCategories()
        return
      }
    }
    void search()
    void loadCategories()
    void openLinkedRecord()
  })
  return {
    filters,
    inlineAction,
    inlineStatus,
    items,
    categories,
    next,
    history,
    busy,
    loading,
    writing,
    categoriesBusy,
    error,
    categoryError,
    detailError,
    notice,
    selected,
    detail,
    mode,
    form,
    source,
    uploadedFile,
    uploadPending,
    selectFile,
    upload,
    reason,
    conflict,
    editMerge,
    bindingRevision,
    pending,
    dirty,
    workspace,
    search,
    reloadPage: () => load(true),
    page,
    pageNumber,
    total,
    turn,
    open,
    create,
    close,
    edit,
    offline,
    refresh,
    refreshDetail,
    save,
    publish,
    confirmOffline,
    runPending,
    loadCategories,
    cancelEditing,
  }
}
