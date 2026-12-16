import { useCursorProgress } from './useCursorProgress'
import { computed, onMounted, ref } from 'vue'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { createWhispersClient } from '@/services/whispers'
import { parseReasonCommand, parseCrisisCommand } from '@/services/whispers/parsers'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useAdminStore } from '@/stores/admin'
import { crisisActions } from '@/types/crisis'
import type { CrisisCommand, CrisisDetail, CrisisSummary, ReasonCommand } from '@/types/whispers'

type Attempt =
  | { kind: 'action'; id: string; key: string; body: CrisisCommand }
  | { kind: 'false_positive'; id: string; key: string; body: ReasonCommand }
export const whisperCrisisActions: Record<CrisisCommand['action'] | 'false_positive', string> = {
  take_over: '接手危机',
  follow_up: '记录跟进',
  resolve: '危机结案',
  retry_notification: '重试有效通知',
  false_positive: '标记误报',
}

export function useWhisperCrises() {
  const pageSize = ref(10)
  const admin = useAdminStore()
  const items = ref<CrisisSummary[]>([])
  const pagination = useCursorProgress()
  const { nextCursor, listNotice } = pagination
  const currentPage = ref(1)
  const total = ref<number | null>(null)
  const listBusy = ref(false)
  const listError = ref('')
  const selectedId = ref('')
  const detail = ref<CrisisDetail | null>(null)
  const loading = ref(false)
  const error = ref('')
  const notice = ref('')
  const outcome = ref<CrisisSummary | null>(null)
  const editorOpen = ref(false)
  const task = ref<CrisisCommand['action'] | 'false_positive'>('take_over')
  const reason = ref('')
  const confirming = ref(false)
  const writing = ref(false)
  const uncertain = ref(false)
  let attempt: Attempt | null = null
  const workspace = useAdminWorkspace(clearAll, 'crisis_operator')
  const client = createWhispersClient(
    admin.session?.token ?? '',
    (scope) => workspace.allowed() && scope === 'admin-crisis',
    fetch,
    () => pageSize.value,
  )
  const options = computed(() => {
    const current = detail.value
    if (
      !current ||
      current.status === 'resolved' ||
      current.status === 'false_positive' ||
      !workspace.allowed()
    )
      return []
    const result: (CrisisCommand['action'] | 'false_positive')[] = []
    if (current.allowed_actions.includes('whisperAdminCrisisAct'))
      result.push(
        ...crisisActions.filter(
          (action) => action !== 'retry_notification' || current.staff_delivery !== undefined,
        ),
      )
    if (current.allowed_actions.includes('whisperAdminCrisisFalsePositive'))
      result.push('false_positive')
    return result
  })
  const valid = computed(() => {
    const current = detail.value
    if (!current || !options.value.includes(task.value)) return false
    try {
      const body = { expected_version: current.version, reason: reason.value }
      if (task.value === 'false_positive') parseReasonCommand(body)
      else parseCrisisCommand({ ...body, action: task.value })
      return true
    } catch {
      return false
    }
  })
  function resetForm() {
    editorOpen.value = false
    task.value = 'take_over'
    reason.value = ''
    confirming.value = false
    uncertain.value = false
    writing.value = false
    attempt = null
  }
  function clearDetail() {
    detail.value = null
    selectedId.value = ''
    loading.value = false
    error.value = ''
    resetForm()
  }
  function clearAll() {
    clearDetail()
    items.value = []
    nextCursor.value = null
    pagination.reset()
    currentPage.value = 1
    total.value = null
    listBusy.value = false
    listError.value = ''
    listNotice.value = ''
    notice.value = ''
    outcome.value = null
  }
  function cancelReads() {
    workspace.cancel()
    loading.value = false
    listBusy.value = false
  }
  async function loadList(cursor: string | null, target = 1) {
    listBusy.value = true
    listError.value = ''
    await workspace.run(
      (signal) => client.whisperAdminCrisesList(cursor, signal, target),
      (page) => {
        const merged = new Map(
          cursor === null ? [] : items.value.map((item) => [item.id, item] as const),
        )
        currentPage.value = page.page ?? 1
        total.value = page.total ?? null
        for (const item of page.items) {
          if (
            detail.value?.id === item.id &&
            (detail.value.version !== item.version ||
              detail.value.source.content_version !== item.source.content_version ||
              detail.value.source.id !== item.source.id ||
              detail.value.source.kind !== item.source.kind ||
              detail.value.status !== item.status)
          ) {
            clearDetail()
            notice.value = '案件版本或状态已变化，已清除旧正文，请重新选择案件。'
          }
          merged.set(item.id, item)
        }
        items.value = [...merged.values()]
        pagination.accept(cursor, page.next_cursor)
      },
      (cause) => {
        if (cause instanceof ApiError && cause.status === 409) {
          clearDetail()
          items.value = []
          nextCursor.value = null
          pagination.reset()
        }
        listError.value = reviewErrorMessage(cause)
      },
      () => {
        listBusy.value = false
      },
    )
  }
  async function refresh() {
    if (writing.value || editorOpen.value) return
    cancelReads()
    clearAll()
    await loadList(null)
  }
  async function changePage(target: number) {
    if (listBusy.value || writing.value || editorOpen.value) return
    clearDetail()
    await loadList(null, target)
  }
  async function resizePage(size: number) {
    pageSize.value = size
    await refresh()
  }
  async function more() {
    if (listBusy.value || editorOpen.value || nextCursor.value === null) return
    await loadList(nextCursor.value)
  }
  async function openCase(id: string) {
    if (writing.value || editorOpen.value) return
    cancelReads()
    clearDetail()
    notice.value = ''
    outcome.value = null
    selectedId.value = id
    loading.value = true
    await workspace.run(
      (signal) => client.whisperAdminCrisisGet(id, signal),
      (value) => {
        detail.value = value
      },
      (cause) => {
        error.value = reviewErrorMessage(cause)
      },
      () => {
        loading.value = false
      },
    )
  }
  function close() {
    if (writing.value || editorOpen.value) return
    cancelReads()
    clearDetail()
  }
  function startProcessing(kind: CrisisCommand['action'] | 'false_positive') {
    if (writing.value || editorOpen.value || !options.value.includes(kind)) return
    cancelReads()
    resetForm()
    error.value = ''
    task.value = kind
    editorOpen.value = true
  }
  function cancelProcessing() {
    if (writing.value || uncertain.value) return
    resetForm()
    error.value = ''
  }
  function closeProcessing(done: () => void) {
    if (writing.value || uncertain.value) return
    cancelProcessing()
    done()
  }
  function check() {
    if (!editorOpen.value || writing.value || uncertain.value || !valid.value) return
    confirming.value = true
  }
  function back() {
    if (!writing.value && !uncertain.value) confirming.value = false
  }
  async function submit() {
    const current = detail.value
    if (!current || !editorOpen.value || !confirming.value || writing.value || !valid.value) return
    if (!options.value.includes(task.value)) return
    if (!attempt)
      attempt =
        task.value === 'false_positive'
          ? {
              kind: 'false_positive',
              id: current.id,
              key: crypto.randomUUID(),
              body: parseReasonCommand({ expected_version: current.version, reason: reason.value }),
            }
          : {
              kind: 'action',
              id: current.id,
              key: crypto.randomUUID(),
              body: parseCrisisCommand({
                expected_version: current.version,
                action: task.value,
                reason: reason.value,
              }),
            }
    const pending = attempt
    writing.value = true
    error.value = ''
    await workspace.run(
      async (signal) =>
        pending.kind === 'action'
          ? client.whisperAdminCrisisAct(pending.id, pending.body, pending.key, signal)
          : client.whisperAdminCrisisFalsePositive(pending.id, pending.body, pending.key, signal),
      (result) => {
        clearDetail()
        const receipt: CrisisSummary = {
          id: result.id,
          version: result.version,
          source: result.source,
          status: result.status,
          handoff_at: result.handoff_at,
          allowed_actions: [],
        }
        outcome.value = receipt
        items.value = items.value.map((item) => (item.id === receipt.id ? receipt : item))
        notice.value =
          pending.kind === 'false_positive'
            ? '误报处理已返回，转普通复核不等于公开；取消、注销或换版的内容不会重建，胶囊仍须符合到期条件。'
            : pending.body.action === 'resolve'
              ? '结案处理已返回，危机隔离不会因此解除。'
              : '危机处理已返回，请重新读取案件核对最新时间线和投递状态；重试只作用于仍有效的通知待办。'
      },
      (cause) => {
        if (cause instanceof ApiError && (cause.status === 404 || cause.status === 409)) {
          clearDetail()
          selectedId.value = pending.id
          items.value = items.value.filter((item) => item.id !== pending.id)
          error.value =
            cause.status === 404
              ? '案件已不可访问，已清除正文和处理表单。'
              : '案件版本或状态已变化，已清除旧正文和表单，请重新读取后核对。'
        } else if (cause instanceof ApiError && [400, 429].includes(cause.status)) {
          attempt = null
          confirming.value = false
          uncertain.value = false
          error.value = reviewErrorMessage(cause)
        } else {
          uncertain.value = true
          error.value = describeUnconfirmedOperation(cause, '处理危机记录')
        }
      },
      () => {
        writing.value = false
      },
    )
  }
  onMounted(refresh)
  return {
    pageSize,
    items,
    nextCursor,
    currentPage,
    total,
    changePage,
    resizePage,
    listBusy,
    listError,
    listNotice,
    selectedId,
    detail,
    loading,
    error,
    notice,
    outcome,
    editorOpen,
    task,
    reason,
    confirming,
    writing,
    uncertain,
    workspace,
    options,
    admin,
    valid,
    refresh,
    reloadPage: () => loadList(null, currentPage.value),
    more,
    openCase,
    close,
    startProcessing,
    cancelProcessing,
    closeProcessing,
    check,
    back,
    submit,
  }
}
