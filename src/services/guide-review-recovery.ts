import { object, oneOf, segment, text, version } from './community-boundary'
import type { GuideDecision, GuideReview } from './guide-operations'

export type PendingGuideDecision = {
  item: Pick<GuideReview, 'id' | 'guideId' | 'version'>
  decision: GuideDecision
  reason: string
  key: string
}

/** 每个同源后台和管理员保留一条未核实命令，仅供有权限的原账号重放。 */
export function createGuideReviewRecovery(accountId: string) {
  const storageKey = `liyuanci:guide-review:${import.meta.env.BASE_URL}:${encodeURIComponent(accountId)}`
  const locked = <T>(action: () => T) =>
    navigator.locks ? navigator.locks.request(storageKey, action) : Promise.resolve(action())

  function read(): PendingGuideDecision | null {
    const stored = localStorage.getItem(storageKey)
    if (stored === null) return null
    const row = object(JSON.parse(stored))
    const item = object(row['item'])
    return {
      item: {
        id: segment(text(item['id'])),
        guideId: segment(text(item['guideId'])),
        version: version(item['version']),
      },
      decision: oneOf(row['decision'], ['approve', 'reject']),
      reason: text(row['reason']),
      key: segment(text(row['key'])),
    }
  }

  function reserve(command: PendingGuideDecision, available: () => boolean) {
    return locked(() => {
      const existing = read()
      if (existing) return existing
      if (!available()) return null
      localStorage.setItem(storageKey, JSON.stringify(command))
      const stored = read()
      if (!stored) throw new Error('无法保留待核实的审核决定')
      return stored
    })
  }

  function complete(command: PendingGuideDecision) {
    return locked(() => {
      if (read()?.key === command.key) localStorage.removeItem(storageKey)
    })
  }

  return { storageKey, read, reserve, complete }
}
