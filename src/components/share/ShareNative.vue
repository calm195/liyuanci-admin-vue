<script setup lang="ts">
import type { ShareConfig } from '@/types/share-config'
import ShareTextField from './ShareTextField.vue'
const config = defineModel<ShareConfig>({ required: true })
defineProps<{ locked: boolean; error?: string | undefined }>()
const rules = {
  心愿与还愿: '按公开版展示标题和可用标签。原生卡片不取正文。',
  任务盒: '显示公开标题、开盒时间和对应阶段的邀请语。',
  悄悄话: '广场使用通用卡，详情重新核实已审摘要。',
  校园攻略: '只使用公开标题与可用首图。首图失效回到品牌封面。',
}
</script>
<template>
  <section class="panel form-grid">
    <h2>品牌卡片</h2>
    <ShareTextField
      id="native_title"
      v-model="config.native_title"
      label="品牌分享标题"
      :max="32"
      :disabled="locked"
      :error="error"
    />
    <label class="field"
      >品牌封面<select id="cover" v-model="config.native_cover" :disabled="locked">
        <option value="hero">跟随品牌主图</option>
        <option value="builtin">始终使用内置锦鲤图</option>
      </select></label
    >
    <div class="hint">
      品牌分享与无可用内容的转发使用这张卡。好友点击直达首页，朋友圈打开品牌预览。
    </div>
    <div class="line"></div>
    <h2>内容分享规则</h2>
    <div v-for="(rule, name) in rules" :key="name" class="rule">
      <b>{{ name }}</b
      ><span class="muted">{{ rule }}</span>
    </div>
    <p class="note">不能替换原帖、设置外部链接或附加账号信息。</p>
  </section>
</template>
