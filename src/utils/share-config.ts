import { sections, kinds, type ShareHero, type ShareConfig } from '@/types/share-config'

export const fields = [
  ['slogan', '副标语', 16],
  ['intro', '品牌介绍', 48],
  ['home_label', '首页按钮', 10],
  ['native_title', '品牌分享标题', 32],
] as const
export function textIssue(value: string, max: number) {
  const trimmed = value.trim()
  if (!trimmed || [...trimmed].length > max) return '请填写 1–' + max + ' 个字。'
  if (
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}<>{}]|(?:[a-z][a-z0-9+.-]*:\/\/|www\.|[\w-]+\.[a-z]{2,}\b|(?:\d{1,3}\.){3}\d{1,3}|javascript:|data:)/iu.test(
      value,
    )
  )
    return '请使用单行纯文本，不含链接、标记或插值。'
  return ''
}
export function issues(c: ShareConfig) {
  const list: Record<string, string> = {}
  for (const [key, , max] of fields) {
    const problem = textIssue(c[key], max)
    if (problem) list[key] = problem
  }
  for (const s of c.sections) {
    const problem = textIssue(s.description, 24)
    if (problem) list['item-' + s.key] = problem
  }
  return list
}
export function cleanDraft(c: ShareConfig): ShareConfig {
  const draft = {
    ...c,
    hero: { ...c.hero },
    posters: { ...c.posters },
    excerpts: { ...c.excerpts },
    sections: c.sections.map((s) => ({ ...s, description: s.description.trim() })),
  }
  for (const [key] of fields) draft[key] = draft[key].trim()
  return draft
}
export function heroName(hero: ShareHero) {
  if ('builtin' in hero) return hero.builtin === 'pond' ? '锦鲤荷塘' : '湖心亭'
  return '素材库图片 · ' + hero.image_asset_id
}
export function imageId(hero: ShareHero) {
  return 'image_asset_id' in hero ? hero.image_asset_id : ''
}

export function summary(c: ShareConfig) {
  const out: Record<string, string> = {}
  for (const [k, name] of fields) out[name] = c[k]
  out['品牌主图'] = heroName(c.hero)
  out['原生封面'] = c.native_cover === 'hero' ? '跟随品牌主图' : '内置锦鲤图'
  out['展示栏目'] = c.sections
    .map((s) => sections[s.key] + (s.enabled ? '' : '（关闭）'))
    .join('、')
  for (const s of c.sections) out[sections[s.key]] = s.description
  for (const k of ['brand', 'wish', 'story', 'box', 'whisper', 'guide'] as const) {
    const name = kinds[k],
      on = c.posters[k]
    out[name + '海报'] = on ? '开启' : '关闭'
    if (k === 'wish' || k === 'story') out[name + '摘录'] = c.excerpts[k] ? '开启' : '关闭'
  }
  return out
}
export function differences(before: ShareConfig, after: ShareConfig) {
  const a = summary(before),
    b = summary(after)
  return Object.entries(a)
    .filter(([key, value]) => b[key] !== value)
    .map(([label, first]) => ({ label, first, second: b[label] }))
}
