import { createPinia, setActivePinia } from 'pinia'
import { useDictionariesStore } from '@/stores/dictionaries'
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import WordlistMatches from './WordlistMatches.vue'
import WordlistEvidence from './WordlistEvidence.vue'
import { parseWordlistEvidence } from '@/services/wordlists'

it('审核人看见所有话题和微信复核原因，词库按对应话题的原文定位', () => {
  const wire = {
    engine_version: 'v1',
    crisis_version: '1',
    school_version: '2',
    ordinary_version: '3',
    topic_version: { topics: ['#图书馆', '＃𠮷校园'], title_topics: ['#图书馆'] },
    wechat_manual_review: true,
    matches: [
      {
        source: 'custom',
        kind: 'school',
        word: '校园',
        disposition: 'review',
        field: 'topic',
        topic_number: 2,
        start: 3,
        end: 5,
      },
    ],
  }
  const view = mount(WordlistEvidence, {
    props: { evidence: parseWordlistEvidence(wire), body: '仅有正文' },
  })
  expect(view.findAll('ol li').map((row) => row.text())).toEqual(['#图书馆', '＃𠮷校园'])
  expect(view.text()).toContain('微信文本检测要求人工复核')
  expect(view.get('mark').text()).toBe('校园')
  expect(view.get('tbody').text()).toContain('话题 2 · 3–5')
  expect(() =>
    parseWordlistEvidence({ ...wire, topic_version: { topics: ['#其他'], title_topics: [] } }),
  ).toThrow('话题命中位置')
})

it('用中文展示内置词库命中标签，并保留未识别的标签', () => {
  const pinia = createPinia()
  setActivePinia(pinia)
  useDictionariesStore().accept({
    version: 1,
    items: [
      {
        type: 'builtin_wordlist_label',
        code: 'inappropriate_oral',
        label: '低俗口头语',
        sort_order: 0,
        enabled: true,
      },
    ],
  })
  const match = {
    word: '示例',
    source: 'builtin',
    kind: 'builtin',
    disposition: 'hint',
    start: 0,
    end: 2,
  } as const
  const wrapper = mount(WordlistMatches, {
    global: { plugins: [pinia] },
    props: {
      matches: [
        { ...match, label: 'inappropriate_oral' },
        { ...match, label: 'future_label' },
      ],
    },
  })

  const labels = wrapper.findAll('tbody td span').map((cell) => cell.text())
  expect(labels).toEqual(['· 低俗口头语', '· future_label'])
})

it('评论原文含表情，显示字段和 UTF-16 半开区间，不从替换后的昵称或正文取片段', () => {
  const match = {
    source: 'custom',
    kind: 'school',
    disposition: 'review',
    word: '合成',
    start: 2,
    end: 4,
  } as const
  const view = mount(WordlistMatches, {
    props: {
      positionsOnly: true,
      body: '🐟错位正文',
      matches: [
        { ...match, field: 'nickname' },
        { ...match, field: 'body' },
      ],
    },
  })
  expect(view.get('thead').text()).toContain('UTF-16')
  expect(view.get('tbody').text()).toContain('资料昵称 [2, 4)')
  expect(view.get('tbody').text()).toContain('正文 [2, 4)')
  expect(view.find('mark').exists()).toBe(false)
})
