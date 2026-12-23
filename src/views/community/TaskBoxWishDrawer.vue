<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import CommunityFeedback from '@/components/CommunityFeedback.vue'
import ContentImages from '@/components/ContentImages.vue'
import NumberedPagination from '@/components/NumberedPagination.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import { useCommunityWorkspace } from '@/composables/useCommunityWorkspace'
import { ApiError } from '@/services/admin'
import { createTaskBoxClient, isRevealed, pageSize } from '@/services/task-box'
import type {
  LinkedDetail,
  LinkedTask,
  LinkedPage,
  LinkedComment,
  LinkedReply,
} from '@/services/task-box'
import { useAdminStore } from '@/stores/admin'
import { displayBeijingTime as time } from '@/utils/admin-time'

const props = defineProps<{ eventId: string; wishId: string; refresh: number }>()
const emit = defineEmits<{
  close: []
  revoke: [message: string]
  summary: [detail: LinkedDetail]
}>()
const admin = useAdminStore()
const initialForbidden = admin.forbidden
const permitted = () =>
  admin.canOperateCommunity('task_box_history') && initialForbidden === admin.forbidden
const wish = ref<LinkedDetail | null>(null)
const tasks = ref<LinkedPage<LinkedTask> | null>(null)
const comments = ref<LinkedPage<LinkedComment> | null>(null)
const replies = ref<(LinkedPage<LinkedReply> & { taskId: string }) | null>(null)
function clear() {
  wish.value = tasks.value = comments.value = replies.value = null
}
const { token, allowed, read, cancelRead, busy, error, notice, feedback, awaiting } =
  useCommunityWorkspace(clear, permitted)
