import { describeUnconfirmedOperation } from '@/services/operation-result'
import { computed, onMounted, ref } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'
import { ApiError } from '@/services/admin'
import { WordlistDraftInputError } from '@/services/wordlists'
import { createWordlistTransport } from '@/services/content-transport'
import { useAdminStore } from '@/stores/admin'
import { reviewErrorMessage, useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { wordlistKinds } from '@/types/wordlists'
import type {
  Wordlist,
  WordlistRule,
  BuiltinDraftInput,
  WordlistConfirmation,
  WordlistKind,
  WordlistHead,
  WordlistDetail,
} from '@/types/wordlists'

/** 每个路由独立持有状态；离页取消读取和写入，不跨页保留词条。 */
export function useWordlists(detailId?: string, autoLoad = true) {
  const items = ref<Wordlist[]>([])
  const heads = ref<WordlistHead[]>([])
  const detail = ref<WordlistDetail | null>(null)
  const detailBusy = ref(false)
  const busy = ref(false)
  const writing = ref(false)
  const uncertain = ref(false)
  const loaded = ref(false)
  const error = ref('')
  const notice = ref('')
  const resultId = ref<string | null>(null)
  const kind = ref<WordlistKind>('school')
  const text = ref('')
  const rules = ref<WordlistRule[]>([])
  const confirmation = ref<WordlistConfirmation | null>(null)
  let generation = 0
  let attempt: { fingerprint: string; key: string } | null = null
  const workspace = useAdminWorkspace(clear)
  const client = createWordlistTransport(useAdminStore().session?.token ?? '', workspace.allowed)
  const labels: Record<WordlistKind, string> = {
    crisis: '危机',
    school: '涉校',
    ordinary_violation: '普通违规',
    builtin: '内置词库',
  }
  const base = computed(() => heads.value.find((head) => head.kind === kind.value))
  function status(value: string) {
    return (
      ({ draft: '草稿', published: '已发布', archived: '已归档' } as Record<string, string>)[
        value
      ] ?? '未知状态（只读）'
    )
  }
  function clear() {
    generation++
    items.value = []
    heads.value = []
    detail.value = null
    detailBusy.value = false
    busy.value = false
    writing.value = false
    uncertain.value = false
    loaded.value = false
    error.value = ''
    notice.value = ''
    resultId.value = null
    text.value = ''
    rules.value = []
    confirmation.value = null
    attempt = null
  }
  async function load(background = false) {
    if (uncertain.value || writing.value) return false
    workspace.cancel()
    if (!background) clear()
    else error.value = ''
    let refreshed = false
    busy.value = true
    await workspace.run(
      async (signal) => {
        const all: Wordlist[] = []
        const cursors = new Set<string>()
        let snapshot: WordlistHead[] | null = null
        let cursor: string | null = null
        do {
          const page = await client.list(cursor, signal)
          const ordered = page.heads
            .slice()
            .sort((left, right) => left.kind.localeCompare(right.kind))
          if (snapshot && JSON.stringify(snapshot) !== JSON.stringify(ordered))
            throw new Error('词库分页基准已变化，请等待数据更新')
          if (wordlistKinds.some((kind) => !ordered.some((head) => head.kind === kind)))
            throw new Error('词库基准缺失')
          snapshot = ordered
          all.push(...page.items)
          cursor = page.next_cursor
          if (cursor) {
            if (cursors.has(cursor)) throw new Error('词库分页游标重复')
            cursors.add(cursor)
          }
        } while (cursor)
        return { items: all, heads: snapshot ?? [] }
      },
      (value) => {
        items.value = value.items
        heads.value = value.heads
        loaded.value = true
        refreshed = true
      },
      (cause) => {
        error.value = reviewErrorMessage(cause)
      },
      () => {
        busy.value = false
      },
    )
    if (refreshed && detailId) await openDetail(detailId, background)
    return refreshed
  }
  function prepare() {
    if (!loaded.value || busy.value || writing.value || !base.value || kind.value === 'builtin')
      return
    const entries = text.value
      .split('\n')
      .map((entry) => entry.trim())
      .filter(Boolean)
    confirmation.value = {
      kind: kind.value,
      entries,
      ...(rules.value.length
        ? { rules: rules.value.map((rule) => ({ ...rule, aliases: [...rule.aliases] })) }
        : {}),
      expected_version: base.value.version,
    }
  }
  function publish(item: Wordlist) {
    if (writing.value || busy.value || !loaded.value || item.status !== 'draft') return
    const head = heads.value.find((head) => head.kind === item.kind)
    if (!head || item.base_effective_id !== head.effective_id) return
    confirmation.value = {
      item: { ...item },
      input: { expected_version: item.version, expected_head_version: head.version },
    }
  }
  function prepareRestore(item: Wordlist) {
    if (writing.value || busy.value || !loaded.value || item.status !== 'archived') return
    const head = heads.value.find((head) => head.kind === item.kind)
    if (head) confirmation.value = { restore: item, expected_head_version: head.version }
  }
  function prepareBuiltin(input: BuiltinDraftInput) {
    if (writing.value || busy.value || !loaded.value) return
    confirmation.value = { builtin: input }
  }
  async function submit() {
    const current = confirmation.value
    if (!current || writing.value || busy.value || !loaded.value) return
    const fingerprint = JSON.stringify(current)
    if (attempt?.fingerprint !== fingerprint)
      attempt = { fingerprint, key: globalThis.crypto.randomUUID() }
    const key = attempt.key
    writing.value = true
    error.value = ''
    resultId.value = null
    notice.value = ''
    await workspace.run(
      async (signal) => {
        if ('entries' in current) return client.create(current, key, signal)
        if ('builtin' in current) return client.createBuiltin(current.builtin, key, signal)
        if ('item' in current) return client.publish(current.item.id, current.input, key, signal)
        const restored = await client.restore(
          current.restore.id,
          current.expected_head_version,
          key,
          signal,
        )
        if (restored.kind !== current.restore.kind) throw new Error('恢复草稿分类不匹配')
        return restored
      },
      async (value) => {
        uncertain.value = false
        writing.value = false
        const expected = generation + 1
        await load()
        if (generation === expected && workspace.allowed()) {
          resultId.value = value.id
          notice.value = `${'item' in current ? '版本已发布，旧生效版已归档' : '草稿已创建，尚未发布'}：资源版本 ${value.version}；已完成扫描的案件保留原词库快照`
        }
      },
      async (cause) => {
        if (cause instanceof WordlistDraftInputError) {
          error.value = cause.message
          return
        }
        uncertain.value = !(
          cause instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(cause.status)
        )
        writing.value = false
        if (cause instanceof ApiError && (cause.status === 409 || cause.status === 404)) {
          const expected = generation + 1
          await load()
          if (generation === expected && workspace.allowed())
            error.value = loaded.value
              ? '版本或状态已变化，已重读列表；请重新核对，不会自动重提'
              : '版本或状态已变化，重读失败；更新后请核对，不会自动重提'
        } else
          error.value = uncertain.value
            ? describeUnconfirmedOperation(cause, '提交词库修改')
            : reviewErrorMessage(cause)
      },
      () => {
        writing.value = false
      },
    )
  }
  async function openDetail(id: string | null, background = false) {
    if (busy.value || writing.value || uncertain.value) return
    workspace.cancel()
    if (!background || !id) detail.value = null
    detailBusy.value = false
    if (!id) return
    detailBusy.value = true
    error.value = ''
    await workspace.run(
      (signal) => client.detail(id, signal),
      (value) => {
        if (value.id !== id) throw new Error('词库详情响应不匹配')
        detail.value = value
      },
      (cause) => {
        error.value = reviewErrorMessage(cause)
      },
      () => {
        detailBusy.value = false
      },
    )
  }
  function canPublish(item: Wordlist) {
    return (
      item.status === 'draft' &&
      heads.value.some(
        (head) => head.kind === item.kind && head.effective_id === item.base_effective_id,
      )
    )
  }
  onBeforeRouteLeave(() => !writing.value && !uncertain.value)
  onMounted(() => {
    if (autoLoad) void load()
  })

  return {
    items,
    heads,
    detail,
    detailBusy,
    busy,
    writing,
    uncertain,
    loaded,
    error,
    notice,
    resultId,
    kind,
    text,
    rules,
    confirmation,
    workspace,
    labels,
    base,
    status,
    load,
    openDetail,
    prepare,
    prepareRestore,
    prepareBuiltin,
    publish,
    submit,
    canPublish,
  }
}
