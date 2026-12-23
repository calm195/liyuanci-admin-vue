import pond from '@/assets/illustrations/share-pond.jpg'
import pavilion from '@/assets/illustrations/pavilion.png'
import box from '@/assets/illustrations/share-box.svg'
import { sections, type ShareConfig, type ShareKind } from '@/types/share-config'

export const art = { pond, pavilion }
interface Example {
  name: string
  title: string
  invite: string
  body?: string
  meta?: string[]
  reward?: string
  topic?: string
  time?: string
  help?: string
}
interface Composition extends Example {
  kind: ShareKind
  slogan: string
  intro: string
  items: { name: string; text: string }[]
  excerpt: string
}
type Pictures = {
  pond: HTMLImageElement
  hero: HTMLImageElement
  cover: HTMLImageElement
  guide?: HTMLImageElement
  box?: HTMLImageElement
}
const samples: Record<ShareKind, Example> = {
  brand: { name: '品牌分享', title: '鲤愿池', invite: '打开鲤愿池' },
  wish: {
    name: '校园心愿',
    title: '想找一位晚自习搭子',
    body: '下周想在五山校区图书馆复习高数，晚饭后到闭馆前。有同样复习计划的同学，可以一起专注学习，休息时互相讲一道题。',
    meta: ['五山校区', '组队'],
    reward: '一句真诚感谢',
    topic: '#期末复习',
    time: '12 月 13 日 22:00 截止',
    invite: '看看如何应愿',
  },
  box: {
    name: '任务盒',
    title: '请给平常的一周加一点新鲜感',
    topic: '#给我一道小任务',
    time: '5 月 18 日 20:00 开盒',
    invite: '来挂一张任务卡',
    help: '想一件在校园里就能完成的小事，写给愿主。开盒前，愿主也看不到你写的内容。',
  },
  story: {
    name: '还愿故事',
    title: '寻找一起晨读的同学',
    body: '第一天，湖边只有两个人，两本书。后来多了一把折叠椅，几杯豆浆，还有等我们读完这一页才肯走的校园猫。现在，我们每周三都在同一棵树下见。',
    meta: ['五山校区', '组队'],
    topic: '#晨读计划',
    time: '11 月 15 日还愿',
    invite: '读完整故事',
  },
  whisper: {
    name: '悄悄话',
    title: '傍晚的风刚刚好',
    body: '今天绕了点路，沿着小池塘慢慢走回宿舍。落叶在石板路上擦出一点声音，风也刚刚好。最近有点忙，终于发现哪怕只留给自己十分钟，也能慢慢把今天放下。🍂',
    help: '想回应这条心事？可以送一个抱抱，或在暖评里留一句鼓励。',
    invite: '读这条悄悄话',
  },
  guide: {
    name: '校园攻略',
    title: '第一次来五山，怎么逛校园？',
    meta: ['生活'],
    help: '打开攻略阅读图文，点收藏后可在「我的收藏」里随时找回。',
    invite: '打开图文攻略',
  },
}
const segments = (s: string) =>
  Array.from(new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(s), (v) => v.segment)
const load = (src: string) =>
  new Promise<HTMLImageElement>((yes, no) => {
    const i = new Image()
    i.onload = () => yes(i)
    i.onerror = no
    i.src = src
  })
const amber = '#ae492e',
  ink = '#2f302b',
  dim = '#605d53',
  teal = '#24695f'
const sans = '"PingFang SC","Microsoft YaHei",sans-serif',
  song = '"Songti SC","STSong","Noto Serif CJK SC",serif'
