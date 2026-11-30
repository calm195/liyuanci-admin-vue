import { resourceId } from './resources'
import {
  learningTransport,
  learningWrite,
  learningPage,
  learningObject,
  learningText,
  learningInt,
  learningBool,
  invalidLearning,
  learningQuery,
  enumCode,
} from './learning'
import type { Query } from '@/types/learning'
export const entryGroups = {
  award: '评优',
  postgraduate: '保研考研',
  civil_service: '考公',
  quick: '快捷分区',
} as const
const entryTypes = { guide: '资格指南', list: '资料列表', quick: '快捷分区' } as const
export interface Guide {
  academic_year: string
  audience: string
  source: string
  body: string
  updated_date: string
  source_url: string | null
}
export interface Entry {
  id: string
  code: string
  name: string
  group: keyof typeof entryGroups
  entry_type: keyof typeof entryTypes
  category_ids: string[]
  sort_order: number
  enabled: boolean
  version: number
  guide: Guide | null
  draft_guide: Guide | null
}
export const blankGuide = (): Guide => ({
  academic_year: '',
  audience: '',
  source: '',
  body: '',
  updated_date: '',
  source_url: null,
})
function guide(value: unknown): Guide | null {
  if (value == null) return null
  const row = learningObject(value)
  return {
    academic_year: learningText(row['academic_year']),
    audience: learningText(row['audience']),
    source: learningText(row['source']),
    body: learningText(row['body']),
    updated_date: learningText(row['updated_date']),
    source_url: row['source_url'] == null ? null : learningText(row['source_url']),
  }
}
function entry(row: Record<string, unknown>): Entry {
  if (!Array.isArray(row['category_ids'])) return invalidLearning()
  return {
    id: resourceId(row['id']),
    code: learningText(row['code']),
    name: learningText(row['name']),
    group: enumCode(row['group'], entryGroups),
    entry_type: enumCode(row['entry_type'], entryTypes),
    category_ids: row['category_ids'].map(resourceId),
    sort_order: learningInt(row['sort_order']),
    enabled: learningBool(row['enabled']),
    version: learningInt(row['version'], 1),
    guide: guide(row['guide']),
    draft_guide: guide(row['draft_guide']),
  }
}
export function createEntriesClient(
  token: string,
  allowed: () => boolean,
  transport: typeof fetch = fetch,
) {
  const request = learningTransport(token, allowed, transport)
  async function list(query: Query, signal: AbortSignal) {
    return learningPage(await request('entries?' + learningQuery(query), signal), entry)
  }
  async function all(signal: AbortSignal) {
    const entries: Entry[] = []
    for (let page = 1; ; page++) {
      const result = await list({ page, limit: 50 }, signal)
      entries.push(...result.items)
      if (page * result.page_size >= result.total || !result.items.length) return entries
    }
  }
  async function detail(id: string, signal: AbortSignal) {
    const item = entry(learningObject(await request('entries/' + resourceId(id), signal)))
    if (item.id !== id) return invalidLearning()
    return item
  }
  async function write(
    id: string,
    action: 'update' | 'publish' | 'withdraw',
    body: Record<string, unknown>,
    key: string,
    signal: AbortSignal,
  ) {
    const url = 'entries/' + resourceId(id) + (action === 'update' ? '' : '/' + action)
    const item = entry(
      learningObject(
        await request(url, signal, learningWrite(action === 'update' ? 'PUT' : 'POST', body, key)),
      ),
    )
    if (item.id !== id) return invalidLearning()
    return item
  }
  return { list, all, detail, write }
}
