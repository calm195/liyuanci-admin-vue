<script setup lang="ts">
import { kinds, type ShareConfig, type ShareKind } from '@/types/share-config'
const config = defineModel<ShareConfig>({ required: true })
defineProps<{ locked: boolean }>()
const emit = defineEmits<{ sample: [kind: ShareKind] }>()
const guides = {
  brand: '使用品牌页主图和已开启的栏目。',
  wish: '校区、分类、话题、报答与截止时间。',
  story: '原心愿标题、话题和还愿日期。',
  box: '开盒时间、阶段邀请和参与指引。',
  whisper: '最多 60 字的公开摘要与回应指引。',
  guide: '公开标题、可用首图、分类与阅读指引。',
}
function toggle(key: ShareKind) {
  config.value.posters[key] = !config.value.posters[key]
  emit('sample', key)
}
</script>
<template>
  <section class="panel form-grid">
    <div class="horizontal">
      <h2>允许生成海报的内容</h2>
      <span class="hint">原生分享独立保留</span>
    </div>
    <div>
      <div v-for="(name, key) in kinds" :key="key" class="poster-row">
        <button
          type="button"
          class="switch"
          role="switch"
          :aria-label="name + '海报'"
          :data-flip="'post-' + key"
          :aria-checked="config.posters[key]"
          :disabled="locked"
          @click="toggle(key)"
        ></button>
        <div>
          <h3>{{ name }}</h3>
          <p class="hint">{{ guides[key] }}</p>
        </div>
        <label v-if="key === 'wish' || key === 'story'"
          ><input
            v-model="config.excerpts[key]"
            type="checkbox"
            :data-excerpt="key"
            :aria-label="name + '附公开摘录'"
            :disabled="locked || !config.posters[key]"
            @change="emit('sample', key)"
          />附公开摘录</label
        >
      </div>
    </div>
    <p class="note">
      关闭后停止生成该类新海报。已转发的图片无法收回，扫码仍会重新核对原帖。小程序码由系统生成。
    </p>
  </section>
</template>
