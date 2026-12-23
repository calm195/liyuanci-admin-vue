<script setup lang="ts">
import AutomaticRead from '@/components/AutomaticRead.vue'
import { computed, ref, watch, onMounted } from 'vue'
import { useAdminWorkspace } from '@/composables/useAdminWorkspace'
import { useAdminStore } from '@/stores/admin'
import { resourceRoles } from '@/types/resources'
import { createLearningClient, learningMessage } from '@/services/learning'
import { materialKinds, type Course, type Offering, type MaterialKind } from '@/types/learning'
import { courseLabel, learningOptions, offeringTeacherLabel } from '@/utils/learning-labels'
const props = defineProps<{ allowInactive?: boolean }>()
const courseId = defineModel<string | null | undefined>('courseId')
const offeringId = defineModel<string | null | undefined>('offeringId')
const kind = defineModel<MaterialKind | null | undefined>('kind')
const courses = ref<Course[]>([]),
  offerings = ref<Offering[]>([])
const specific = ref(Boolean(offeringId.value)),
  error = ref('')
const workspace = useAdminWorkspace(() => {
  courses.value = []
  offerings.value = []
  error.value = ''
}, resourceRoles)
const client = createLearningClient(useAdminStore().session?.token ?? '', workspace.allowed)
const courseOptions = computed(() =>
  learningOptions(courses.value, courseLabel).filter(
    (c) => c.enabled || (props.allowInactive && c.id === courseId.value),
  ),
)
const offeringOptions = computed(() =>
  learningOptions(offerings.value, offeringTeacherLabel, (o) => o.teacher_id).filter(
    (o) => o.enabled || (props.allowInactive && o.id === offeringId.value),
  ),
)
let pending = 0
function retry() {
  void Promise.all([loadCourses(), loadOfferings()])
}
async function loadCourses() {
  error.value = ''
  await workspace.run(
    (signal) => client.all('courses', {}, signal),
    (result) => {
      courses.value = result
    },
    (e) => {
      error.value = learningMessage(e)
    },
    () => {},
  )
}
async function loadOfferings() {
  const request = ++pending,
    id = courseId.value
  offerings.value = []
  if (!id) return
  await workspace.run(
    (signal) => client.all('offerings', { course_id: id }, signal),
    (rows) => {
      if (request === pending) offerings.value = rows.filter((o) => o.course_id === id)
    },
    (e) => {
      if (request === pending) error.value = learningMessage(e)
    },
    () => {},
  )
}
watch(courseId, loadOfferings, { immediate: true })
onMounted(loadCourses)
function changeCourse() {
  offeringId.value = null
}
function changeScope() {
  offeringId.value = null
}
</script>
<template>
  <fieldset class="resource-binding">
    <legend>课程资料归属</legend>
    <p v-if="error" role="alert">
      {{ error }}
      <AutomaticRead @read="retry" />
    </p>
    <label
      >所属课程<select v-model="courseId" required @change="changeCourse">
        <option :value="null" disabled>选择所属课程</option>
        <option v-for="c in courseOptions" :key="c.id" :value="c.id">{{ c.text }}</option>
      </select></label
    >
    <label
      >适用范围<select v-model="specific" @change="changeScope">
        <option :value="false">课程通用</option>
        <option :value="true">指定开课</option>
      </select></label
    >
    <label v-if="specific"
      >开课教师<select v-model="offeringId" required>
        <option :value="null" disabled>选择当前课程的开课教师</option>
        <option v-for="o in offeringOptions" :key="o.id" :value="o.id">{{ o.text }}</option>
      </select></label
    >
    <label
      >资料用途<select v-model="kind" required>
        <option :value="null" disabled>选择用途</option>
        <option v-for="(name, code) in materialKinds" :key="code" :value="code">{{ name }}</option>
      </select></label
    >
  </fieldset>
</template>
<style scoped>
.resource-binding {
  display: grid;
  gap: 12px;
  padding: 16px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  min-width: 0;
}
</style>
