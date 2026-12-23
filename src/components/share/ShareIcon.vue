<script setup lang="ts">
const paths = {
  check: 'M4 12l5 5L20 6',
  close: 'M6 6l12 12M6 18 18 6',
  arrow: 'M3 12h18m-7-7 7 7-7 7',
  chevron: 'M9 6l6 6-6 6',
  eye: 'M2 12Q12-4 22 12 12 28 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 6v6l4 2',
  alert: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v6m0 3v.2',
}
defineProps<{ name: keyof typeof paths; size: number }>()
</script>
<template>
  <svg
    class="ico"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    fill="none"
    aria-hidden="true"
  >
    <path :d="paths[name]" />
  </svg>
</template>
