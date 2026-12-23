import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { ApiError } from '@/services/admin'
import { describeUnconfirmedOperation } from '@/services/operation-result'
import { createContentManagementClient } from '@/services/content-management'
import type {
  ContentDetail,
  ContentFilters,
  ContentKind,
  ContentSummary,
} from '@/services/content-management'
import { useAdminStore } from '@/stores/admin'
import { reviewErrorMessage, useAdminWorkspace } from './useAdminWorkspace'
import type { NoticeTone } from '@/stores/notices'

const defaults = (): ContentFilters => ({
  keyword: '',
  state: '',
  requester: '',
  helper: '',
  from: '',
  until: '',
  visibility: 'all',
})

export function useContentManagement(kind: () => ContentKind) {
  const admin = useAdminStore()
  const draft = reactive(defaults())
  const submitted = ref(defaults())
  const dirty = computed(() => JSON.stringify(draft) !== JSON.stringify(submitted.value))
  const items = ref<ContentSummary[]>([])
  const detail = ref<ContentDetail | null>(null)
  const selected = ref<string | null>(null)
  const commentsPage = ref(0)
  const cursor = ref<string | null>(null)
  const next = ref<string | null>(null)
  const history = ref<(string | null)[]>([])
  const pageNumber = ref(1)
  const total = ref<number | null>(null)
  const busy = ref(false)
  const error = ref('')
  const notice = ref('')
  const commandNotice = reactive<{ message: string; tone: NoticeTone; revision: number }>({
    message: '',
    tone: 'info',
    revision: 0,
  })
  const attempt = shallowRef<{
    kind: ContentKind
    id: string
    input: { hidden: boolean; expected_revision: number; reason: string }
    key: string
  } | null>(null)
  const visibilityConflict = ref(false)
  const initialForbidden = admin.forbidden
  const workspace = useAdminWorkspace(
    clear,
    () => admin.can('review_operator') && initialForbidden === admin.forbidden,
  )
  const client = createContentManagementClient(admin.session?.token ?? '', workspace.allowed)

  function clear() {
    items.value = []
    pageNumber.value = 1
    total.value = null
    detail.value = null
    selected.value = null
    commentsPage.value = 0
    cursor.value = null
    next.value = null
    history.value = []
    busy.value = false
    error.value = ''
    notice.value = ''
    commandNotice.message = ''
    attempt.value = null
    visibilityConflict.value = false
    Object.assign(draft, defaults())
    submitted.value = defaults()
  }

  function message(cause: unknown) {
    if (cause instanceof ApiError && cause.status === 400)
      return '查询条件或分页已失效，请从首页重查'
    return reviewErrorMessage(cause)
  }

  async function run<T>(
    task: (signal: AbortSignal) => Promise<T>,
    success: (result: T) => void,
    failure = message,
  ) {
    workspace.cancel()
    busy.value = true
    error.value = ''
    notice.value = ''
    await workspace.run(
      task,
      success,
      (cause) => {
        error.value = failure(cause)
      },
      () => {
        busy.value = false
      },
    )
  }

  async function load(automatic = false) {
    selected.value = null
    detail.value = null
    if (!automatic) {
      items.value = []
      next.value = null
    }
    await run(
      (signal) =>
        client.list(
          kind(),
          submitted.value,
          cursor.value,
          signal,
          cursor.value === null ? pageNumber.value : undefined,
        ),
      (result) => {
        items.value = result.items
        next.value = result.next
        total.value = result.total ?? null
        pageNumber.value = result.page ?? history.value.length + 1
      },
    )
  }

  async function search() {
    if (attempt.value) return
    if (draft.from && draft.until && draft.from > draft.until) {
      error.value = '结束日期必须等于或晚于起始日期'
      return
    }
    submitted.value = { ...draft }
    cursor.value = null
    history.value = []
    pageNumber.value = 1
    await load()
  }

  async function turn(target: number) {
    if (busy.value || dirty.value || attempt.value) return
    pageNumber.value = target
    await load()
  }

  async function page(forward: boolean) {
    if (busy.value || dirty.value || attempt.value) return
    if (forward) {
      if (next.value === null) return
      history.value.push(cursor.value)
      cursor.value = next.value
    } else {
      if (!history.value.length) return
      cursor.value = history.value.pop() ?? null
    }
    await load()
  }

  async function open(id: string, commentPage = 0) {
    if (attempt.value) return
    selected.value = id
    detail.value = null
    visibilityConflict.value = false
    await run(
      (signal) => client.detail(kind(), id, commentPage, signal),
      (result) => {
        const listed = items.value.find((item) => item.id === id)
        if (listed && listed.taskBoxEvent !== result.taskBoxEvent) {
          error.value = '任务盒期次与列表不一致，请等待数据更新。'
          return
        }
        detail.value = result
        commentsPage.value = result.commentsPage ?? commentPage
      },
    )
  }

  function close() {
    if (attempt.value) return
    selected.value = null
    detail.value = null
    workspace.cancel()
    busy.value = false
    error.value = ''
    notice.value = ''
  }

  async function download() {
    const current = detail.value
    const contentKind = kind()
    if (busy.value || attempt.value || !current?.exportable || !admin.can('super_admin')) return
    await run(
      (signal) => client.export(contentKind, current.id, signal),
      (markdown) => {
        const url = URL.createObjectURL(
          new Blob([markdown], { type: 'text/markdown;charset=utf-8' }),
        )
        try {
          const link = document.createElement('a')
          link.href = url
          link.download = `${contentKind === 'wishes' ? '心愿故事' : '悄悄话'}-${current.id}.md`
          link.click()
          notice.value = '公众号草稿已生成'
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 0)
        }
      },
      (cause) =>
        cause instanceof ApiError && cause.status === 409
          ? '内容已不可导出，请等待详情更新'
          : message(cause),
    )
  }

  function notifyCommand(text: string, tone: NoticeTone) {
    commandNotice.message = text
    commandNotice.tone = tone
    commandNotice.revision++
  }

  async function updateVisibility(reason: string) {
    const current = detail.value
    if (busy.value || !current?.canManageVisibility || visibilityConflict.value) return
    if (!attempt.value) {
      if (
        current.visibilityRevision === undefined ||
        !reason.trim() ||
        (current.taskBoxEvent && current.hidden && current.state !== 'published')
      )
        return
      attempt.value = {
        kind: kind(),
        id: current.id,
        input: {
          hidden: !current.hidden,
          expected_revision: current.visibilityRevision,
          reason: reason.trim(),
        },
        key: globalThis.crypto.randomUUID(),
      }
    }
    const request = attempt.value
    busy.value = true
    notifyCommand('正在更新运营可见性…', 'pending')
    let changed: boolean | undefined
    await workspace.run(
      (signal) =>
        client.setVisibility(request.kind, request.id, request.input, request.key, signal),
      (result) => {
        changed = result.hidden
        attempt.value = null
      },
      (cause) => {
        if (
          cause instanceof ApiError &&
          cause.hasServerEnvelope &&
          cause.serverErrorCode !== 'IDEMPOTENCY_CONFLICT' &&
          [400, 404, 409, 422].includes(cause.status)
        ) {
          attempt.value = null
          visibilityConflict.value = cause.status === 409 || cause.status === 404
          notifyCommand(
            cause.status === 409 &&
              cause.serverErrorCode === 'TASK_BOX_ALREADY_CREATED' &&
              !request.input.hidden
              ? '本期已有其他任务盒或草稿，原盒仍隐藏。请核对最新状态。'
              : visibilityConflict.value
                ? '内容状态已变化，正在重新读取详情。'
                : '未能更新，请核对操作原因。',
            visibilityConflict.value ? 'warning' : 'error',
          )
        } else notifyCommand(describeUnconfirmedOperation(cause, '更新公开状态'), 'uncertain')
      },
      () => {
        busy.value = false
      },
    )
    if (!workspace.allowed() || selected.value !== request.id) return
    if (visibilityConflict.value) return open(request.id)
    if (changed === undefined) return
    if (submitted.value.visibility === 'all' || submitted.value.visibility === undefined) {
      await load()
      if (workspace.allowed() && items.value.some((item) => item.id === request.id))
        await open(request.id)
    } else {
      cursor.value = null
      history.value = []
      pageNumber.value = 1
      await load()
    }
    if (workspace.allowed()) notifyCommand(changed ? '已运营隐藏' : '已恢复运营可见性', 'success')
  }

  watch(
    kind,
    () => {
      workspace.cancel()
      clear()
      void load()
    },
    { immediate: true },
  )

  return {
    admin,
    workspace,
    draft,
    dirty,
    items,
    detail,
    selected,
    commentsPage,
    next,
    history,
    busy,
    error,
    notice,
    search,
    reloadPage: () => load(true),
    page,
    pageNumber,
    total,
    turn,
    open,
    close,
    download,
    updateVisibility,
    commandNotice,
    visibilityConflict,
    visibilityPending: computed(() => attempt.value !== null),
  }
}
