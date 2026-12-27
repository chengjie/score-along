<script setup lang="ts">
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
const target = computed(() => (props.phrase ? '第 ' + props.phrase + ' 句' : '选段'))
const heading = computed(() => {
  if (props.recording.pending) return '正在连接麦克风…'
  if (props.preview) return '正在播放示范'
  if (preparing.value)
    return (props.phrase ? '' : '选段 · ') + '第 ' + number.value + ' / ' + props.total + ' 句'
  if (props.stage === 'done')
    return props.recording.partial ? '本次练习已结束' : target.value + '已练习 ' + props.count + ' 遍'
  const pass = '第 ' + (props.lap + 1) + (props.count ? ' / ' + props.count : '') + ' 遍'
  return (props.playing ? '跟练中' : '跟练已暂停') + ' · ' + pass
})
const summary = computed(() => props.range + ' · ' + props.bpm + ' BPM')
</script>

<template>
  <div class="phrase-context">
    <strong role="status" :class="preparing ? 'phrase-switch' : 'progress-text'">{{ heading }}</strong>
    <span class="practice-summary" :title="[summary, pace, plan].filter(Boolean).join(' · ')">
      <b>{{ summary }}</b>
      <span v-if="recording.pending">请允许使用麦克风</span>
      <span v-else-if="preview">示范约 {{ seconds }} 秒 · 示范不录音</span>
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
