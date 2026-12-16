<script setup lang="ts">
import { computed, ref, shallowRef, onMounted } from 'vue'
import { useAdminStore } from '@/stores/admin'
import { useAdminWorkspace, reviewErrorMessage } from '@/composables/useAdminWorkspace'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { useUnsavedChanges } from '@/composables/useUnsavedChanges'
import { ApiError } from '@/services/admin'
import { careIssue, careResources, careRequest } from '@/services/care-resources'
import type { CareAttempt, CareChannel, CareDraft, CareView } from '@/services/care-resources'
import CarePreview from '@/components/CarePreview.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import FloatingNotice from '@/components/FloatingNotice.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'

const admin = useAdminStore()
const active = shallowRef<CareView>()
const comparison = shallowRef<CareView>()
const historySample = shallowRef<CareView>()
const previous = computed(() => historySample.value ?? active.value)
const draft = ref<CareDraft>()
const busy = ref(false)
const issue = ref('')
const checking = ref(false)
const acknowledged = ref(false)
const attempt = shallowRef<CareAttempt>()
const conflict = ref(false)
const tab = ref(0)
const previews = ['公共目录', '本人关怀卡', '已发旧卡示例']
const workspace = useAdminWorkspace(() => {
  active.value = undefined
  historySample.value = undefined
  comparison.value = undefined
  draft.value = undefined
  attempt.value = undefined
  checking.value = false
  issue.value = ''
  conflict.value = false
  busy.value = false
}, 'super_admin')
const { feedback, run } = useOperationFeedback(
  () => !!issue.value,
  () => issue.value,
)

