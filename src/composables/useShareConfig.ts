import { ref, computed, watch, onMounted } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { useCommunityWorkspace } from './useCommunityWorkspace'
import { useUnsavedChanges } from './useUnsavedChanges'
import { useShareImage } from './useShareImage'
import { createShareClient } from '@/services/share-config'
import { ApiError } from '@/services/admin'
import {
  defaults,
  type ShareWorkspace,
  type ShareConfig,
  type ShareCommand,
  type ShareRelease,
} from '@/types/share-config'
import { issues, cleanDraft, differences, fields, imageId } from '@/utils/share-config'

interface Review {
  mode: 'publish' | 'rollback' | 'rebase' | 'detail' | 'diff'
  revision: number
  target: ShareConfig
  invalid?: boolean
}
export function useShareConfig() {
  const admin = useAdminStore()
  const workspace = ref<ShareWorkspace>()
  const draft = ref<ShareConfig>(cleanDraft(defaults))
  const review = ref<Review>()
  const picking = ref(false),
    pickerDirty = ref(false),
    choosing = ref(false)
  const conflict = ref(false),
    refreshNeeded = ref(false)
  const field = ref('')
  const canView = () =>
    admin.canOperateCommunity('share_configuration') || admin.canOperateCommunity('share_history')
  const { token, allowed, read, write, busy, stale, notice, feedback, error, awaiting, retry } =
    useCommunityWorkspace(() => {
      workspace.value = undefined
      draft.value = cleanDraft(defaults)
      review.value = undefined
      picking.value = choosing.value = false
      field.value = ''
    }, canView)
  const client = createShareClient(token, allowed)
  const canEdit = computed(
    () => !!workspace.value?.draft && admin.canOperateCommunity('share_configuration'),
  )
  const canPublish = computed(
    () => canEdit.value && admin.can('super_admin') && !!workspace.value?.capabilities.publish,
  )
  const canRollback = computed(
    () => canEdit.value && admin.can('super_admin') && !!workspace.value?.capabilities.rollback,
  )
  const canPick = computed(
    () =>
      canEdit.value &&
      !!workspace.value?.capabilities.assets &&
      admin.canOperateCommunity('banner_configuration'),
  )
  const saved = computed(() =>
    canEdit.value && workspace.value?.draft ? workspace.value.draft.config : published.value,
  )
  const published = computed(() => workspace.value?.published ?? defaults)
  const dirty = computed(() => !!differences(saved.value, draft.value).length)
  const unpublished = computed(() => !!differences(saved.value, published.value).length)
  const needsRebase = computed(() => !!workspace.value?.draft?.stale || conflict.value)
  const locked = computed(
    () => !canEdit.value || busy.value || awaiting.value || stale.value || refreshNeeded.value,
  )
  const revision = computed(() => workspace.value?.revision ?? 0)
  const currentId = computed(() => imageId(draft.value.hero))
  const onlineId = computed(() => imageId(published.value.hero))
  const sameImage = computed(() => currentId.value === onlineId.value)
  const invalidImage = computed(
    () =>
      !!currentId.value &&
      ((sameImage.value && !workspace.value?.publishedAssetValid) ||
        (currentId.value === imageId(saved.value.hero) &&
          canEdit.value &&
          !workspace.value?.draft?.assetValid)),
  )
  const hiddenImage = computed(() => !!currentId.value && !sameImage.value && !canPick.value)
  const online = useShareImage(
    () => published.value.hero,
    () => revision.value,
    () => allowed() && !!workspace.value?.publishedAssetValid,
  )
  const custom = useShareImage(
    () => draft.value.hero,
    () => null,
    () => allowed() && canPick.value && !sameImage.value && !invalidImage.value,
  )
  const hero = computed(() =>
    sameImage.value && currentId.value ? online.source.value : custom.source.value,
  )
  const heroStatus = computed(() => {
    if (!currentId.value) return '内置主图'
    if (invalidImage.value) return '素材失效 · 使用默认图预览'
    if (hiddenImage.value) return '需轮播配置权限 · 使用默认图预览'
    const image = sameImage.value ? online : custom
    if (image.loading.value) return '正在核对主图…'
    if (image.error.value) return '主图读取失败 · 使用默认图预览'
    return '素材库 · 已审版本'
  })
  const issueMap = computed(() => {
    const problems = issues(draft.value)
    if (invalidImage.value && canEdit.value)
      problems['choose'] = '素材已失效，请更换主图后再保存或发布。'
    if (field.value) problems[field.value] = '内容未通过校验，请修改后再试。'
    return problems
  })
  const firstIssue = computed(() => Object.keys(issueMap.value)[0])
  const imagePending = computed(() => {
    if (!currentId.value || hiddenImage.value) return false
    const selected = sameImage.value ? online : custom
    return selected.error.value || selected.loading.value
  })
  const canSave = computed(
    () =>
      !locked.value &&
      !imagePending.value &&
      !needsRebase.value &&
      (dirty.value || !revision.value) &&
      !firstIssue.value,
  )
  const publishReady = computed(
    () =>
      canPublish.value &&
      !imagePending.value &&
      !locked.value &&
      !needsRebase.value &&
      !dirty.value &&
      !firstIssue.value &&
      (unpublished.value || !revision.value),
  )
  const serverError = ref('')
  const action = ref<ShareCommand['action']>('save_draft')
  const pendingLabel = computed(
    () => ({ save_draft: '保存草稿', publish: '发布', rollback: '回滚' })[action.value],
  )
  const partialError = computed(() => !!error.value && !!workspace.value)
  watch(
    draft,
    () => {
      field.value = ''
      serverError.value = ''
    },
    { deep: true },
  )
  useUnsavedChanges(() => dirty.value || pickerDirty.value, '离开将放弃尚未保存的分享配置。', {
    busy: () => awaiting.value,
  })
  function notify(message: string, tone: 'error' | 'success' | 'warning' = 'success') {
    notice.message = message
    notice.tone = tone
    notice.revision++
  }
  function undo() {
    if (locked.value) return
    draft.value = cleanDraft(saved.value)
    conflict.value = false
    notify('已撤销未保存的修改。')
  }
  async function refresh(preserve = false) {
    await read(
      (signal) => client.read(signal),
      (value) => {
        workspace.value = value
        conflict.value = preserve && canEdit.value
        if (!conflict.value) draft.value = cleanDraft(saved.value)
        refreshNeeded.value = false
        review.value = undefined
      },
      false,
    )
  }
  function checkRelease(row: ShareRelease, rollback: boolean) {
    if (
      !workspace.value ||
      !!review.value ||
      stale.value ||
      refreshNeeded.value ||
      busy.value ||
      awaiting.value ||
      (rollback && (!canRollback.value || dirty.value))
    )
      return
    review.value = {
      mode: rollback ? 'rollback' : row.revision === revision.value ? 'detail' : 'diff',
      target: row.config,
      revision: row.revision,
      invalid: !row.assetValid || (rollback && !row.restorable),
    }
  }
  function compare(mode: 'publish' | 'rebase') {
    if (
      locked.value ||
      firstIssue.value ||
      (mode === 'publish' ? !publishReady.value : !needsRebase.value)
    )
      return
    review.value = { mode, revision: revision.value, target: cleanDraft(draft.value) }
  }
  function handleValidation(cause: unknown) {
    if (!(cause instanceof ApiError) || !cause.hasServerEnvelope || !allowed()) return
    const key = cause.field
    if (cause.serverErrorCode === 'BANNER_IMAGE_INVALID') {
      if (action.value !== 'rollback') field.value = 'choose'
      serverError.value = '主图不可用，请核对素材版本。'
    } else if (cause.status === 400 || cause.status === 422) {
      if (action.value === 'rollback' && key !== 'reason') {
        serverError.value = '该历史版未通过当前校验，请选择其他版本。'
      } else if (key && fields.some(([name]) => name === key)) field.value = key
      else if (key === 'hero') field.value = 'choose'
      else if (key && /^sections\.\d+\.description$/u.test(key)) {
        const section = draft.value.sections[Number(key.split('.')[1])]
        if (section) field.value = 'item-' + section.key
      } else
        serverError.value =
          key === 'reason' ? '操作原因未通过校验，请重新填写。' : '配置未通过校验，请检查后重试。'
    }
  }
  async function execute(input: ShareCommand) {
    if (locked.value) return
    action.value = input.action
    review.value = undefined
    serverError.value = ''
    await write(
      async (key, signal) => {
        try {
          return await client.execute(input, key, signal)
        } catch (cause) {
          if (!signal.aborted) handleValidation(cause)
          throw cause
        }
      },
      async () => {
        refreshNeeded.value = true
        await refresh()
      },
      (result) =>
        result.action === 'save_draft'
          ? '草稿已保存，线上配置未更改。'
          : '已发布第 ' + result.revision + ' 版。',
      {
        action: pendingLabel.value,
        verifyLabel: '核实原请求',
        requireReceipt: true,
        // 版本、素材及词库均在查回执后核验。原键重试得到这些拒绝时允许修正草稿。
        confirmedRejection: ({ status, serverErrorCode }) =>
          (status === 409 &&
            (serverErrorCode === 'VERSION_CONFLICT' ||
              serverErrorCode === 'BANNER_IMAGE_INVALID')) ||
          (status === 422 && serverErrorCode === 'CONTENT_REVIEW_REQUIRED'),
        refreshFailure: '操作已完成，请重新读取当前配置。',
      },
    )
  }
  function submit(reason?: string) {
    const savedDraft = workspace.value?.draft
    if (!savedDraft || locked.value || (imagePending.value && review.value?.mode !== 'rollback'))
      return
    const expected = { expected_version: savedDraft.version, expected_revision: revision.value }
    const item = review.value
    if (!item || item.mode === 'rebase') {
      if ((!item && !canSave.value) || (item && (!needsRebase.value || firstIssue.value))) return
      return execute({
        ...expected,
        action: 'save_draft',
        config: cleanDraft(draft.value),
        ...(savedDraft.stale ? { rebase_from: savedDraft.base } : {}),
      })
    }
    if (!reason || item.invalid || dirty.value) return
    if (item.mode === 'publish' && publishReady.value)
      return execute({ ...expected, action: 'publish', reason })
    if (item.mode === 'rollback' && canRollback.value && item.revision < revision.value)
      return execute({ ...expected, action: 'rollback', reason, source_revision: item.revision })
  }
  onMounted(() => refresh())
  return {
    workspace,
    draft,
    review,
    picking,
    pickerDirty,
    choosing,
    conflict,
    refreshNeeded,
    canEdit,
    canPublish,
    canRollback,
    canPick,
    published,
    dirty,
    unpublished,
    needsRebase,
    imagePending,
    locked,
    revision,
    currentId,
    hiddenImage,
    hero,
    heroStatus,
    online,
    custom,
    issueMap,
    firstIssue,
    canSave,
    publishReady,
    serverError,
    pendingLabel,
    partialError,
    notify,
    undo,
    refresh,
    checkRelease,
    compare,
    submit,
    allowed,
    busy,
    stale,
    notice,
    feedback,
    error,
    awaiting,
    retry,
  }
}
