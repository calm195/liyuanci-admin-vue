<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import {
  createEventOperationsClient,
  eventModeLabels,
  eventModes,
  eventPhaseLabels,
} from '@/services/event-operations'
import type { EventInput, OperationEvent } from '@/services/event-operations'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime, toBeijingField, fromBeijingField } from '@/utils/admin-time'

const permitted = () => useAdminStore().canOperateCommunity('activity_configuration')
const rows = ref<OperationEvent[]>([])
const extended = ref(false)
const next = ref<string | null>(null)
const selected = ref<OperationEvent | null>(null)
const draft = ref<EventInput | null>(null)
const formError = ref('')
const removing = ref<OperationEvent | null>(null)
const opened = computed(() => draft.value !== null)
function close() {
  selected.value = null
  draft.value = null
  formError.value = ''
  removing.value = null
}
const { token, allowed, busy, error, awaiting, stale, notice, feedback, read, write, retry } =
  useCommunityWorkspace(() => {
    rows.value = []
    next.value = null
    extended.value = false
    close()
  }, permitted)
const client = createEventOperationsClient(token, allowed)

function load(cursor: string | null = null, interactive = false) {
  return read(
    (signal) => client.listEvents(cursor, signal),
    (data) => {
      rows.value = cursor ? [...rows.value, ...data.items] : data.items
      next.value = data.next
      extended.value = !!cursor
      if (!cursor) close()
    },
    interactive,
  )
}

function finishEditing() {
  close()
  if (stale.value) void load()
}

function edit(current: OperationEvent | null = null) {
  if (busy.value || awaiting.value) return
  formError.value = ''
  selected.value = current
  draft.value = current
    ? {
        title: current.title,
        intro: current.intro,
        mode: current.mode,
        opens_at: toBeijingField(current.opensAt),
        closes_at: toBeijingField(current.closesAt),
        external_url: current.externalUrl,
        published: current.published,
      }
    : { title: '', intro: '', mode: 'internal', opens_at: '', closes_at: '', published: false }
}

function changeMode() {
  if (draft.value) draft.value.external_url = ''
  formError.value = ''
}

function save() {
  const value = draft.value
  if (!value) return
  const opens = fromBeijingField(value.opens_at)
  const closes = fromBeijingField(value.closes_at)
  if (!value.title.trim() || !value.intro.trim() || !opens || !closes || opens >= closes) {
    formError.value = '请填写标题和说明，截止时间应晚于开始时间。'
    return
  }
  const target = value.external_url?.trim() ?? ''
  if (value.mode === 'external' && !/^https:\/\/[^\s]+$/u.test(target)) {
    formError.value = '请输入已配置业务域名的 HTTPS 地址。'
    return
  }
  formError.value = ''
  const current = selected.value
  const input: EventInput = {
    title: value.title.trim(),
    intro: value.intro.trim(),
    mode: value.mode,
    opens_at: opens,
    closes_at: closes,
    published: value.published,
    ...(value.mode === 'external' ? { external_url: target } : {}),
  }
  return write(
    (key, signal) => client.saveEvent(input, current, key, signal),
    async () => {
      close()
      await load()
    },
    '征集设置已保存',
  )
}
function remove() {
  const current = removing.value
  if (!current) return
  return write(
    (key, signal) => client.removeEvent(current, key, signal),
    async () => {
      rows.value = rows.value.filter((row) => row.id !== current.id)
      close()
      await load()
    },
    '活动已删除',
  )
}

onMounted(() => void load())
useAutomaticRefresh(
  () => load(null, false),
  () =>
    allowed() &&
    !extended.value &&
    !busy.value &&
    !awaiting.value &&
    !opened.value &&
    !removing.value,
)
</script>

