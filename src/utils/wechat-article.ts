/** 从表单原串校验微信正式文章地址，避免浏览器路径归一化掩盖非法输入。 */
export function officialArticleURL(input: string): string | null {
  const value = input.replace(/^[\p{White_Space}\uFEFF]+|[\p{White_Space}\uFEFF]+$/gu, '')
  if (
    /[\\\p{White_Space}\uFEFF]/u.test(value) ||
    [...value].some((ch) => ch < ' ' || ch === '\x7f')
  )
    return null
  const match = /^https:\/\/mp\.weixin\.qq\.com(?::443)?(\/[^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(
    value,
  )
  const path = match?.[1]
  if (!path || !match) return null
  const query = match[2] ?? ''
  if (query.includes(';')) return null
  let params: URLSearchParams
  try {
    decodeURIComponent(value)
    params = new URLSearchParams(query)
  } catch {
    return null
  }
  if (
    ['tempkey', 'preview', 'is_preview', 'appmsg_token', 'previewkey'].some((key) =>
      params.has(key),
    )
  )
    return null
  if (/^\/s\/[A-Za-z0-9_-]+$/u.test(path)) return value
  if (path !== '/s' && path !== '/mp/appmsg/show') return null
  for (const key of ['__biz', 'mid', 'idx', 'sn']) {
    const [part, ...duplicates] = params.getAll(key)
    if (!part || !/[^\p{White_Space}\uFEFF]/u.test(part) || duplicates.length) return null
  }
  return value
}