function blank(kind: CareChannel['kind'], use: CareChannel['use']): CareChannel {
  return { kind, use, label: '', contact: '', source_url: '' }
}
function editable(view: CareView): CareDraft {
  const channels = view.channels.map((c) => ({ ...c }))
  if (!channels.some((c) => c.kind === 'hotline'))
    channels.push(blank('hotline', 'hotline_24_hours'))
  if (!channels.some((c) => c.kind === 'school_appointment'))
    channels.push(blank('school_appointment', 'appointment'))
  return { channels, verified_on: view.verified_on, notice: view.notice }
}
const dirty = computed(
  () => active.value && JSON.stringify(editable(active.value)) !== JSON.stringify(draft.value),
)
const locked = computed(() => busy.value || !!attempt.value)
const confirmLeave = useUnsavedChanges(
  () => !!dirty.value || !!attempt.value,
  '放弃尚未发布的关怀资料？',
  { busy: () => locked.value },
)
function install(view: CareView) {
  if (active.value && active.value.version !== view.version) historySample.value = active.value
  active.value = view
  comparison.value = undefined
  draft.value = editable(view)
  conflict.value = false
  tab.value = 0
}
async function load(compare = false) {
  if (locked.value || !workspace.allowed()) return
  busy.value = true
  issue.value = ''
  await workspace.run(
    (signal) => careResources(admin.session?.token ?? '', signal),
    (view) => {
      if (compare) comparison.value = view
      else install(view)
    },
    (err) => {
      issue.value = reviewErrorMessage(err)
    },
    () => {
      busy.value = false
    },
  )
}
async function reset() {
  if (await confirmLeave()) await run(() => load(), '已读取当前配置')
}
function adopt(keep: boolean) {
  const fresh = comparison.value
  if (!fresh) return
  if (!keep) install(fresh)
  else {
    active.value = fresh
    comparison.value = undefined
    conflict.value = false
  }
  issue.value = ''
}
function confirm() {
  if (!draft.value || locked.value || conflict.value) return
  issue.value = careIssue(draft.value)
  if (issue.value) return
  acknowledged.value = false
  checking.value = true
}
async function publish() {
  if (!active.value || !draft.value || busy.value || conflict.value || !workspace.allowed()) return
  if (!attempt.value) {
    if (!checking.value || !acknowledged.value || careIssue(draft.value)) return
    attempt.value = careRequest(active.value, draft.value)
  }
  checking.value = false
  const request = attempt.value
  busy.value = true
  issue.value = ''
  let refresh = false
  await workspace.run(
    (signal) => careResources(admin.session?.token ?? '', signal, request),
    (view) => {
      attempt.value = undefined
      install(view)
      refresh = true
    },
    (err) => {
      if (err instanceof ApiError && [400, 409, 422].includes(err.status)) {
        attempt.value = undefined
        conflict.value = err.status === 409
        issue.value = conflict.value
          ? '线上版本已更新，请比较后重新核对。'
          : '资料未发布。请核对来源、用途和核验日期。'
      } else issue.value = '发布结果待核实，请用原请求核实，避免重复发布。'
    },
    () => {
      busy.value = false
    },
  )
  // 原键重放可能返回较早的成功版本，重新读取生效值。
  if (refresh) await load()
}
onMounted(() => load())
</script>
<template>
  <main v-if="workspace.allowed()" class="experience-page care-page" aria-label="关怀援助配置">
    <WorkspaceHeading
      title="关怀援助配置"
      description="统一维护援助渠道，分别核对公共目录和本人关怀卡。"
    >
      <button type="button" :disabled="locked" @click="reset">
        {{ active ? '重新读取' : '重试读取' }}
      </button>
      <button
        v-if="attempt"
        class="business-primary"
        :disabled="busy"
        @click="run(publish, '已核实原发布结果')"
      >
        核实本次发布
      </button>
      <button
        v-else
        type="submit"
        form="care-edit"
        class="business-primary"
        :disabled="locked || !active || conflict || (!dirty && active.version > 0)"
      >
        核对并发布
      </button>
    </WorkspaceHeading>
    <FloatingNotice v-if="feedback.message" v-bind="feedback" />
    <p v-if="issue" class="care-error" role="alert">{{ issue }}</p>
    <button v-if="conflict && !comparison" :disabled="locked" @click="run(() => load(true))">
      比较最新版本
    </button>
    <section v-if="comparison" class="experience-panel care-stack">
      <h2>线上版本 {{ comparison.version }} · 下方保留你的草稿</h2>
      <div class="care-grid">
        <CarePreview :data="comparison" :personal="false" /><CarePreview
          :data="comparison"
          personal
        />
      </div>
      <div class="care-actions">
        <button @click="adopt(false)">采用线上版本</button
        ><button @click="adopt(true)">保留我的草稿，重新核对</button>
      </div>
    </section>
    <div v-if="draft && active" class="care-grid">
      <form id="care-edit" class="experience-panel" @submit.prevent="confirm">
        <fieldset :disabled="locked" class="care-stack">
          <h2>援助渠道 · {{ active.version ? '版本 ' + active.version : '首次归并' }}</h2>
          <p v-if="!active.version" class="care-hint">
            原公共目录{{
              active.legacy_version ? '版本 ' + active.legacy_version : '暂无版本'
            }}。请先在右侧旧卡示例中核对原资料，再指定需要投递的两条渠道。
          </p>
          <section v-for="(channel, i) in draft.channels" :key="i" class="care-stack channel">
            <div class="care-actions">
              <h3>渠道 {{ i + 1 }}</h3>
              <button
                v-if="i >= active.channels.length && draft.channels.length > 2"
                type="button"
                @click="draft.channels.splice(i, 1)"
              >
                移除新增渠道
              </button>
            </div>
            <div class="care-row">
              <label
                >渠道类型<select v-model="channel.kind" @change="channel.use = 'public'">
                  <option value="hotline">援助热线</option>
                  <option value="school_appointment">校心理中心预约</option>
                </select></label
              >
              <label
                >用途<select v-model="channel.use">
                  <option value="public">仅公共目录</option>
                  <option v-if="channel.kind === 'hotline'" value="hotline_24_hours">
                    共用 · 24 小时热线
                  </option>
                  <option v-else value="appointment">共用 · 校内预约</option>
                </select></label
              >
            </div>
            <div class="care-row">
              <label>渠道名称<input v-model.trim="channel.label" required maxlength="500" /></label>
              <label
                >{{ channel.kind === 'hotline' ? '联系方式' : '预约方式'
                }}<input v-model.trim="channel.contact" required maxlength="500"
              /></label>
            </div>
            <label
              >核验来源<input
                v-model.trim="channel.source_url"
                type="url"
                required
                maxlength="2000"
                placeholder="https://"
            /></label>
          </section>
          <button type="button" @click="draft.channels.push(blank('hotline', 'public'))">
            新增公共渠道
          </button>
          <label>渠道核验日期<input v-model="draft.verified_on" type="date" required /></label>
          <label
            >关怀文案（仅用于新卡）<textarea
              v-model.trim="draft.notice"
              required
              maxlength="500"
              rows="4"
            ></textarea>
          </label>
        </fieldset>
      </form>
      <aside class="experience-panel care-stack">
        <h2>内容预览</h2>
        <div class="care-actions">
          <button
            v-for="(title, n) in previews"
            :key="title"
            :aria-pressed="tab === n"
            @click="tab = n"
          >
            {{ title }}
          </button>
        </div>
        <CarePreview v-if="tab < 2" :data="draft" :personal="tab === 1" />
        <CarePreview v-else-if="previous?.version" :data="previous" personal />
        <section v-else-if="previous?.legacy" class="care-stack">
          <h3>原关怀资料 · {{ previous.legacy.version }}</h3>
          <p>{{ previous.legacy.notice }}</p>
          <p>24 小时援助渠道 · {{ previous.legacy.hotline_24_hours }}</p>
          <p>预约方式 · {{ previous.legacy.appointment }}</p>
          <p>核验日期 · {{ previous.legacy.verified_at }}</p>
          <p>来源 · {{ previous.legacy.source }}</p>
        </section>
        <p v-else>暂无历史关怀配置。</p>
        <p class="care-hint">
          {{
            tab === 2
              ? '仅使用历史或本次编辑前的配置展示示例，实际旧卡保留投递时的内容，不读取收件人。'
              : tab === 1
                ? '发布后新投递的卡片采用这份文案，旧卡保持原样。'
                : '游客重新打开目录时看到已发布的渠道。'
          }}
        </p>
      </aside>
    </div>
    <p v-else-if="busy" role="status">正在读取关怀配置…</p>
    <WorkspaceDrawer
      :open="checking"
      title="核对发布内容"
      presentation="dialog"
      :dirty="false"
      @close="checking = false"
    >
      <div v-if="draft" class="care-stack">
        <p>
          当前版本 {{ active?.version || '首次归并' }} ·
          发布会同时更新公共目录和新卡配置。已发卡片保留原文，本次操作不会补发卡片。
        </p>
        <CarePreview :data="draft" :personal="false" /><CarePreview :data="draft" personal />
        <label
          ><input
            v-model="acknowledged"
            type="checkbox"
          />我已逐项核对渠道、用途和来源，确认指定援助热线全天可用。</label
        >
      </div>
      <template #footer
        ><div class="drawer-actions">
          <button @click="checking = false">取消</button
          ><button
            class="business-primary"
            :disabled="!acknowledged || locked"
            @click="run(publish, '关怀资料已发布')"
          >
            确认发布
          </button>
        </div></template
      >
    </WorkspaceDrawer>
  </main>
</template>
<style scoped>
.care-grid,
.care-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.care-stack {
  display: grid;
  gap: 16px;
  min-width: 0;
  overflow-wrap: anywhere;
}
fieldset.care-stack {
  margin: 0;
  padding: 0;
  border: none;
}
.channel {
  border-top: 1px solid var(--border-color);
  padding-top: 16px;
}
.care-stack :is(h2, h3, p) {
  margin: 0;
}
.care-stack h2 {
  font-size: 17px;
}
.care-stack h3 {
  font-size: 15px;
}
.care-stack label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  min-width: 0;
}
.care-stack :is(input:not([type='checkbox']), select, textarea) {
  width: 100%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border-color);
  background: var(--surface);
  color: var(--text-primary);
}
.care-error {
  color: var(--danger-color);
}
.care-hint {
  color: var(--text-secondary);
  font-size: 13px;
}
.care-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.care-page .care-actions [aria-pressed='true'] {
  color: var(--accent-color);
  border-color: var(--accent-color);
}
@media (min-width: 1080px) and (min-height: 720px) {
  aside.care-stack {
    position: sticky;
    top: 90px;
  }
}
@media (max-width: 1079px) {
  .care-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 550px) {
  .care-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