<template>
  <main v-if="allowed()" class="experience-page" aria-label="征集设置">
    <WorkspaceHeading title="征集设置" description="配置活动说明、开放时间和投稿方式。">
      <button class="business-primary" type="button" :disabled="busy || awaiting" @click="edit()">
        新建活动
      </button>
    </WorkspaceHeading>
    <CommunityFeedback
      :notice-only="opened || !!removing"
      v-bind="{ notice, feedback, error, awaiting, busy }"
      @retry="retry"
    />
    <section
      class="experience-panel experience-table-panel"
      aria-label="活动配置列表"
      :aria-busy="busy"
    >
      <div v-if="rows.length" class="business-table">
        <table>
          <thead>
            <tr>
              <th scope="col">活动</th>
              <th scope="col">方式</th>
              <th scope="col">状态</th>
              <th scope="col">开放期</th>
              <th scope="col">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <th scope="row">{{ row.title }}</th>
              <td>{{ eventModeLabels[row.mode] }}</td>
              <td>{{ row.published ? eventPhaseLabels[row.phase] : '未发布' }}</td>
              <td>
                {{ displayBeijingTime(row.opensAt) }} 至 {{ displayBeijingTime(row.closesAt) }}
              </td>
              <td>
                <button type="button" :disabled="busy || awaiting" @click="edit(row)">
                  编辑活动
                </button>
                <button
                  type="button"
                  class="business-danger"
                  :disabled="busy || awaiting || stale"
                  @click="removing = row"
                >
                  删除活动
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="!rows.length && !busy && !error" class="experience-empty">暂无征集活动</p>
      <button v-if="next" type="button" :disabled="busy || awaiting" @click="load(next, true)">
        加载更多活动
      </button>
    </section>

    <WorkspaceDrawer
      :title="selected ? '编辑活动' : '新建活动'"
      :open="opened"
      :busy="busy || awaiting"
      @close="finishEditing"
    >
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <p v-if="stale">活动已发生变化。关闭编辑后重新选择活动。</p>
      <form v-if="draft" id="event-editor" class="experience-editor" @submit.prevent="save">
        <fieldset :disabled="busy || awaiting || stale">
          <legend>活动信息</legend>
          <label>活动标题<input v-model="draft.title" required /></label>
          <label>征集说明<textarea v-model="draft.intro" required rows="5" /></label>
          <label>
            投稿方式
            <select v-model="draft.mode" @change="changeMode">
              <option v-for="mode in eventModes" :key="mode" :value="mode">
                {{ eventModeLabels[mode] }}
              </option>
            </select>
          </label>
          <label v-if="draft.mode === 'external'">
            HTTPS 渠道地址<input v-model="draft.external_url" type="url" required />
          </label>
          <label>开始时间<input v-model="draft.opens_at" type="datetime-local" required /></label>
          <label>截止时间<input v-model="draft.closes_at" type="datetime-local" required /></label>
          <label class="experience-toggle"
            ><input v-model="draft.published" type="checkbox" />发布活动</label
          >
        </fieldset>
        <p v-if="formError" role="alert" class="experience-inline-error">{{ formError }}</p>
      </form>
      <template #footer>
        <button
          type="submit"
          class="business-primary"
          form="event-editor"
          :disabled="busy || awaiting || stale"
        >
          保存活动
        </button>
      </template>
    </WorkspaceDrawer>

    <WorkspaceDrawer
      title="删除征集活动"
      :open="removing !== null"
      :busy="busy || awaiting"
      presentation="dialog"
      centered
      @close="finishEditing"
    >
      <p class="experience-copy">
        删除「{{ removing?.title }}」后，其公开入口会关闭，已有投稿与回执仍可查看。
      </p>
      <p v-if="stale" class="experience-inline-error" role="alert">
        活动已发生变化。关闭弹窗后重新选择活动。
      </p>
      <CommunityFeedback
        inline-only
        v-bind="{ notice, feedback, error, awaiting, busy }"
        @retry="retry"
      />
      <template #footer>
        <div class="drawer-actions">
          <button type="button" data-overlay-close :disabled="busy || awaiting">取消</button>
          <button
            type="button"
            class="business-danger"
            :disabled="busy || awaiting || stale"
            @click="remove"
          >
            确认删除
          </button>
        </div>
      </template>
    </WorkspaceDrawer>
  </main>
</template>
