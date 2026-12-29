<script setup lang="ts">
import { computed } from 'vue'
import { categoryLabel, stages } from '../learning/repertoire'
import { scoreGrade, type LibraryEntry } from '../learning/scoreLibrary'

const props = defineProps<{ entry: LibraryEntry }>()
const grade = computed(() => scoreGrade(props.entry))
const label = computed(() => categoryLabel(grade.value || props.entry.sheet.category || '未分类'))
const level = computed(() => stages.indexOf(grade.value ?? ''))
</script>

<template>
  <span class="grade" :title="label">
    <span v-if="grade" class="bars" aria-hidden="true">
      <i v-for="(_, i) in stages" :key="i" :class="{ filled: i <= level }" :style="{ '--step': i }" />
    </span>
    <span class="label">{{ label }}</span>
  </span>
</template>

<style scoped>
.grade {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  min-width: 0;
  height: 24px;
  padding: 0 8px;
  border-radius: calc(var(--control-radius) - 2px);
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--grade-ink);
  background: color-mix(in srgb, currentColor 10%, var(--panel));
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bars {
  display: flex;
  align-items: flex-end;
  gap: 2px;
}
.bars i {
  width: 3px;
  height: calc(5px + var(--step) * 1.5px);
  border-radius: 1.5px;
  background: currentColor;
  opacity: 0.22;
}
.bars .filled {
  opacity: 1;
}
</style>
