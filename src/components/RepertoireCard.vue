<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed } from 'vue'
import { categoryLabel, pitchRange } from '../learning/repertoire'
import { keyName, meter, type LibraryEntry } from '../learning/scoreLibrary'
import ScoreGrade from './ScoreGrade.vue'

const props = defineProps<{ entry: LibraryEntry; title: string; source: string; draft: boolean }>()
const skill = computed(() => (props.entry.work ? uiLabel(props.entry.work.skill) : props.source))
const description = computed(() => {
  const { work, sheet } = props.entry
  const info = [
    work && sheet.category !== work.grade && categoryLabel(sheet.category),
    sheet.introduction?.split('\n', 1)[0],
    work && uiLabel(work.author),
    ...(sheet.tags ?? []),
  ]
    .filter(Boolean)
    .join(' · ')
  if (info) return info
  const measures = sheet.steps.reduce((n, step, index) => n + Number(!index || step.offset === 0), 0)
  return measures + tr('compositionActions.bars')
})

// A bounded piano roll shows the opening without mounting a notation renderer
// for every book. Rests leave gaps in the phrase.
const melody = computed(() => {
  const intro = props.entry.sheet.steps.slice(0, 24)
  const pitches = intro.flatMap((step) => (step.midi === null ? [] : [step.midi]))
  if (!pitches.length) return ''
  const low = Math.min(...pitches)
  const high = Math.max(...pitches)
  const middle = (low + high) / 2
  const units = 24 / Math.max(10, high - low)
  const beats = intro.reduce((sum, step) => sum + step.length, 0)
  const scale = 256 / Math.max(8, beats)
  return intro
    .map((step) => {
      if (step.midi === null) return ''
      const x = (step.start - intro[0].start) * scale + 2
      const y = 16 - (step.midi - middle) * units
      return `M${x} ${y}h${Math.max(0.2, step.length * scale - 4)}`
    })
    .join('')
})
const details = computed(() => {
  const { work, sheet } = props.entry
  const key = keyName(sheet)
  return [
    work ? uiLabel(work.key) : key && '1=' + key,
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
      <span class="skill" :title="skill">{{ skill }}</span>
    </span>
    <b><span v-if="draft" class="draft-label">{{ tr('repertoireCard.draft') }}</span>{{ title }}</b>
    <span class="description" :class="{ marked: entry.sheet.marks.length }" :title="description">{{
      description
    }}</span>
    <svg viewBox="0 0 256 32" preserveAspectRatio="none" class="melody" aria-hidden="true">
      <path d="M0 4H256M0 10H256M0 16H256M0 22H256M0 28H256" stroke-width="1" opacity="0.16" />
      <path :d="melody" stroke-linecap="round" stroke-width="3" />
    </svg>
    <span class="facts" :title="details">{{ details }}</span>
  </span>
</template>

<style scoped>
.repertoire-card {
  display: grid;
  align-content: start;
  gap: 4px;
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
  margin-bottom: 6px;
  white-space: nowrap;
}
.skill {
  min-width: 0;
  font-size: 12px;
}
.skill,
.description,
.repertoire-card b {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.repertoire-card b {
  color: var(--ink);
  font-size: 17px;
  line-height: 24px;
  font-weight: 650;
}
.description {
  line-height: 19px;
}
.description.marked {
  padding-right: 90px;
}
.draft-label {
  display: inline-block;
  vertical-align: 2px;
  line-height: 15px;
  color: var(--green);
  font-size: 11px;
  margin-right: 6px;
  background: var(--sea);
  padding: 2px 5px;
  border-radius: 5px;
}
.melody {
  width: 100%;
  min-width: 0;
  height: clamp(26px, 4vh, 38px);
  margin-block: 7px;
  stroke: var(--grade-ink);
  fill: none;
  opacity: 0.82;
}
.facts {
  padding-right: 24px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
@media (max-height: 700px) {
  .melody {
    margin-block: 4px;
  }
}
</style>