const client = createTaskBoxClient(token, allowed)
const { eventId, wishId } = props
function unavailable(cause: unknown) {
  clear()
  if (cause instanceof ApiError && cause.status === 404)
    emit('revoke', '当前内容已不可读，请重新读取关联心愿。')
}
function imageRevoked() {
  cancelRead()
  clear()
  emit('revoke', '反馈图片已不可用，已关闭原内容。请重新读取关联心愿。')
}
function load(interactive = false) {
  cancelRead()
  return read(
    async (signal) => {
      const detail = await client.wish(eventId, wishId, signal)
      if (!isRevealed(detail)) return { detail, roots: null, discussion: null }
      const [roots, discussion] = await Promise.all([
        client.tasks(eventId, wishId, tasks.value?.page ?? 1, signal),
        client.comments(eventId, wishId, comments.value?.page ?? 1, signal),
      ])
      const expanded = roots.items.find((row) => row.id === replies.value?.taskId && row.replyCount)
      const current =
        expanded && replies.value
          ? {
              ...(await client.replies(eventId, wishId, expanded, replies.value.page, signal)),
              taskId: expanded.id,
            }
          : null
      return { detail, roots, discussion, current }
    },
    (data) => {
      wish.value = data.detail
      emit('summary', data.detail)
      tasks.value = data.roots
      comments.value = data.discussion
      replies.value = data.current ?? null
    },
    interactive,
    unavailable,
  )
}
async function showReplies(task: LinkedTask, page = 1) {
  if (busy.value) return
  let changed = false
  await read(
    (signal) => client.replies(eventId, wishId, task, page, signal),
    (data) => {
      replies.value = { ...data, taskId: task.id }
    },
    true,
    (cause) => {
      if (cause instanceof ApiError && [404, 409].includes(cause.status)) {
        changed = true
        clear()
      } else unavailable(cause)
    },
  )
  if (changed && allowed()) await load()
}
function turnTasks(page: number) {
  return read(
    (signal) => client.tasks(eventId, wishId, page, signal),
    (data) => {
      tasks.value = data
      replies.value = null
    },
    true,
    unavailable,
  )
}
function turnComments(page: number) {
  return read(
    (signal) => client.comments(eventId, wishId, page, signal),
    (data) => {
      comments.value = data
    },
    true,
    unavailable,
  )
}
function close() {
  cancelRead()
  clear()
  emit('close')
}
onMounted(() => void load())
watch(
  () => props.refresh,
  () => void load(),
)
</script>
<template>
  <WorkspaceDrawer title="心愿详情" :open="allowed()" @close="close">
    <CommunityFeedback v-bind="{ notice, feedback, error, awaiting, busy }" />
    <p v-if="error"><button type="button" @click="load(true)">重试读取详情</button></p>
    <p v-else-if="busy && !wish" role="status">正在读取心愿详情…</p>
    <div v-if="wish" class="box-detail">
      <article class="box-card">
        <span class="box-note">{{ wish.owner }} · {{ time(wish.opensAt) }} 开盒</span>
        <h2>{{ wish.title }}</h2>
        <p>{{ wish.body }}</p>
        <div class="box-actions">
          <strong>任务数 {{ wish.tasks ?? '暂无数据' }}</strong>
          <strong>评论数 {{ isRevealed(wish) ? (wish.comments ?? '暂无数据') : '未开盒' }}</strong>
          <span v-if="isRevealed(wish)" class="box-phase"
            >已完成 {{ wish.completed ?? '暂无数据' }} / {{ wish.tasks ?? '暂无数据' }}</span
          >
        </div>
      </article>
      <template v-if="tasks && comments">
        <h3>任务与回复</h3>
        <p v-if="!tasks.items.length" class="box-note">暂无公开任务</p>
        <article v-for="(task, index) in tasks.items" :key="task.id" class="box-card">
          <h3 v-if="task.withdrawn">原任务已撤回</h3>
          <template v-else>
            <div class="box-actions">
              <h3>任务 {{ (tasks.page - 1) * pageSize + index + 1 }} · {{ task.kind }}</h3>
              <span class="box-phase">{{ task.feedback ? '已完成' : '未完成' }}</span>
            </div>
            <small v-if="task.label" class="box-note">{{ task.label }}</small>
            <p>{{ task.body }}</p>
            <div v-if="task.feedback" class="box-hint">
              <strong>完成反馈</strong>
              <p>{{ task.feedback.body }}</p>
              <ContentImages
                v-if="task.feedback.images.length"
                :images="task.feedback.images"
                task-box-history
                thumbnail="thumbnail"
                @revoked="imageRevoked"
              />
            </div>
          </template>
          <button
            v-if="task.replyCount"
            type="button"
            :disabled="busy"
            :aria-expanded="replies?.taskId === task.id"
            @click="replies?.taskId === task.id ? (replies = null) : showReplies(task)"
          >
            {{ replies?.taskId === task.id ? '收起回复' : '查看回复（' + task.replyCount + '）' }}
          </button>
          <template v-if="replies?.taskId === task.id">
            <p v-for="reply in replies.items" :key="reply.id">
              <strong v-if="reply.label">{{ reply.label }} · </strong>{{ reply.body }}
            </p>
            <NumberedPagination
              v-if="replies.total > pageSize"
              :page="replies.page"
              :total="replies.total"
              :page-size="pageSize"
              fixed-size
              :disabled="busy"
              @turn="showReplies(task, $event)"
            />
          </template>
        </article>
        <NumberedPagination
          v-if="tasks.total > pageSize"
          :page="tasks.page"
          :total="tasks.total"
          :page-size="pageSize"
          fixed-size
          :disabled="busy"
          @turn="turnTasks"
        />
        <h3>讨论与补充</h3>
        <p v-if="!comments.items.length" class="box-note">暂无公开讨论或补充</p>
        <article v-for="comment in comments.items" :key="comment.id" class="box-card">
          <h3>
            {{
              comment.kind === 'author_supplement'
                ? '作者补充'
                : comment.replyTo || (comment.root && comment.root !== comment.id)
                  ? '讨论回复'
                  : '普通讨论'
            }}
          </h3>
          <p>{{ comment.withdrawn ? '原评论已撤回' : comment.body }}</p>
        </article>
        <NumberedPagination
          v-if="comments.total > pageSize"
          :page="comments.page"
          :total="comments.total"
          :page-size="pageSize"
          fixed-size
          :disabled="busy"
          @turn="turnComments"
        />
      </template>
    </div>
    <template #footer
      ><div class="drawer-actions">
        <button type="button" data-overlay-close>关闭</button>
      </div></template
    >
  </WorkspaceDrawer>
</template>
