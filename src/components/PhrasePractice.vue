<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import type { PracticeRecordingState } from '../learning/usePracticeRecording'
const props = defineProps<{
  recording: PracticeRecordingState
  stage: 'listen' | 'ready' | 'practice' | 'done'
  phrase?: number
  first: number
  last: number
  total: number
  range: string
  bpm: number
  pace: string
  seconds: number
  preview: boolean
  playing: boolean
  lap: number
  count: number
  plan: string
}>()
const preparing = computed(
  () => !props.preview && (props.stage === 'listen' || props.stage === 'ready'),
)
const number = computed(() =>
  props.first === props.last ? String(props.first) : props.first + '–' + props.last,
)
const target = computed(() =>
  props.phrase ? tr('phrasePractice.ordinal', { n: props.phrase }) : tr('composer.selection'),
)
const heading = computed(() => {
  if (props.recording.pending) return tr('captureStudio.connectingMicrophone')
  if (props.preview) return tr('phrasePractice.playingGuide')
  if (preparing.value)
    return (
      (props.phrase ? '' : tr('phrasePractice.selection')) +
      tr('phrasePractice.ordinal', { n: number.value + ' / ' + props.total })
    )
  if (props.stage === 'done')
    return props.recording.partial
      ? tr('phrasePractice.sessionComplete')
      : tr('phrasePractice.completed', { name: target.value, n: props.count })
  const pass = tr('phrasePractice.currentPass', {
    n: props.lap + 1 + (props.count ? ' / ' + props.count : ''),
  })
  return (
    (props.playing ? tr('phrasePractice.playingAlong') : tr('phrasePractice.practicePaused')) +
    ' · ' +
    pass
  )
})
const summary = computed(() => props.range + ' · ' + props.bpm + ' BPM')
</script>

<template>
  <div class="phrase-context">
    <strong role="status" :class="preparing ? 'phrase-switch' : 'progress-text'">{{ heading }}</strong>
    <span class="practice-summary" :title="[summary, pace, plan].filter(Boolean).join(' · ')">
      <b>{{ summary }}</b>
      <span v-if="recording.pending">{{ tr('captureStudio.allowMicrophoneAccess') }}</span>
      <span v-else-if="preview">{{
        tr('phrasePractice.guideSRecordingOffDuringGuide', { v0: seconds })
      }}</span>
      <span v-else>{{ pace ? pace + ' · ' : '' }}{{ plan }}</span>
    </span>
  </div>
</template>
<style scoped>
.phrase-context,
.practice-summary {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  white-space: nowrap;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.phrase-context strong {
  color: var(--green);
}
.practice-summary {
  color: var(--muted);
}
.practice-summary span,
.practice-summary b,
.phrase-context strong {
  overflow: hidden;
  text-overflow: ellipsis;
}
.practice-summary b {
  flex-shrink: 0;
}
@container stand (max-width: 970px) {
  .practice-summary span {
    display: none;
  }
  .practice-summary b {
    flex-shrink: 1;
  }
}
</style>
