<script setup lang="ts">
import { computed } from 'vue'
import { pitchRange } from '../learning/repertoire'
import { keyName, meter, type LibraryEntry } from '../learning/scoreLibrary'
import ScoreGrade from './ScoreGrade.vue'

const props = defineProps<{ entry: LibraryEntry; title: string; source: string; draft: boolean }>()
const description = computed(() => {
  const { work, sheet } = props.entry
  const info = [work?.author, ...(sheet.tags ?? [])].filter(Boolean).join(' · ')
  if (info) return info
  const measures = sheet.steps.reduce((n, step, index) => n + Number(!index || step.offset === 0), 0)
  return measures + ' 小节'
})
const details = computed(() => {
  const { work, sheet } = props.entry
  const key = keyName(sheet)
  return [
    work?.key || (key && '1=' + key),
    meter(sheet),
    Math.round(sheet.bpm) + ' BPM',
    work && pitchRange(sheet),
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>

<template>
  <span class="repertoire-card">
    <span class="heading">
      <ScoreGrade :entry="entry" />
      <span class="skill">{{ entry.work?.skill || source }}</span>
    </span>
    <b><span v-if="draft" class="draft-label">有草稿</span>{{ title }}</b>
    <span class="description" :class="{ marked: entry.sheet.marks.length }" :title="description">{{
      description
    }}</span>
    <span class="facts">{{ details }}</span>
  </span>
</template>

<style scoped>
.repertoire-card {
  display: grid;
  align-content: start;
  gap: 5px;
  min-width: 0;
  color: var(--muted);
  font-size: 13px;
  font-weight: 450;
}
.heading {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
  padding-right: 95px;
  white-space: nowrap;
}
.skill {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
}
.description,
.repertoire-card b {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.repertoire-card b {
  color: var(--ink);
  margin-top: 2px;
  font-size: 16px;
  font-weight: 650;
}
.description.marked {
  padding-right: 90px;
}
.draft-label {
  display: inline-block;
  vertical-align: 2px;
  color: var(--green);
  font-size: 11px;
  margin-right: 6px;
  background: var(--sea);
  padding: 2px 5px;
  border-radius: 5px;
}
.facts {
  padding-right: 24px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: 5px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
