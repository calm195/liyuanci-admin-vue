import { reviewProof, reviewReady } from '@/utils/comment-review'
import { useRoute, useRouter } from 'vue-router'
import type { CrisisSummary } from '@/types/crisis'
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation, InvalidOperationReceipt } from '@/services/operation-result'
import { createModerationTransport, validModerationFeedback } from '@/services/content-transport'
import { useAdminStore } from '@/stores/admin'
import { useModerationCommands } from '@/stores/moderation-commands'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import type {
  BusinessOutcome,
  ModerationCase,
  ModerationOutcome,
  ModerationSummary,
  ModerationFilters,
  ReviewDecision,
  ReviewPosition,
} from '@/types/moderation'

export function useModerationReview(position?: ReviewPosition) {
  const commands = useModerationCommands()
  const pending = computed(() =>
    commands.pending?.scope === boxKind.value ? commands.pending : null,
  )
  const otherQueue = computed(() => {
    if (!commands.pending || pending.value) return ''
    if (!commands.pending.scope) return '/moderation'
    return (
      '/task-box/reviews?type=' + (commands.pending.scope === 'task_box_wish' ? 'wish' : 'comment')
    )
  })
  const imagesReady = ref(false)
  const pageSize = ref(position?.size ?? 10)
  const route = useRoute()
  const boxKind = computed(() =>
    route.path === '/task-box/reviews'
      ? route.query['type'] === 'wish'
        ? 'task_box_wish'
        : route.query['type'] === 'comment'
          ? 'task_box_comment'
          : undefined
      : undefined,
  )
  const defaultFilters = (): ModerationFilters => ({
    status: 'human_required',
    kind: boxKind.value ?? '',
  })
  const filters = reactive(defaultFilters())
  if (position && boxKind.value && !route.query['case']) filters.status = position.status
  let appliedFilters = { ...filters }
  const editorOpen = ref(false)
  const editorTask = ref<'decision' | 'crisis'>('decision')
  const escalating = ref(false)
  const canEscalate = computed(() => useAdminStore().can('crisis_operator') && !pending.value)
  const items = ref<ModerationSummary[]>([])
  const boxSummary = computed(() => {
    const current = detail.value
    if (!boxKind.value || !current) return ''
    const event = items.value.find(
      (row) => row.id === current.id && row.task_box_event_id === current.task_box_event_id,
    )?.event_name
    return [event, boxKind.value === 'task_box_wish' ? '心愿' : '讨论', current.title]
      .filter(Boolean)
      .join(' · ')
  })
  const cursor = ref<string | null>(null)
  const nextCursor = ref<string | null>(null)
  const history = ref<(string | null)[]>([])
  const listBusy = ref(false)
  let listRequest: AbortController | undefined
  let detailRequest: AbortController | undefined
  const pageNumber = ref(route.query['case'] ? 1 : (position?.page ?? 1))
  const total = ref<number | null>(null)
  const delayedTotal = ref<number | null>(null)
  const listError = ref('')
  const error = ref('')
  const detail = ref<ModerationCase | null>(null)
  const selectedId = ref('')
  const loading = ref(false)
  const retryableDetail = ref(false)
  const writing = ref(false)
  const decision = ref<'approved' | 'rejected'>('approved')
  const reason = ref('')
  const suggestion = ref('')
  const confirming = ref(false)
  const outcome = ref<ModerationOutcome | null>(null)
  const notice = ref('')
  let editorGeneration = 0
  const router = useRouter()
  let openedRouteCase: string | undefined
  async function crisisEscalated(value: CrisisSummary) {
    close()
    try {
      await router.push({ path: '/crisis', query: { case: value.id } })
    } catch {
      error.value = '危机升级已确认，但页面跳转未完成，请进入危机工作台查看'
    }
  }
  const admin = useAdminStore()
  const forbidden = admin.forbidden
  const workspace = useAdminWorkspace(
    clearAll,
    () => admin.can('review_operator') && forbidden === admin.forbidden,
  )
  const client = createModerationTransport(
    useAdminStore().session?.token ?? '',
    workspace.allowed,
    fetch,
    () => pageSize.value,
  )
  const canDecide = computed(() => {
    const active = detail.value
    return (
      workspace.allowed() &&
      active?.status === 'human_required' &&
      imagesReady.value &&
      !commands.pending &&
      (active.kind !== 'wish_comment' || reviewReady(active.commentReview))
    )
  })
  const valid = computed(
    () =>
      canDecide.value &&
      (decision.value === 'approved' ||
        (validModerationFeedback(reason.value.trim()) &&
          validModerationFeedback(suggestion.value.trim()))),
  )
  const outcomeLabels: Record<BusinessOutcome, string> = {
    published: '已公开',
    delivered: '已送达',
    cancelled: '业务已取消',
    privacy_review_required: '仍需隐私复核',
    pending_review: '仍待审核',
    ready: '待后续发布',
    expired: '已过期',
    active: '业务已生效',
    accepted: '已选定应愿人',
    matching: '应愿中',
    realized: '已实现',
    fulfilled: '已还愿',
    withdrawn: '已撤回',
    draft: '草稿',
    rejected: '已驳回',
    pending_scan: '待检测',
  }
  function stateLabel(value: string) {
    const labels: Record<string, string> = {
      human_required: '待人工审核',
      approved: '已通过',
      rejected: '已驳回',
    }
    return labels[value] ?? '未知状态（只读）'
  }
  function resetDecision() {
    editorOpen.value = false
    editorTask.value = 'decision'
    escalating.value = false
    confirming.value = false
    decision.value = 'approved'
    reason.value = ''
    suggestion.value = ''
  }
  function startProcessing(task: 'decision' | 'crisis') {
    if (!workspace.allowed() || !detail.value || writing.value || escalating.value) return
    if (pending.value && (task !== 'decision' || pending.value.id !== detail.value.id)) {
      error.value = '有审核结果尚未确认，请先核实原请求。'
      return
    }
    if (task === 'decision' && !canDecide.value && !pending.value) return
    if (task === 'crisis' && !canEscalate.value) return
    resetDecision()
    editorTask.value = task
    if (pending.value) {
      const input = pending.value.body
      decision.value = input.decision
      reason.value = input.decision === 'rejected' ? input.reason : ''
      suggestion.value = input.decision === 'rejected' ? input.revision_suggestion : ''
    }
    editorOpen.value = true
  }
  function cancelProcessing() {
    if (!writing.value && !escalating.value) resetDecision()
  }
  function closeProcessing(done: () => void) {
    if (writing.value || escalating.value) return
    resetDecision()
    done()
  }
  async function reloadSelected() {
    const id = selectedId.value
    if (id) await openCase(id)
  }
  function clearEditor() {
    detailRequest?.abort()
    detailRequest = undefined
    resetDecision()
    editorGeneration++
    detail.value = null
    imagesReady.value = false
    selectedId.value = ''
    loading.value = false
    retryableDetail.value = false
    writing.value = false
    confirming.value = false
    decision.value = 'approved'
    reason.value = ''
    suggestion.value = ''
    error.value = ''
    outcome.value = null
    notice.value = ''
  }
  function clearAll() {
    cancelList()
    clearEditor()
    items.value = []
    cursor.value = null
    nextCursor.value = null
    history.value = []
    pageNumber.value = 1
    total.value = null
    delayedTotal.value = null
    listError.value = ''
  }
  function cancelList() {
    listRequest?.abort()
    listRequest = undefined
    listBusy.value = false
  }
  async function loadList(automatic = false) {
    listRequest?.abort()
    const request = new AbortController()
    listRequest = request
    listBusy.value = true
    listError.value = ''
    if (!automatic) {
      items.value = []
      total.value = null
      nextCursor.value = null
    }
    await workspace.run(
      (signal) => {
        const active = AbortSignal.any([signal, request.signal])
        return pageNumber.value > 1 && cursor.value === null
          ? client.list(null, active, { ...appliedFilters }, pageNumber.value)
          : client.list(cursor.value, active, { ...appliedFilters })
      },
      (page) => {
        if (request.signal.aborted) return
        items.value = page.items
        total.value = page.total ?? null
        delayedTotal.value = page.delayed_total ?? null
        pageNumber.value = page.page ?? history.value.length + 1
        nextCursor.value = page.next_cursor
      },
      (cause) => {
        if (!request.signal.aborted) listError.value = reviewErrorMessage(cause)
      },
      () => {
        if (!request.signal.aborted) {
          listRequest = undefined
          listBusy.value = false
        }
      },
    )
  }
  async function search() {
    if (editorOpen.value || writing.value || pending.value) return
    if (boxKind.value) filters.kind = boxKind.value
    if (
      filters.status === 'processing' &&
      !['wish', 'wish_comment', 'task_box_wish', 'task_box_comment'].includes(filters.kind)
    )
      filters.status = 'human_required'
    appliedFilters = { ...filters }
    await refresh()
  }
  async function resetFilters() {
    if (editorOpen.value || writing.value || pending.value) return
    Object.assign(filters, defaultFilters())
    await search()
  }
  async function refresh(reset = true) {
    clearEditor()
    if (reset) {
      cursor.value = null
      history.value = []
      pageNumber.value = 1
    }
    await loadList()
  }
  async function turn(target: number) {
    if (listBusy.value || editorOpen.value || writing.value) return
    pageNumber.value = target
    cursor.value = null
    await refresh(false)
  }
  async function page(direction: 'next' | 'previous') {
    if (listBusy.value || writing.value) return
    if (direction === 'next') {
      if (!nextCursor.value) return
      history.value.push(cursor.value)
      cursor.value = nextCursor.value
    } else {
      if (!history.value.length) return
      cursor.value = history.value.pop() ?? null
    }
    pageNumber.value = history.value.length + 1
    await refresh(false)
  }
  async function openCase(id: string) {
    if (
      appliedFilters.status === 'processing' ||
      items.value.find((i) => i.id === id)?.review_stage
    )
      return
    // 后台刷新还保留旧行。进入案件时立即结束该次刷新，不等待取消后的回调。
    cancelList()
    clearEditor()
    const request = new AbortController()
    detailRequest = request
    selectedId.value = id
    loading.value = true
    await workspace.run(
      (signal) => client.detail(id, AbortSignal.any([signal, request.signal])),
      (value) => {
        if (request.signal.aborted) return
        const listed = items.value.find((item) => item.id === id)
        if (
          Boolean(boxKind.value) !== Boolean(value.task_box_event_id) ||
          (boxKind.value &&
            value.kind !== (boxKind.value === 'task_box_wish' ? 'wish' : 'wish_comment')) ||
          (listed && listed.task_box_event_id !== value.task_box_event_id)
        ) {
          error.value = '任务盒期次已变更或来源不匹配，请返回对应队列。'
          return
        }
        if (listed?.kind === 'wish_comment' && value.kind !== 'wish_comment') {
          error.value = '未获取心愿评论的审核依据，请等待数据更新。'
          return
        }
        if (value.status === 'cancelled' || value.status === 'isolated') {
          error.value = '案件已取消或隔离，请等待数据更新。'
          return
        }
        imagesReady.value = !value.images?.length
        detail.value = value
      },
      (cause) => {
        if (request.signal.aborted) return
        retryableDetail.value =
          !(cause instanceof ApiError) || cause.status >= 500 || [408, 429].includes(cause.status)
        error.value = reviewErrorMessage(cause)
      },
      () => {
        if (!request.signal.aborted) {
          detailRequest = undefined
          loading.value = false
        }
      },
    )
  }
  function imageRevoked() {
    clearEditor()
    error.value = '案件图片已不可访问，已关闭原文。'
    void loadList()
  }
  function close() {
    clearEditor()
  }
  function check() {
    if (
      !pending.value &&
      editorOpen.value &&
      editorTask.value === 'decision' &&
      valid.value &&
      detail.value?.status === 'human_required'
    )
      confirming.value = true
  }
  function canSendDecision() {
    return (
      workspace.allowed() &&
      !writing.value &&
      !escalating.value &&
      !loading.value &&
      !listBusy.value
    )
  }
  async function retryPending() {
    const command = pending.value
    if (!command || !canSendDecision()) return
    writing.value = true
    error.value = ''
    await workspace.run(
      async (signal) => {
        const result = await client.decide(command.id, command.body, command.key, signal)
        if (command.scope && result.version !== command.body.expected_version + 1)
          throw new InvalidOperationReceipt()
        return result
      },
      async (result) => {
        commands.clear()
        clearEditor()
        outcome.value = result
        notice.value = '审核决定已确认，请分别核对内容判定与业务结果'
        await loadList()
      },
      async (cause) => {
        if (
          cause instanceof ApiError &&
          cause.status >= 400 &&
          cause.status < 500 &&
          cause.status !== 408 &&
          cause.status !== 429 &&
          (!command.scope ||
            (cause.hasServerEnvelope && cause.serverErrorCode !== 'IDEMPOTENCY_CONFLICT'))
        ) {
          commands.clear()
          if (cause.status === 409) {
            const generation = editorGeneration + 1
            await openCase(command.id)
            if (editorGeneration === generation && workspace.allowed())
              error.value = '版本或状态已变化，已重新读取；请重新核对，旧操作不会自动重试'
          } else if (cause.status === 404) {
            clearEditor()
            error.value = reviewErrorMessage(cause)
          } else {
            resetDecision()
            error.value = reviewErrorMessage(cause)
          }
        } else error.value = describeUnconfirmedOperation(cause, '审核内容')
      },
      () => {
        writing.value = false
      },
    )
  }
  async function submit() {
    if (pending.value) {
      await retryPending()
      return
    }
    const current = detail.value
    if (
      !current ||
      !editorOpen.value ||
      editorTask.value !== 'decision' ||
      !confirming.value ||
      !valid.value ||
      !canSendDecision() ||
      current.status !== 'human_required'
    )
      return
    const proof = reviewProof(current.commentReview, current.content_version)
    const input: ReviewDecision =
      decision.value === 'approved'
        ? { decision: 'approved', expected_version: current.version, ...proof }
        : {
            ...proof,
            decision: 'rejected',
            expected_version: current.version,
            reason: reason.value.trim(),
            revision_suggestion: suggestion.value.trim(),
          }
    if (
      commands.save({
        ...(boxKind.value
          ? {
              scope: boxKind.value,
              summary: boxSummary.value + ' · 正文版本 ' + current.content_version,
            }
          : {}),
        id: current.id,
        key: globalThis.crypto.randomUUID(),
        body: input,
      })
    )
      await retryPending()
  }
  async function openRouteCase() {
    if (listBusy.value || !workspace.allowed()) return
    const target = route.query['case']
    const linkedCase = typeof target === 'string' && target ? target : undefined
    if (linkedCase === openedRouteCase) return
    openedRouteCase = linkedCase
    if (linkedCase) await openCase(linkedCase)
    else close()
  }
  watch([() => route.query['case'], listBusy], openRouteCase)
  onMounted(async () => {
    await loadList()
    await openRouteCase()
  })

  return {
    boxSummary,
    otherQueue,
    boxKind,
    imagesReady,
    pending,
    retryPending,
    pageSize,
    pageNumber,
    delayedTotal,
    total,
    turn,
    filters,
    search,
    resetFilters,
    editorOpen,
    editorTask,
    escalating,
    canDecide,
    canEscalate,
    items,
    nextCursor,
    history,
    listBusy,
    listError,
    error,
    detail,
    selectedId,
    retryableDetail,
    loading,
    writing,
    decision,
    reason,
    suggestion,
    confirming,
    outcome,
    notice,
    workspace,
    valid,
    outcomeLabels,
    stateLabel,
    refresh,
    loadList,
    reloadPage: () => loadList(true),
    page,
    openCase,
    close,
    check,
    submit,
    startProcessing,
    cancelProcessing,
    closeProcessing,
    imageRevoked,
    reloadSelected,
    crisisEscalated,
  }
}
