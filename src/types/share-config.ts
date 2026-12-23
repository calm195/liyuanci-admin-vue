export const sections = { wish: '心愿广场', whisper: '悄悄话', guide: '校园攻略', story: '还愿墙' }
export const kinds = {
  brand: '品牌',
  wish: '心愿',
  story: '还愿故事',
  box: '任务盒',
  whisper: '悄悄话',
  guide: '校园攻略',
}
export const tabs = { brand: '品牌页', native: '原生分享', poster: '分享海报', history: '发布记录' }
export type ShareTab = keyof typeof tabs
export type ShareKind = keyof typeof kinds
export type ShareSection = { key: keyof typeof sections; enabled: boolean; description: string }
export type ShareHero = { builtin: 'pond' | 'pavilion' } | { image_asset_id: string }
export interface ShareConfig {
  slogan: string
  intro: string
  home_label: string
  hero: ShareHero
  native_title: string
  native_cover: 'hero' | 'builtin'
  sections: ShareSection[]
  posters: Record<ShareKind, boolean>
  excerpts: Record<'wish' | 'story', boolean>
}
export const defaults: ShareConfig = {
  slogan: '在校园里，遇见同路人',
  intro: '找个搭子、说说心事，读一篇同学写的校园攻略。',
  home_label: '进入鲤愿池',
  hero: { builtin: 'pond' },
  native_title: '鲤愿池 · 在校园里，遇见同路人',
  native_cover: 'hero',
  sections: [
    { key: 'wish', enabled: true, description: '找搭子、发心愿，回应同学的期待' },
    { key: 'whisper', enabled: true, description: '说说心事，给彼此一个抱抱' },
    { key: 'guide', enabled: true, description: '看同学整理的生活与学习经验' },
    { key: 'story', enabled: true, description: '读一读心愿实现后的故事' },
  ],
  posters: { brand: true, wish: true, story: true, box: true, whisper: true, guide: true },
  excerpts: { wish: false, story: false },
}
export interface ShareWorkspace {
  published: ShareConfig
  revision: number
  publishedAssetValid: boolean
  capabilities: { edit: boolean; publish: boolean; rollback: boolean; assets: boolean }
  draft?: {
    config: ShareConfig
    version: number
    base: number
    stale: boolean
    assetValid: boolean
  }
}
export interface ShareRelease {
  revision: number
  publishedAt: string
  operator: string
  reason: string
  restorable: boolean
  assetValid: boolean
  config: ShareConfig
}
export type ShareCommand = {
  expected_version: number
  expected_revision: number
} & (
  | { action: 'save_draft'; config: ShareConfig; rebase_from?: number }
  | { action: 'publish'; reason: string }
  | { action: 'rollback'; source_revision: number; reason: string }
)
