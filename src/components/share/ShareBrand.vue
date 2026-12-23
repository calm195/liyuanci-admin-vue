<script setup lang="ts">
import { sections, type ShareConfig } from '@/types/share-config'
import ShareIcon from './ShareIcon.vue'
import ShareTextField from './ShareTextField.vue'
const config = defineModel<ShareConfig>({ required: true })
defineProps<{
  locked: boolean
  canEdit: boolean
  hero: string
  heroName: string
  hint: string
  errors: Record<string, string>
}>()
const emit = defineEmits<{ choose: []; minimum: [] }>()
function toggle(i: number) {
  const s = config.value.sections[i]
  if (!s) return
  if (s.enabled && config.value.sections.filter((x) => x.enabled).length === 1) {
    emit('minimum')
    return
  }
  s.enabled = !s.enabled
}
function move(i: number, d: number) {
  const rows = config.value.sections
  if (!rows[i + d]) return
  const item = rows.splice(i, 1)[0]
  if (item) rows.splice(i + d, 0, item)
}
</script>
<template>
  <section class="panel form-grid">
    <div class="horizontal">
      <h2>品牌信息</h2>
      <span class="muted small">名称固定为鲤愿池</span>
    </div>
    <div class="media-row">
      <img :src="hero" alt="品牌主图" />
      <div>
        <b>{{ heroName }}</b>
        <div class="hint">{{ hint }}</div>
      </div>
      <button v-if="canEdit" id="choose" class="link" :disabled="locked" @click="emit('choose')">
        更换主图
      </button>
    </div>
    <div class="captions">
      <ShareTextField
        id="slogan"
        v-model="config.slogan"
        label="副标语"
        :max="16"
        :disabled="locked"
        :error="errors['slogan']"
      />
      <ShareTextField
        id="home_label"
        v-model="config.home_label"
        label="首页按钮"
        :max="10"
        :disabled="locked"
        :error="errors['home_label']"
      />
    </div>
    <ShareTextField
      id="intro"
      v-model="config.intro"
      label="品牌介绍"
      :max="48"
      :disabled="locked"
      :error="errors['intro']"
    />
    <div class="line"></div>
    <div class="horizontal">
      <h2>展示栏目</h2>
      <span class="hint">至少显示一项，每项说明限 24 字</span>
    </div>
    <div class="toggles">
      <div v-for="(s, i) in config.sections" :key="s.key" class="sectionline">
        <label
          ><button
            class="switch"
            type="button"
            role="switch"
            :aria-label="sections[s.key]"
            :data-flip="'item-' + s.key"
            :aria-checked="s.enabled"
            :disabled="locked"
            @click="toggle(i)"
          ></button
          >{{ sections[s.key] }}</label
        >
        <ShareTextField
          :id="'item-' + s.key"
          v-model="s.description"
          :label="sections[s.key] + '说明'"
          :max="24"
          :disabled="locked"
          :error="errors['item-' + s.key]"
          compact
        />
        <div class="arrows">
          <button
            v-for="d in [-1, 1]"
            :key="d"
            class="round"
            :data-move="i + ':' + d"
            :aria-label="(d === 1 ? '下' : '上') + '移' + sections[s.key]"
            :disabled="locked || !config.sections[i + d]"
            @click="move(i, d)"
          >
            <ShareIcon name="arrow" :size="17" />
          </button>
        </div>
      </div>
    </div>
    <p class="hint">栏目名称和去向固定，关闭栏目只影响品牌页与品牌海报。</p>
  </section>
</template>
