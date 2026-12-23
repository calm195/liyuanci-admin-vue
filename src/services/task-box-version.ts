/** 仅确认支持任务盒的入口声明新版读取能力。 */
export const taskBoxHeaders = { 'X-Task-Box-Version': '1' }

export const readVersionHeader = 'X-Task-Box-Read-Version'
export const taskBoxReadHeaders = { ...taskBoxHeaders, [readVersionHeader]: '2' }

/** 未回显时不能把旧格式的读取结果展示为新列表。 */
export class TaskBoxReadVersionError extends Error {
  constructor() {
    super('服务未确认新版任务盒读取能力，暂时无法显示。请稍后重新读取。')
  }
}
