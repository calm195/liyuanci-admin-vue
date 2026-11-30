import { ref, shallowRef } from 'vue'
import { LearningApiError, learningMessage } from '@/services/learning'
import type { LearningBlockingReferences } from '@/types/learning'
import type { useAdminWorkspace } from './useAdminWorkspace'
type Command<T> = (signal: AbortSignal) => Promise<T>
/** 超时保留已绑定原参数与幂等键的命令，确定失败才解锁编辑。 */
export function useLearningCommand<T>(
  workspace: ReturnType<typeof useAdminWorkspace>,
  done: (result: T) => Promise<void>,
) {
  const pending = shallowRef<Command<T> | null>(null),
    writing = ref(false),
    error = ref(''),
    conflict = ref(false),
    blockers = shallowRef<LearningBlockingReferences | null>(null)
  function clear() {
    pending.value = null
    writing.value = false
    error.value = ''
    conflict.value = false
    blockers.value = null
  }
  async function retry() {
    if (writing.value || !pending.value) return
    const command = pending.value
    writing.value = true
    error.value = ''
    blockers.value = null
    await workspace.run(
      command,
      async (result) => {
        pending.value = null
        await done(result)
      },
      (e) => {
        error.value = learningMessage(e)
        if (e instanceof LearningApiError && e.status < 500 && ![408, 429].includes(e.status)) {
          pending.value = null
          conflict.value = e.code === 'VERSION_CONFLICT'
          blockers.value = e.blockingReferences
        }
      },
      () => {
        writing.value = false
      },
    )
  }
  function submit(command: Command<T>) {
    if (writing.value || pending.value || conflict.value) return
    pending.value = command
    return retry()
  }
  return { pending, writing, error, conflict, blockers, clear, submit, retry }
}