function surface(w: number, h: number) {
  const el = document.createElement('canvas')
  el.width = w * 3
  el.height = h * 3
  const ctx = el.getContext('2d')
  if (!ctx) throw new Error('当前浏览器无法绘制预览')
  const c = ctx
  c.scale(3, 3)
  c.textBaseline = 'middle'
  function rect(
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fill: string | CanvasGradient,
  ) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = fill
    c.fill()
  }
  function txt(
    s: string,
    x: number,
    y: number,
    size: number,
    color = ink,
    weight = 400,
    family = sans,
  ) {
    c.font = weight + ' ' + size + 'px ' + family
    c.fillStyle = color
    c.fillText(s, x, y)
  }
  function lines(
    s: string | undefined,
    x: number,
    y: number,
    width: number,
    size: number,
    gap: number,
    limit: number,
    color = ink,
    weight = 400,
    family = sans,
  ) {
    if (!s) return 0
    c.font = weight + ' ' + size + 'px ' + family
    const a = ['']
    for (const ch of segments(s)) {
      const i = a.length - 1
      if (c.measureText((a[i] ?? '') + ch).width <= width) {
        a[i] = (a[i] ?? '') + ch
        continue
      }
      if (i + 1 === limit) {
        const units = segments(a[i] ?? '')
        while (units.length && c.measureText(units.join('') + '…').width > width) units.pop()
        a[i] = units.join('') + '…'
        break
      }
      // 标点跟随前一个字，短末行尽量均分。每一行仍按实测字宽截断。
      if ('，。、？！：；）”」'.includes(ch)) {
        const prev = segments(a[i] ?? '')
        const last = prev.pop() ?? ''
        a[i] = prev.join('')
        a.push(last + ch)
      } else a.push(ch)
    }
    if (a.length === 2 && a[0] && a[1] && !a[1].endsWith('…') && segments(a[1]).length <= 3) {
      const first = segments(a[0]),
        end = segments(a[1])
      const split = first.lastIndexOf('，') + 1
      if (split >= first.length * 0.48 && split <= first.length * 0.72) {
        const tail = first.slice(split).concat(end)
        if (c.measureText(tail.join('')).width <= width) {
          first.splice(split)
          end.splice(0, end.length, ...tail)
        }
      }
      while (first.length > end.length + 1) {
        if (c.measureText(first.at(-1) + end.join('')).width > width) break
        end.unshift(first.pop() ?? '')
      }
      if ('，。、？！：；）”」'.includes(end[0] ?? '') && first.length)
        end.unshift(first.pop() ?? '')
      if (c.measureText(end.join('')).width <= width) a.splice(0, 2, first.join(''), end.join(''))
    }
    a.forEach((line, i) => txt(line, x, y + i * gap, size, color, weight, family))
    return a.length
  }
  function picture(
    image: HTMLImageElement,
    x: number,
    y: number,
    w: number,
    h: number,
    focus = 0.5,
  ) {
    const scale = Math.max(w / image.width, h / image.height)
    const sw = w / scale,
      sh = h / scale
    c.drawImage(image, (image.width - sw) * focus, (image.height - sh) / 2, sw, sh, x, y, w, h)
  }
  function dash(y: number) {
    c.save()
    c.setLineDash([3, 4])
    c.strokeStyle = '#d7cbb9'
    c.beginPath()
    c.moveTo(24, y)
    c.lineTo(336, y)
    c.stroke()
    c.restore()
  }
  // 运营预览只画示意图，不能生成或替换真实微信码。
  function mark(x: number, y: number) {
    c.save()
    c.translate(x, y)
    rect(-45, -45, 90, 90, 45, 'white')
    c.strokeStyle = '#40564f'
    c.lineWidth = 2.2
    c.lineCap = 'round'
    for (let j = 0; j < 43; j++) {
      c.rotate((2 * Math.PI) / 43)
      for (let i = 0; i < 4; i++) {
        if ((i * j + 3 * j + i) % 7 === 1) continue
        c.beginPath()
        c.moveTo(20 + i * 5, 0)
        c.lineTo(20 + i * 5 + ((i * 7 + j * 3) % 5), 0)
        c.stroke()
      }
    }
    c.restore()
    rect(x - 17, y - 17, 34, 34, 17, '#fceae1')
    txt('示意', x - 12, y, 12, amber, 700)
  }
  function pill(text: string, x: number, y: number, bg = '#f9ede2', fg = amber) {
    c.font = '600 13px ' + sans
    const width = c.measureText(text).width + 21
    rect(x, y - 12, width, 24, 12, bg)
    txt(text, x + 10, y, 13, fg, 600)
    return width + 7
  }
  return {
    c,
    rect,
    txt,
    lines,
    picture,
    dash,
    mark,
    pill,
    png: () => el.toDataURL('image/png'),
  }
}
function sheet(d: Composition, art: Pictures, tall: boolean): string {
  const { c, rect, txt, lines, picture, dash, mark, pill, png } = surface(360, tall ? 540 : 288)
  const { kind: k } = d,
    brand = k === 'brand',
    box = k === 'box',
    guide = k === 'guide',
    whisper = k === 'whisper',
    story = k === 'story'
  const accent = whisper || story ? teal : amber
  const paper = whisper || story ? '#f3f9f4' : '#fffbf4'
  rect(0, 0, 360, 540, 0, paper)
  if (guide && art.guide && !tall) {
    picture(art.guide, 0, 0, 360, 288)
    return png()
  }

  const head = brand ? (tall ? 187 : 185) : tall ? 143 : 105
  const photo = guide && art.guide ? art.guide : tall ? art.hero : art.cover
  picture(photo, -12, -9, 384, head + 20, 0.73)
  const veil = c.createLinearGradient(0, head * 0.49, 0, head + 12)
  veil.addColorStop(0, paper + '00')
  veil.addColorStop(1, paper)
  rect(0, head * 0.49, 360, head * 0.51 + 15, 0, veil)
  if (box && art.box) {
    rect(0, 0, 360, head + 12, 0, paper)
    c.drawImage(art.box, 176, -3, head * 1.27, head * 1.05)
  }
  if (guide || photo !== art.pond) {
    const shade = c.createLinearGradient(0, 0, 245, 0)
    shade.addColorStop(0, paper)
    shade.addColorStop(1, paper + '00')
    rect(0, 0, 245, head + 12, 0, shade)
  }
  if (brand) {
    txt('鲤愿池', 23, 65, 40, '#792e20', 800, song)
    lines(d.slogan, 25, 113, 167, 16, 24, 2, '#774735', 650)
    if (!tall) {
      lines(d.intro, 25, 204, 309, 16, 24, 3, ink, 500)
      return png()
    }
    const count = lines(d.intro, 25, 192, 310, 15, 22, 3, dim)
    const start = 192 + 22 * count + 15,
      step = Math.min(52, (413 - start) / Math.max(1, d.items.length))
    d.items.forEach((v, i) => {
      const y = start + i * step
      txt('0' + (i + 1), 25, y, 14, i % 2 ? teal : amber, 700, song)
      txt(v.name, 55, y, 15, ink, 700)
      lines(v.text, 128, y, 207, 12, 16, 2, dim)
    })
  } else {
    txt('鲤愿池', 23, 30, 17, accent, 800, song)
    rect(24, 50, 20, 2, 1, accent)
    txt(d.name, 23, head - 20, tall ? 29 : 24, accent, 800, song)
    const start = tall ? 163 : 128
    const rows = lines(d.title, 23, start, 314, tall ? 24 : 22, tall ? 33 : 29, 2, ink, 750)
    const y = start + (rows - 1) * (tall ? 33 : 29) + (tall ? 40 : 36)
    if (box) {
      txt(d.time ?? '', 24, y, tall ? 18 : 16, accent, 700)
      if (tall) lines(d.help, 24, y + 46, 312, 16, 27, 4, dim)
      else txt(d.invite, 24, 249, 17, ink, 650)
    } else if (whisper) {
      lines(d.excerpt, 24, y, 312, tall ? 16 : 14, tall ? 25 : 21, tall ? 4 : 3, dim)

      if (tall) lines(d.help, 24, 375, 312, 14, 21, 2, teal, 600)
    } else if (guide) {
      pill(d.meta?.[0] || '校园攻略', 24, y)
      lines(d.help, 24, y + 46, 310, 16, 26, 3, dim)
    } else {
      let x = 24
      for (const tag of d.meta || []) x += pill(tag, x, y, story ? '#deefe9' : '#f8e9db', accent)
      if (d.topic) txt(d.topic, x + 2, y, 14, teal, 600)
      if (tall) {
        const top = y + (x > 24 || d.topic ? 39 : 0)
        if (d.excerpt) lines(d.excerpt, 24, top, 312, 16, 25, story ? 5 : 4, dim)
        else
          lines(
            story
              ? '心愿后来怎么样了？扫码读一读愿主亲自写下的后续。'
              : '扫码读完整心愿。想帮忙的话，在详情页点「我来应愿」，写下你的想法。',
            24,
            top,
            310,
            16,
            26,
            3,
            dim,
          )
        if (d.reward) txt('报答  ·  ' + d.reward, 24, 380, 14, dim, 600)
        if (d.time) txt(d.time, 24, 405, 15, accent, 650)
      } else {
        txt(story ? '来看心愿的后续' : d.time || d.invite, 24, 247, 16, accent, 650)
      }
    }
    if (!tall) return png()
  }
  dash(428)
  txt(d.invite, 24, 471, 19, accent, 700)
  txt('微信扫码或长按识别小程序码', 24, 502, 13, dim, 500)
  mark(291, 484)
  return png()
}

