import { computed, ref, shallowRef, type ShallowRef } from 'vue'
import type { LearningConflictChoices, LearningFieldConflict } from '@/utils/learning-merge'

/** 重读成功后才更新比较基准；存在重叠修改时，将选择绑定到本次读出的版本。 */
export function useResourceEditMerge<Row, Draft>(
  merge: (
    original: Row,
    latest: Row,
    choices: LearningConflictChoices,
  ) => {
    draft: Draft
    conflicts: LearningFieldConflict[]
  },
  writeDraft: (draft: Draft) => void,
) {
  const original: ShallowRef<Row | null> = shallowRef(null)
  const latest: ShallowRef<Row | null> = shallowRef(null)
  const choices = ref<LearningConflictChoices>({})
  const result = computed(() =>
    original.value && latest.value ? merge(original.value, latest.value, choices.value) : null,
  )
  const fields = computed(() => result.value?.conflicts ?? [])
  const unresolved = computed(() => fields.value.some(({ key }) => !choices.value[key]))
  function start(row: Row | null) {
    original.value = row
    latest.value = null
    choices.value = {}
  }
  function apply() {
    if (!latest.value || !result.value || unresolved.value) return
    writeDraft(result.value.draft)
    start(latest.value)
  }
  function reread(row: Row) {
    choices.value = {}
    latest.value = row
    if (!fields.value.length) apply()
  }
  return {
    start,
    reread,
    apply,
    fields,
    choices,
    unresolved,
    hasOriginal: computed(() => original.value !== null),
  }
}
