import { ApiError } from './admin'
import { parseResourceJson, resourceId } from './resources'
import { createSessionTransport } from './session-transport'
import { record } from '@/types/admin'
import type { CourseType } from '@/types/learning'

const path = '/api/v1/admin/resources/import'
const xlsx = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const maxRows = 200
const maxFileSize = 900 * 1024

export type ImportMode = 'draft' | 'publish'
export interface ImportChoice {
  row_number: number
  course_id?: string
  offering_id?: string
  course_type?: CourseType
}
export interface ImportCommand {
  file: File
  choices: ImportChoice[]
  preview_token: string
  mode: ImportMode
  key: string
}

export class ResourceImportError extends ApiError {
  constructor(
    status: number,
    public errorCode: string,
    public detail = '',
  ) {
    super(status)
  }
}

export function resourceImportMessage(error: unknown): string {
  if (error instanceof ResourceImportError) {
    switch (error.errorCode) {
      case 'RESOURCE_IMPORT_INVALID':
        return error.detail || '无法读取工作簿。请按模板填写资料，每批最多 200 条，仅支持 .xlsx。'
      case 'RESOURCE_IMPORT_PREVIEW_STALE':
      case 'STATE_CONFLICT':
        return '资料目录或预检结果已变化，请重新预检并确认。'
      case 'IDEMPOTENCY_CONFLICT':
        return '本次提交与已有记录冲突，请重新预检并核对。'
    }
  }
  if (error instanceof ApiError) {
    if (error.status === 413) return '工作簿超过 900 KiB。'
    if (error.status === 415) return '请选择 .xlsx 工作簿。'
    if (error.status === 429) return '请求过于频繁，请稍后重试。'
    if (error.status === 400) return '工作簿或预检选项未通过校验，请核对后重试。'
  }
  return '操作未完成，请稍后重试。'
}

export function importFileError(file: File): string {
  if (!/\.xlsx$/iu.test(file.name)) return '请选择 .xlsx 工作簿。'
  if (file.size === 0 || file.size > maxFileSize) return '工作簿必须为非空文件，最大 900 KiB。'
  return ''
}

function invalid(): never {
  throw new Error('资料导入响应不符合约定')
}
function object(value: unknown) {
  return record(value) ? value : invalid()
}
function text(value: unknown): string {
  return typeof value === 'string' ? value : invalid()
}
function flag(value: unknown): boolean {
  return typeof value === 'boolean' ? value : invalid()
}
function integer(value: unknown, minimum: number, maximum: number): number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
    ? value
    : invalid()
}
function list<T>(value: unknown, parse: (raw: unknown) => T): T[] {
  return Array.isArray(value) ? value.map(parse) : invalid()
}
function option(value: unknown) {
  const fields = object(value)
  return { id: resourceId(fields['id']), label: text(fields['label']) }
}
function issue(value: unknown) {
  const fields = object(value)
  return { field: text(fields['field']), message: text(fields['message']) }
}
function row(value: unknown) {
  const fields = object(value)
  return {
    row_number: integer(fields['row_number'], 2, Number.MAX_SAFE_INTEGER),
    title: text(fields['title']),
    category: text(fields['category']),
    course: text(fields['course']),
    teacher: text(fields['teacher']),
    course_type: text(fields['course_type'] ?? ''),
    kind: text(fields['kind'] ?? ''),
    new_category: flag(fields['new_category']),
    new_course: flag(fields['new_course']),
    matched_course: text(fields['matched_course'] ?? ''),
    matched_offering: text(fields['matched_offering'] ?? ''),
    issues: list(fields['issues'], issue),
    course_options: list(fields['course_options'], option),
    offering_options: list(fields['offering_options'], option),
    needs_course_type: flag(fields['needs_course_type']),
  }
}
function preview(value: unknown) {
  const fields = object(value)
  const preview_token = text(fields['preview_token'])
  const rows = list(fields['rows'], row)
  if (
    rows.length < 1 ||
    rows.length > maxRows ||
    new Set(rows.map((item) => item.row_number)).size !== rows.length ||
    (preview_token && rows.some((item) => item.issues.length || item.needs_course_type))
  )
    return invalid()
  return { preview_token, rows }
}
export type ImportPreview = ReturnType<typeof preview>
export type ImportPreviewRow = ImportPreview['rows'][number]

function receipt(value: unknown, expectedMode: ImportMode) {
  const fields = object(value)
  const count = integer(fields['count'], 1, maxRows)
  const resource_ids = list(fields['resource_ids'], resourceId)
  if (
    fields['mode'] !== expectedMode ||
    resource_ids.length !== count ||
    new Set(resource_ids).size !== count
  )
    return invalid()
  return { count, mode: expectedMode, resource_ids }
}
export type ImportReceipt = ReturnType<typeof receipt>

export function createResourceImportClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const { request, guard } = createSessionTransport(token, allowed, transport)
  async function send(
    endpoint: string,
    signal: AbortSignal,
    init: RequestInit = {},
  ): Promise<Response> {
    const response = await request(path + endpoint, signal, init)
    if (response.status === 401 || response.status === 403) throw new ApiError(response.status)
    if (!response.ok) {
      const fields: unknown = await response.json().catch(() => null)
      guard(signal)
      const code = record(fields) ? fields['error_code'] : undefined
      const message = record(fields) ? fields['message'] : undefined
      const detail =
        response.status === 400 &&
        code === 'RESOURCE_IMPORT_INVALID' &&
        typeof message === 'string' &&
        message.length <= 200
          ? message
          : ''
      throw new ResourceImportError(response.status, typeof code === 'string' ? code : '', detail)
    }
    if (
      !response.headers
        .get('Cache-Control')
        ?.split(',')
        .some((entry) => entry.trim().toLowerCase() === 'no-store')
    )
      return invalid()
    return response
  }
  async function data(response: Response, signal: AbortSignal): Promise<unknown> {
    const raw = object(parseResourceJson(await response.text()))
    guard(signal)
    if (raw['code'] !== 0 || !text(raw['request_id'])) return invalid()
    text(raw['message'])
    return raw['data']
  }
  function upload(file: File, choices: ImportChoice[]) {
    const body = new FormData()
    body.append('file', file)
    if (choices.length) body.append('choices', JSON.stringify(choices))
    return body
  }
  return {
    async template(signal: AbortSignal): Promise<Blob> {
      const response = await send('/template', signal)
      if (
        response.status !== 200 ||
        response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== xlsx
      )
        return invalid()
      const blob = await response.blob()
      guard(signal)
      return blob.size ? blob : invalid()
    },
    async preview(file: File, choices: ImportChoice[], signal: AbortSignal) {
      const response = await send('/preview', signal, {
        method: 'POST',
        body: upload(file, choices),
      })
      if (response.status !== 200) return invalid()
      return preview(await data(response, signal))
    },
    async commit(command: ImportCommand, signal: AbortSignal): Promise<ImportReceipt> {
      const body = upload(command.file, command.choices)
      body.append('preview_token', command.preview_token)
      body.append('mode', command.mode)
      const response = await send('/commit', signal, {
        method: 'POST',
        headers: { 'Idempotency-Key': command.key },
        body,
      })
      if (response.status !== 200 && response.status !== 201) return invalid()
      return receipt(await data(response, signal), command.mode)
    },
  }
}
