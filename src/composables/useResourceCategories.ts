import { confirmDiscardChanges } from '@/components/confirmDiscardChanges'
import { computed, onMounted, reactive, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { useAdminStore } from '@/stores/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { useResourceEditMerge } from './useResourceEditMerge'
import { categoryDraft, mergeCategoryDraft } from '@/utils/resource-form'
import { useAdminWorkspace } from './useAdminWorkspace'
import {
  createResourcesClient,
  normalizeResourceText,
  ResourceApiError,
  resourceErrorMessage,
} from '@/services/resources'
import { resourceRoles } from '@/types/resources'
import type { AdminResourceCategory, CategoryInput } from '@/types/resources'
const blank = (): CategoryInput => ({ name: '', sort_order: 0, enabled: true })
type Pending = { key: string; id: string | null; input: CategoryInput; version: number }
export function useResourceCategories() {
  const pageSize = ref(10)
  const inlineAction = ref(false)
  const enabled = ref(''),
    submitted = ref(''),
    items = ref<AdminResourceCategory[]>([])
  const cursor = ref<string | null>(null),
    next = ref<string | null>(null),
    history = ref<(string | null)[]>([])
  const busy = ref(false),
    loading = ref(false),
    writing = ref(false),
    error = ref(''),
    detailError = ref(''),
    notice = ref('')
  const selected = ref(''),
    detail = ref<AdminResourceCategory | null>(null),
    form = reactive(blank()),
    conflict = ref(false),
    pending = ref<Pending | null>(null)
  const editMerge = useResourceEditMerge<AdminResourceCategory, CategoryInput>(
    (original, latest, choices) => mergeCategoryDraft(original, form, latest, choices),
    (draft) => Object.assign(form, draft),
  )
  let listRequest = new AbortController(),
    detailRequest = new AbortController()
  const workspace = useAdminWorkspace(clear, resourceRoles),
    client = createResourcesClient(useAdminStore().session?.token ?? '', workspace.allowed)
  const formDirty = computed(
    () =>
      !!selected.value &&
      JSON.stringify(form) !== JSON.stringify(detail.value ? categoryDraft(detail.value) : blank()),
  )
  const dirty = computed(() => enabled.value !== submitted.value)
  function resetDetail() {
    detailRequest.abort()
    selected.value = ''
    inlineAction.value = false
    detail.value = null
    editMerge.start(null)
    Object.assign(form, blank())
    loading.value = false
    writing.value = false
    pending.value = null
    detailError.value = ''
    conflict.value = false
  }
  function clear() {
    listRequest.abort()
    pageNumber.value = 1
    total.value = null
    resetDetail()
    items.value = []
    next.value = null
    cursor.value = null
    history.value = []
    enabled.value = ''
    submitted.value = ''
    busy.value = false
    error.value = ''
    notice.value = ''
  }
  async function canLeave() {
    if (pending.value) {
      detailError.value ||= '请先核实这次分类修改。'
      return false
    }
    return (
      !writing.value &&
      (!formDirty.value || (await confirmDiscardChanges('离开将放弃尚未保存的分类修改。')))
    )
  }
  function close() {
    if (!writing.value && !pending.value) resetDetail()
  }
  onBeforeRouteLeave(canLeave)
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
    error.value = ''
    if (!automatic) {
      items.value = []
      next.value = null
    }
    await workspace.run(
      (signal) =>
        client.categories(
          submitted.value === '' ? null : submitted.value === 'true',
          cursor.value,
          AbortSignal.any([signal, request.signal]),
          pageSize.value,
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
    submitted.value = enabled.value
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
  async function read(id: string, preserve = false) {
    detailRequest.abort()
    const hasBaseline = editMerge.hasOriginal.value
    const request = new AbortController()
    detailRequest = request
    loading.value = true
    detail.value = null
    detailError.value = ''
    await workspace.run(
      (signal) => client.category(id, AbortSignal.any([signal, request.signal])),
      (result) => {
        if (!request.signal.aborted) {
          detail.value = result
          conflict.value = false
          if (preserve && hasBaseline) editMerge.reread(result)
          else {
            editMerge.start(result)
            Object.assign(form, categoryDraft(result))
          }
        }
      },
      (cause) => {
        if (!request.signal.aborted) {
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
  async function create() {
    if (!(await canLeave())) return
    resetDetail()
    selected.value = 'new'
  }
  async function refresh() {
    if (!pending.value && selected.value !== 'new' && selected.value)
      await read(selected.value, true)
  }
  async function runPending() {
    const command = pending.value
    if (!command || writing.value) return
    writing.value = true
    detailError.value = ''
    notice.value = ''
    await workspace.run(
      (signal) =>
        command.id
          ? client.updateCategory(
              command.id,
              { ...command.input, expected_version: command.version },
              command.key,
              signal,
            )
          : client.createCategory(command.input, command.key, signal),
      async (result) => {
        pending.value = null
        selected.value = result.id
        detail.value = result
        await read(result.id)
        if (!workspace.allowed()) return
        const failed = !!detailError.value || !detail.value
        cursor.value = null
        history.value = []
        await load()
        if (workspace.allowed())
          notice.value =
            failed || error.value
              ? '操作已成功，刷新失败，请重新读取核对；无需重复提交'
              : '分类已保存，当前状态已刷新'
      },
      (cause) => {
        detailError.value = resourceErrorMessage(cause)
        if (
          cause instanceof ResourceApiError &&
          cause.status < 500 &&
          ![408, 429].includes(cause.status)
        ) {
          pending.value = null
          if (
            command.id &&
            ['VERSION_CONFLICT', 'STATE_CONFLICT', 'IDEMPOTENCY_CONFLICT'].includes(cause.errorCode)
          )
            conflict.value = true
          if (cause.status === 404) {
            resetDetail()
            error.value = resourceErrorMessage(cause)
          }
        }
        if (pending.value === command)
          detailError.value = describeUnconfirmedOperation(cause, '修改资料分类')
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
  async function toggleState(item: AdminResourceCategory) {
    if (writing.value || pending.value || selected.value || !workspace.allowed()) return
    if (item.enabled && !globalThis.confirm(`停用“${item.name}”？存在资料引用时不能停用。`)) return
    inlineAction.value = true
    selected.value = item.id
    detail.value = item
    pending.value = {
      id: item.id,
      version: item.version,
      input: { name: item.name, sort_order: item.sort_order, enabled: !item.enabled },
      key: crypto.randomUUID(),
    }
    await runPending()
  }
  async function save() {
    if (
      writing.value ||
      pending.value ||
      conflict.value ||
      editMerge.fields.value.length ||
      (selected.value !== 'new' && !detail.value)
    )
      return
    try {
      const input = {
        name: normalizeResourceText('name', form.name),
        sort_order: form.sort_order,
        enabled: form.enabled,
      }
      if (!Number.isInteger(input.sort_order) || input.sort_order < 0 || input.sort_order > 9999) {
        detailError.value = '排序应为 0 至 9999 的整数'
        return
      }
      if (
        detail.value &&
        !window.confirm('改名会同步影响引用资料的分类名称；有资料引用时不能停用。确认保存？')
      )
        return
      pending.value = {
        id: detail.value?.id ?? null,
        version: detail.value?.version ?? 1,
        input,
        key: crypto.randomUUID(),
      }
    } catch (cause) {
      detailError.value = resourceErrorMessage(cause)
      return
    }
    await runPending()
  }
  onMounted(() => {
    void search()
  })
  return {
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
    reloadPage: () => load(true),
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
  }
}
