export interface LearningFieldConflict {
  key: string
  label: string
  local: string
  remote: string
}

export type LearningConflictChoices = Partial<Record<string, 'local' | 'remote'>>

/** 每个字段保留明确的编辑意图，只有双方写入不同值时才要求选择。 */
export function learningMerge(choices: LearningConflictChoices) {
  const conflicts: LearningFieldConflict[] = []

  function pick<T>(
    key: string,
    label: string,
    original: T,
    local: T,
    remote: T,
    display: (value: T) => string = (value) => String(value ?? ''),
    equal: (left: T, right: T) => boolean = Object.is,
  ): T {
    if (equal(local, original)) return remote
    if (equal(remote, original) || equal(local, remote)) return local
    conflicts.push({ key, label, local: display(local), remote: display(remote) })
    return choices[key] === 'local' ? local : remote
  }

  return { pick, conflicts }
}

/** 分类是集合。保留双方在各分类上独立的新增与移除。 */
export function mergeLearningCategories(original: string[], local: string[], remote: string[]) {
  const initial = new Set(original),
    proposed = new Set(local),
    latest = new Set(remote)
  return [...new Set([...remote, ...local])].filter((id) =>
    proposed.has(id) === initial.has(id) ? latest.has(id) : proposed.has(id),
  )
}

export const learningState = (enabled: boolean) => (enabled ? '启用' : '停用')
