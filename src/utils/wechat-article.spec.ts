import { expect, it } from 'vitest'
import { officialArticleURL } from './wechat-article'

it.each([
  'https://mp.weixin.qq.com/s/Ab_1-X',
  'https://mp.weixin.qq.com:443/s/Ab_1-X#锚点',
  'HTTPS://MP.WEIXIN.QQ.COM/s/Ab_1-X',
  'https://mp.weixin.qq.com/s?__biz=a&mid=1&idx=1&sn=c%3Bb',
  'https://mp.weixin.qq.com/mp/appmsg/show?__biz=a&mid=1&idx=1&sn=c',
])('正式文章地址按原串保留 %s', (link) => {
  expect(officialArticleURL(` ${link} `)).toBe(link)
  expect(officialArticleURL(`\u3000\uFEFF${link}\u3000`)).toBe(link)
})

it.each([
  'http://mp.weixin.qq.com/s/Ab_1-X',
  'https://mp.weixin.qq.com@other.example/s/Ab_1-X',
  'https://mp.weixin.qq.com:444/s/Ab_1-X',
  'https://mp.weixin.qq.com/tmp/../s/Ab_1-X',
  'https://mp.weixin.qq.com/%2e/s/Ab_1-X',
  'https://mp.weixin.qq.com/s/Ab_1-\nX',
  'https://mp.weixin.qq.com/s/Ab_1-\rX',
  'https://mp.weixin.qq.com/s/Ab_1-X?previewkey=x',
  'https://mp.weixin.qq.com/s/Ab_1-X?%70review=x',
  'https://mp.weixin.qq.com/s/Ab_1-X?a=x;b=y',
  'https://mp.weixin.qq.com/s/Ab_1-X?a=%ff',
  'https://mp.weixin.qq.com/s/Ab_1-X#%',
  'https://mp.weixin.qq.com/s?__biz=a&mid=1&mid=2&idx=1&sn=c',
  'https://mp.weixin.qq.com/s?__biz=a&mid=1&idx=1&sn=+',
  'https://mp.weixin.qq.com/s?__biz=a&mid=1&idx=1',
])('拒绝非正式文章地址 %s', (link) => {
  expect(officialArticleURL(link)).toBeNull()
})
