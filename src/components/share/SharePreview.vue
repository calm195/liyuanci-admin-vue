<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import ShareIcon from './ShareIcon.vue'
import ShareBrandPreview from './ShareBrandPreview.vue'
import { art, renderSharePreview } from '@/utils/share-preview'
import {
  defaults,
  kinds,
  type ShareKind,
  type ShareConfig,
  type ShareTab,
} from '@/types/share-config'
const props = defineProps<{
  tab: ShareTab
  config: ShareConfig
  published: ShareConfig
  hero: string
  onlineHero: string
  canEdit: boolean
}>()
const sample = defineModel<ShareKind | 'browse' | 'cold'>({ required: true })
const compare = ref(false)
const config = computed(() =>
  sample.value === 'cold' ? defaults : compare.value ? props.published : props.config,
)
const hero = computed(() =>
  sample.value === 'cold' ? art.pond : compare.value ? props.onlineHero : props.hero,
)
const kind = computed(() =>
  sample.value === 'browse' || sample.value === 'cold' ? 'brand' : sample.value,
)
const disabled = computed(() => props.tab === 'poster' && !config.value.posters[kind.value])
const result = ref<{ title: string; image: string }>()
const failed = ref(false)
const retry = ref(0)
const caption = computed(() =>
  props.tab === 'brand'
    ? sample.value === 'cold'
      ? '首次进入没有缓存，展示包内默认内容。'
      : sample.value === 'browse'
        ? '单页只读，使用本地配置与可用素材。'
        : '布局供校对文案，手机端细节见小程序。'
    : props.tab === 'native'
      ? '好友消息样例，标题行数以微信显示为准。'
      : '单张 PNG 图片 · 示例小程序码不可扫描',
)
watch(
  () => props.config,
  () => {
    compare.value = false
  },
  { deep: true },
)
watch(
  [config, hero, kind, retry],
  (_, __, cleanup) => {
    result.value = undefined
    failed.value = false
    if (props.tab === 'brand' || disabled.value) return
    let current = true
    const timer = globalThis.setTimeout(() => {
      void renderSharePreview(kind.value, config.value, hero.value, props.tab === 'poster')
        .then((value) => {
          if (current) result.value = value
        })
        .catch(() => {
          if (current) failed.value = true
        })
    }, 45)
    cleanup(() => {
      current = false
      globalThis.clearTimeout(timer)
    })
  },
  { deep: true, immediate: true },
)
</script>
<template>
  <section class="panel mini">
    <div class="horizontal">
      <h2>{{ compare ? '线上预览' : '实时预览' }}</h2>
      <select id="sample" v-model="sample" aria-label="选择预览样例">
        <option
          v-for="(text, key) in tab === 'brand'
            ? { brand: '完整模式', browse: '朋友圈单页', cold: '首次打开' }
            : kinds"
          :key="key"
          :value="key"
        >
          {{ text }}
        </option>
      </select>
    </div>
    <div id="preview">
      <ShareBrandPreview
        v-if="tab === 'brand'"
        :config="config"
        :hero="hero"
        :full="sample === 'brand'"
      />
      <div v-else-if="disabled" class="empty-box">
        <ShareIcon name="eye" :size="30" />
        <h2>已关闭{{ kinds[kind] }}海报</h2>
        不再生成新图，原生卡片仍可用。
      </div>
      <div v-else-if="failed" class="empty-box">
        预览未生成。<button class="link" @click="retry++">重试</button>
      </div>
      <div v-else-if="!result" class="empty-box">正在生成预览…</div>
      <div v-else-if="tab === 'native'" class="sample wallet">
        <div class="wxbrand"><img src="@/assets/brand-koi.png" alt="" />鲤愿池</div>
        <h3>{{ result.title }}</h3>
        <img class="card" :src="result.image" alt="好友卡片" />
        <div class="wxfooter">小程序</div>
      </div>
      <img v-else class="poster-image" :src="result.image" :alt="kinds[kind] + '海报'" />
    </div>
    <div class="hint">{{ disabled || failed ? '' : caption }}</div>
    <button v-if="canEdit" id="compare" class="link" @click="compare = !compare">
      {{ compare ? '回到编辑预览' : '查看当前线上效果' }}<ShareIcon name="arrow" :size="14" />
    </button>
  </section>
</template>
