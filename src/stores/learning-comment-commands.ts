import { shallowReactive, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAdminStore } from './admin'
import type { DecisionInput, QueueKind } from '@/services/learning-comments'

interface Command {
  id: string
  key: string
  body: DecisionInput
}

/** 队列分别保留结果未知的原命令，换页可继续核实，换号或撤权时清空。 */
export const useLearningCommentCommands = defineStore('learning-comment-decisions', () => {
  const admin = useAdminStore()
  const pending = shallowReactive<Partial<Record<QueueKind, Command>>>({})
  function clear(kind: QueueKind) {
    delete pending[kind]
  }
  watch(
    [
      () => admin.session,
      () => admin.forbidden,
      () => admin.can('review_operator'),
      () => admin.can('crisis_operator'),
    ],
    () => {
      clear('comments')
      clear('comment-reports')
    },
    { flush: 'sync' },
  )
  function save(kind: QueueKind, id: string, body: DecisionInput) {
    if (pending[kind]) return
    pending[kind] = { id, body, key: crypto.randomUUID() }
  }
  return { pending, clear, save }
})
