<script setup lang="ts">
import { computed, ref } from 'vue'
import { categoryNames } from '@/services/guide-snapshot'
import type { GuideBlock, GuideImageVariant, GuideSnapshot } from '@/services/guide-snapshot'
import type { GuideImageState } from '@/composables/useGuideSnapshotImages'

const props = defineProps<{
  snapshot: GuideSnapshot | null
  heading: string
  preview: ReadonlyMap<string, GuideImageState>
  original: ReadonlyMap<string, GuideImageState>
}>()
const emit = defineEmits<{
  loadImage: [id: string, variant: GuideImageVariant]
  reload: []
}>()
type ListItem = Extract<GuideBlock, { type: 'list_item' }>
type Flow =
  | Exclude<GuideBlock, ListItem | { type: 'image' }>
  | { type: 'list'; ordered: boolean; items: ListItem[] }
  | { type: 'image'; imageId: string; caption: string; position: number }
  | { type: 'appendix' }

const content = computed(() => {
  const snapshot = props.snapshot
  if (!snapshot?.blocks) return []
  const rendered: Flow[] = []
  const inline = new Set<string>()
  for (const block of snapshot.blocks) {
    if (block.type === 'image') {
      rendered.push({ ...block, position: snapshot.imageIds.indexOf(block.imageId) })
      inline.add(block.imageId)
    } else if (block.type === 'list_item') {
      const last = rendered.at(-1)
      if (last?.type === 'list' && last.ordered === block.ordered) last.items.push(block)
      else rendered.push({ type: 'list', ordered: block.ordered, items: [block] })
    } else rendered.push(block)
  }
  const remaining = snapshot.imageIds.flatMap((imageId, position): Flow[] =>
    inline.has(imageId) ? [] : [{ type: 'image', imageId, position, caption: '' }],
  )
  if (remaining.length) rendered.push({ type: 'appendix' }, ...remaining)
  return rendered
})
const unavailable = computed(() => {
  const snapshot = props.snapshot
  return (
    snapshot &&
    (snapshot.blocks === null ||
      !snapshot.validImages ||
      snapshot.imageIds.some((id) => props.preview.get(id)?.state === 'missing'))
  )
})
const originalIndex = ref<number | null>(null)
function showOriginal(index: number, id: string) {
  originalIndex.value = index
  emit('loadImage', id, 'original')
}
function imageState(id: string, index: number) {
  return (originalIndex.value === index ? props.original : props.preview).get(id)
}
function imageSource(id: string, index: number) {
  const state = imageState(id, index)
  return state?.state === 'ready' ? state.url : undefined
}
</script>

<template>
  <section class="workflow-box guide-snapshot" :aria-label="heading">
    <h3>{{ heading }}</h3>
    <template v-if="snapshot">
      <dl class="guide-metadata">
        <dt>标题</dt>
        <dd>{{ snapshot.title }}</dd>
        <dt>分类</dt>
        <dd>{{ categoryNames[snapshot.category] }}</dd>
        <dt>版本</dt>
        <dd>{{ snapshot.revision }}</dd>
      </dl>
      <p v-if="snapshot.blocks === null" class="experience-inline-error" role="alert">
        正文格式异常，请重新读取详情。
      </p>
      <p v-else-if="!snapshot.validImages" class="experience-inline-error" role="alert">
        配图资料异常，请重新读取详情。
      </p>
      <button v-if="unavailable" type="button" @click="emit('reload')">重新读取详情</button>
      <div class="guide-body">
        <template v-for="(block, index) in content" :key="index">
          <figure v-if="block.type === 'image'" class="guide-figure">
            <img
              v-if="imageSource(block.imageId, index)"
              :src="imageSource(block.imageId, index)"
              :alt="block.caption || `配图 ${block.position + 1}`"
              referrerpolicy="no-referrer"
            />
            <p v-else role="status" class="experience-muted">
              {{
                {
                  loading: '正在读取配图…',
                  decoding: '正在解码配图…',
                  ready: '',
                  missing: '配图缺失',
                  failed: '配图读取或解码失败',
                }[imageState(block.imageId, index)?.state ?? 'loading']
              }}
            </p>
            <figcaption>
              <span>图片 {{ block.position + 1 }}{{ block.position === 0 ? ' · 封面' : '' }}</span>
              <p v-if="block.caption">{{ block.caption }}</p>
            </figcaption>
            <button
              v-if="imageState(block.imageId, index)?.state === 'failed'"
              type="button"
              @click="
                emit('loadImage', block.imageId, originalIndex === index ? 'original' : 'preview')
              "
            >
              重试图片
            </button>
            <button v-if="originalIndex === index" type="button" @click="originalIndex = null">
              返回预览
            </button>
            <button
              v-else-if="preview.get(block.imageId)?.state === 'ready'"
              type="button"
              @click="showOriginal(index, block.imageId)"
            >
              查看原图
            </button>
          </figure>
          <h4 v-else-if="block.type === 'appendix'" class="guide-appendix">文末配图</h4>
          <div v-else-if="block.type === 'blank'" class="guide-empty-line" aria-hidden="true" />
          <component :is="block.ordered ? 'ol' : 'ul'" v-else-if="block.type === 'list'">
            <li v-for="item in block.items" :key="block.items.indexOf(item)">
              <component
                :is="span.bold ? 'strong' : 'span'"
                v-for="(span, part) in item.spans"
                :key="part"
                >{{ span.text }}</component
              >
            </li>
          </component>
          <component
            :is="
              block.type === 'heading'
                ? block.level === 2
                  ? 'h4'
                  : 'h5'
                : block.type === 'quote'
                  ? 'blockquote'
                  : 'p'
            "
            v-else
            ><component
              :is="span.bold ? 'strong' : 'span'"
              v-for="(span, part) in block.spans"
              :key="part"
              >{{ span.text }}</component
            ></component
          >
        </template>
      </div>
      <p v-if="!snapshot.imageIds.length" class="experience-muted">无配图</p>
    </template>
    <p v-else class="experience-muted">尚无获批版</p>
  </section>
</template>

<style scoped>
.guide-snapshot {
  min-width: 0;
}
.guide-metadata {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0.4rem 0.75rem;
}
.guide-metadata dd {
  margin: 0;
  overflow-wrap: anywhere;
}
.guide-body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.6;
}
.guide-body :is(p, blockquote, ol, ul) {
  margin: 0;
}
.guide-body :is(h4, h5) {
  margin: 0.65em 0 0.2em;
}
.guide-body blockquote {
  padding: 0.25rem 0.65rem;
  border-inline-start: 3px solid var(--border-color);
}
.guide-body .guide-appendix {
  margin-top: 1rem;
}
.guide-empty-line {
  min-height: 1.6em;
}
.guide-figure {
  margin: 0.75rem 0;
}
.guide-figure img {
  display: block;
  max-width: 100%;
  max-height: 320px;
  margin: 0 auto;
  border-radius: 0.5rem;
  object-fit: contain;
}
.guide-figure figcaption {
  color: var(--text-secondary);
  font-size: 0.85rem;
}
.guide-figure button {
  margin-top: 0.25rem;
}
</style>