/** 只用固定样例校对版式，不查询真实发帖人、投稿内容或小程序码。 */
export async function renderSharePreview(
  kind: ShareKind,
  config: ShareConfig,
  hero: string,
  tall: boolean,
) {
  const sample = samples[kind]
  const text = sample.body ?? ''
  const short = segments(text)
  const excerpt =
    kind === 'whisper'
      ? short.slice(0, 60).join('') + (short.length > 60 ? '…' : '')
      : (kind === 'wish' || kind === 'story') && config.excerpts[kind]
        ? text
        : ''
  const data: Composition = {
    ...sample,
    kind,
    excerpt,
    slogan: config.slogan,
    intro: config.intro,
    items: config.sections
      .filter((s) => s.enabled)
      .map((s) => ({ name: sections[s.key], text: s.description })),
  }
  const base = await load(pond)
  const custom = kind === 'brand' && hero !== pond ? await load(hero) : base
  const pictures: Pictures = {
    pond: base,
    hero: custom,
    cover: config.native_cover === 'builtin' ? base : custom,
  }
  if (kind === 'guide') pictures.guide = await load(pavilion)
  if (kind === 'box') pictures.box = await load(box)
  const title =
    kind === 'brand'
      ? config.native_title
      : kind === 'box'
        ? sample.invite + ' · ' + sample.title
        : sample.title
  return { title, image: sheet(data, pictures, tall) }
}
