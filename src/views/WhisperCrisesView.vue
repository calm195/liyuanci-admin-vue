<script setup lang="ts">
import { useAutomaticRefresh } from '@/composables/useAutomaticRefresh'
import NumberedPagination from '@/components/NumberedPagination.vue'
import WorkspaceDrawer from '@/components/WorkspaceDrawer.vue'
import { useOperationFeedback } from '@/composables/useOperationFeedback'
import { whisperCrisisStatuses, whisperDeliveryLabels } from '@/utils/dictionary-labels'

import FloatingNotice from '@/components/FloatingNotice.vue'
import PageSizeSelect from '@/components/PageSizeSelect.vue'
import WordlistEvidence from '@/components/WordlistEvidence.vue'
import WorkspaceHeading from '@/components/WorkspaceHeading.vue'
import { displayBeijingTime } from '@/utils/admin-time'
import { useWhisperCrises, whisperCrisisActions } from '@/composables/useWhisperCrises'
import { usePrivacyHandoff } from '@/composables/usePrivacyHandoff'
import { whisperKindLabels } from '@/composables/useWhisperReviews'
const {
  pageSize,
  items,
  nextCursor,
  currentPage,
  total,
  changePage,
  resizePage,
  listBusy,
  listError,
  listNotice,
  selectedId,
  detail,
  loading,
  error,
  notice,
  outcome,
  editorOpen,
  task,
  reason,
  confirming,
  writing,
  uncertain,
  workspace,
  options,
  admin,
  valid,
  refresh,
  reloadPage,
  more,
  openCase,
  close,
  startProcessing,
  cancelProcessing,
  check,
  back,
  submit,
} = useWhisperCrises()
const { open: openPrivacy, pending: privacyPending, error: privacyError } = usePrivacyHandoff()
const timelineActions: Readonly<Record<string, string>> = {
  ...whisperCrisisActions,
  isolated: '自动隔离',
}
function timelineActionLabel(action: string) {
  return timelineActions[action] ?? '其他服务端动作'
}
const { feedback: readFeedback } = useOperationFeedback(
  () => Boolean(error.value) || Boolean(listError.value),
)
useAutomaticRefresh(
  reloadPage,
  () =>
    workspace.allowed() &&
    !listBusy.value &&
    !selectedId.value &&
    !editorOpen.value &&
    !uncertain.value &&
    currentPage.value === 1,
)
useAutomaticRefresh(
  () => openCase(selectedId.value),
  () =>
    workspace.allowed() &&
    !!selectedId.value &&
    !loading.value &&
    !writing.value &&
    !editorOpen.value &&
    !uncertain.value,
)
</script>
<template>
  <FloatingNotice
    v-if="readFeedback.message"
    :message="readFeedback.message"
    :tone="readFeedback.tone"
    :revision="readFeedback.revision"
  />
  <main class="experience-page workflow" aria-label="悄悄话危机">
    <WorkspaceHeading
      title="悄悄话危机"
      description="核对匿名危机案件、投递和处置记录；不提供学生卡或匿名身份反查。"
      ><button v-if="selectedId" :disabled="editorOpen || writing" @click="close">
        返回案件列表并清除材料
      </button></WorkspaceHeading
    >
    <p>仅供危机岗位及超级管理员按授权案件读取限定正文；不提供学生卡或身份反查。</p>
    <template v-if="workspace.allowed()">
      <FloatingNotice v-if="notice" :message="notice" tone="info">{{ notice }}</FloatingNotice>
      <FloatingNotice v-if="error && !selectedId && !editorOpen" :message="error" tone="error">{{
        error
      }}</FloatingNotice>
      <FloatingNotice
        v-if="outcome"
        :message="`危机回执：${whisperCrisisStatuses(outcome.status)} · 案件版本 ${outcome.version}`"
        tone="info"
      />

      <section
        v-if="!selectedId"
        class="experience-panel experience-table-panel"
        aria-label="悄悄话危机列表"
        :aria-busy="listBusy"
      >
        <div class="experience-toolbar">
          <h2 class="experience-list-title">危机案件</h2>
        </div>
        <p v-if="listBusy && !items.length" role="status">正在读取危机…</p>
        <FloatingNotice v-if="listError" :message="listError" tone="error">
          {{ listError }}
          <button
            v-if="!nextCursor && total === null"
            type="button"
            :disabled="listBusy || editorOpen"
            @click="refresh"
          >
            重试加载
          </button>
        </FloatingNotice>
        <FloatingNotice v-if="listNotice" :message="listNotice" tone="info">{{
          listNotice
        }}</FloatingNotice>
        <p v-if="!listBusy && !listError && !items.length" class="experience-empty">
          当前页暂无危机
        </p>
        <div v-if="items.length" class="business-table">
          <table>
            <thead>
              <tr>
                <th scope="col">本页序号</th>
                <th scope="col">内容类型</th>
                <th scope="col">状态</th>
                <th scope="col">案件版本</th>
                <th scope="col">正文版本</th>
                <th scope="col">交接时间</th>
                <th scope="col">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(item, index) in items" :key="item.id">
                <th scope="row">{{ index + 1 }}</th>
                <td>{{ whisperKindLabels[item.source.kind] }}</td>
                <td>{{ whisperCrisisStatuses(item.status) }}</td>
                <td>{{ item.version }}</td>
                <td>{{ item.source.content_version }}</td>
                <td>{{ displayBeijingTime(item.handoff_at) }}</td>
                <td>
                  <button
                    :disabled="editorOpen"
                    :aria-label="`查看第 ${index + 1} 条危机`"
                    @click="openCase(item.id)"
                  >
                    查看详情
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <NumberedPagination
          v-if="total !== null"
          :page="currentPage"
          :page-size="pageSize"
          :total="total"
          :disabled="listBusy || writing || editorOpen"
          @turn="changePage"
          @resize="resizePage"
        />
        <div v-else class="business-pagination" role="group" aria-label="分页操作">
          <PageSizeSelect
            v-model="pageSize"
            :disabled="listBusy || writing || editorOpen"
            @change="refresh"
          />
          <button v-if="nextCursor !== null" :disabled="listBusy || editorOpen" @click="more">
            {{ listError ? '重试加载' : '加载更多危机' }}
          </button>
        </div>
      </section>
      <section v-if="selectedId && !editorOpen" class="experience-panel crisis-case-workspace">
        <section aria-label="悄悄话危机详情" :aria-busy="loading">
          <h2>危机详情（只读）</h2>
          <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
          <p v-if="loading" role="status">正在读取限定正文…</p>
          <button
            v-if="error && selectedId && !loading"
            :disabled="editorOpen"
            @click="openCase(selectedId)"
          >
            重新读取危机
          </button>
          <template v-if="detail">
            <button :disabled="editorOpen" @click="close">关闭危机</button>
            <p>
              {{ whisperCrisisStatuses(detail.status) }} · 案件版本
              {{ detail.version }}
            </p>
            <p>
              {{ whisperKindLabels[detail.source.kind] }} · 正文版本
              {{ detail.source.content_version }} · 交接时间
              {{ displayBeijingTime(detail.handoff_at) }}
            </p>
            <p v-if="detail.identity_status === 'verified' && detail.student_number !== null">
              已认证学号：{{ detail.student_number }}
            </p>
            <p v-else>尚无认证学号</p>
            <p v-if="detail.source.kind === 'whisper_capsule'" class="banner">
              私密胶囊限定证据，仅用于危机处置；误报后仍须符合到期及复核条件。
            </p>
            <blockquote class="workflow-body">{{ detail.body }}</blockquote>
            <WordlistEvidence
              v-if="detail.wordlist_evidence"
              :evidence="detail.wordlist_evidence"
              :body="detail.body"
            />
            <section aria-label="危机投递状态">
              <h3>投递状态</h3>
              <p>关怀消息：{{ whisperDeliveryLabels(detail.care_delivery) }}</p>
              <p v-if="detail.staff_delivery">
                工作人员通知：{{ whisperDeliveryLabels(detail.staff_delivery) }}
              </p>
              <p v-if="options.includes('retry_notification')">
                仅重试仍有效的失败待办，不会恢复已取消通知。
              </p>
            </section>
            <section aria-label="危机时间线">
              <h3>时间线</h3>
              <p v-if="!detail.timeline.length">暂无时间线记录</p>
              <ol>
                <li v-for="(entry, index) in detail.timeline" :key="index">
                  <p>
                    {{ displayBeijingTime(entry.at) }} · {{ timelineActionLabel(entry.action) }} ·
                    {{ entry.operator_label }}
                  </p>
                  <p class="workflow-body">{{ entry.reason ?? '未填写理由' }}</p>
                </li>
              </ol>
            </section>
            <div class="workflow-actions">
              <button
                v-for="option in options"
                :key="option"
                :disabled="editorOpen"
                @click="startProcessing(option)"
              >
                {{ whisperCrisisActions[option] }}
              </button>
            </div>
            <p v-if="!options.length">当前没有可执行的处理动作。</p>
            <p>
              结案不解除隔离；误报只转普通复核，不代表公开，也不会重建已取消、注销或换版的内容。
            </p>
            <section v-if="admin.can('super_admin')" aria-label="限定证据范围">
              <button
                :disabled="privacyPending"
                @click="openPrivacy({ path: '/whispers/evidence', id: detail.evidence_scope_id })"
              >
                前往悄悄话证据删除与进度查询
              </button>
              <FloatingNotice v-if="privacyError" :message="privacyError" tone="error">{{
                privacyError
              }}</FloatingNotice>
            </section>
          </template>
          <p v-else-if="!selectedId && !loading">选择危机，按需读取授权限定正文。</p>
        </section>
      </section>
      <WorkspaceDrawer
        v-if="editorOpen"
        presentation="dialog"
        :open="editorOpen"
        :busy="writing || uncertain"
        :title="whisperCrisisActions[task]"
        class="business-dialog workflow"
        @close="cancelProcessing"
      >
        <template v-if="detail">
          <p>案件版本 {{ detail.version }}</p>
          <FloatingNotice v-if="error" :message="error" tone="error">{{ error }}</FloatingNotice>
          <form @submit.prevent="check">
            <fieldset :disabled="writing || confirming || uncertain">
              <legend>{{ whisperCrisisActions[task] }}</legend>
              <p v-if="task === 'false_positive'">
                误报将转普通复核，不直接公开；私密胶囊仍受预约时间约束。
              </p>
              <p v-if="task === 'resolve'">结案不解除危机隔离。</p>
              <p v-if="task === 'retry_notification'">
                仅重试仍有效的通知待办；已取消通知不能恢复。
              </p>
              <label for="whisper-crisis-reason"
                >处理理由（必填，最多500字，表情按一个字符计算）</label
              >
              <textarea id="whisper-crisis-reason" v-model="reason" required rows="3"></textarea>
              <button type="submit" :disabled="!valid">核对操作</button>
            </fieldset>
          </form>
          <section v-if="confirming" class="workflow-box" aria-label="悄悄话危机操作确认">
            <h3>确认操作</h3>
            <p>{{ whisperCrisisActions[task] }} · 案件版本 {{ detail.version }}</p>
            <p class="workflow-body">理由：{{ reason }}</p>
            <p>以当前服务端状态为准，冲突后不会自动重提。</p>
            <button :disabled="writing || !options.includes(task)" @click="submit">
              {{ writing ? '正在提交…' : uncertain ? '使用原请求重试' : '确认提交' }}
            </button>
            <button :disabled="writing || uncertain" @click="back">返回修改</button>
          </section>
          <button data-overlay-close :disabled="writing || uncertain" @click="cancelProcessing">
            取消处理
          </button>
        </template>
      </WorkspaceDrawer>
    </template>
  </main>
</template>
