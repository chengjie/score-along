<script setup lang="ts">
import { computed } from 'vue'
import type { PracticeRecordingState } from '../learning/usePracticeRecording'
import RecordingControl from './RecordingControl.vue'
import {
  AudioLines,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  Square,
} from '@lucide/vue'

const props = defineProps<{
  recording: PracticeRecordingState
  countingIn: boolean
  stage: 'listen' | 'ready' | 'practice' | 'done'
  starter: boolean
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
  saved?: boolean
  saving: boolean
}>()
const record = defineModel<boolean>('record', { required: true })
defineEmits<{
  toggle: []
  listen: []
  move: [direction: -1 | 1]
  save: []
  exit: []
  finishRecording: []
  toggleInput: []
}>()

const preparing = computed(
  () => !props.preview && (props.stage === 'listen' || props.stage === 'ready'),
)
const number = computed(() =>
  props.first === props.last ? String(props.first) : props.first + '–' + props.last,
)
const hasNext = computed(() => props.last > 0 && props.last < props.total)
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
const action = computed(() => {
  if (props.recording.pending) return '取消连接'
  if (props.preview) return '停止示范'
  if (props.playing) return '暂停跟练'
  if (props.stage === 'listen') {
    if (!props.starter) return '直接跟练'
    if (props.starter && props.phrase === 1) return '听第一句示范'
    return props.phrase ? '听本句示范' : '听选段示范'
  }
  if (props.stage === 'ready') return '开始慢练'
  if (props.stage === 'practice') return '继续慢练'
  return '再练一次'
})
const direct = computed(() => preparing.value && props.stage === 'listen' && !props.starter)
const summary = computed(() => props.range + ' · ' + props.bpm + ' BPM')
</script>

<template>
  <div class="phrase-context">
    <div v-if="preparing" class="phrase-switch" role="group" aria-label="切换乐句">
      <button :disabled="first <= 1" @click="$emit('move', -1)">
        <ChevronLeft :size="15" />上一句
      </button>
      <strong role="status">{{ heading }}</strong>
      <button :disabled="last >= total" @click="$emit('move', 1)">
        下一句<ChevronRight :size="15" />
      </button>
    </div>
    <strong v-else role="status" class="progress-text">{{ heading }}</strong>
    <button class="leave" :disabled="recording.saving" @click="$emit('exit')">
      {{ starter ? '自由看谱' : '自由练习' }}
    </button>
  </div>
  <div class="transport guided-transport">
    <button
      class="start primary"
      :disabled="recording.saving"
      :title="playing && !recording.pending ? '暂停跟练和录音' : undefined"
      @click="$emit('toggle')"
    >
      <Square v-if="preview || recording.pending" :size="15" />
      <Pause v-else-if="playing" :size="16" />
      <AudioLines v-else-if="stage === 'listen' && starter" :size="17" />
      <RotateCcw v-else-if="stage === 'done'" :size="16" />
      <Play v-else :size="16" fill="currentColor" />
      {{ action }}
    </button>
    <div class="transport-aux" v-if="direct || (!preview && stage !== 'listen' && !recording.pending)">
      <button v-if="direct" @click="$emit('listen')" :title="'示范约 ' + seconds + ' 秒，示范时不录音'">
        <AudioLines :size="16" />{{ phrase ? '听本句示范' : '听选段示范' }}
      </button>
      <button v-else-if="stage === 'ready'" @click="$emit('listen')">
        <AudioLines :size="16" />再听一遍
      </button>
      <button
        v-else-if="stage === 'practice'"
        :title="recording.active ? '停止跟练，保留已录片段供回放' : '停止跟练，回到准备页'"
        @click="$emit('finishRecording')"
      >
        <Square :size="13" />结束本轮
      </button>
      <template v-else-if="stage === 'done'">
        <button v-if="hasNext" :disabled="recording.saving" @click="$emit('move', 1)">
          下一句<ChevronRight :size="14" />
        </button>
        <button
          :disabled="saving || saved"
          @click="$emit('save')"
          title="存为书签，只保留选段、速度和循环设置"
        >
          <Check v-if="saved" :size="15" /><Bookmark v-else :size="15" />{{
            saved ? '已保存' : saving ? '保存中…' : '保存这段练习'
          }}
        </button>
      </template>
    </div>
    <div class="practice-summary" :title="[summary, pace, plan].filter(Boolean).join(' · ')">
      <strong>{{ summary }}</strong>
      <span v-if="recording.pending">请允许使用麦克风</span>
      <span v-else-if="preview">示范约 {{ seconds }} 秒 · 示范不录音</span>
      <span v-else>{{ pace ? pace + ' · ' : '' }}{{ plan }}</span>
    </div>
    <slot v-if="preparing" />
    <RecordingControl
      :recording="recording"
      :playing="playing"
      :counting-in="countingIn"
      :idle="stage !== 'practice'"
      :armed="record"
      :disabled="preview || recording.saving"
      :label="stage === 'done' ? '再练时录音' : '录下本次练习'"
      @toggle="stage === 'practice' ? $emit('toggleInput') : (record = !record)"
    />
  </div>
</template>
<style scoped>
.phrase-context,
.phrase-switch {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.phrase-switch strong,
.progress-text {
  color: var(--green);
  font-size: 13px;
  font-weight: 680;
  font-variant-numeric: tabular-nums;
}
.phrase-context button {
  display: flex;
  align-items: center;
  gap: 3px;
  height: 30px;
  padding-inline: 8px;
  font-size: 13px;
  font-weight: 550;
  color: var(--ink);
  border-radius: 7px;
}
.phrase-context .leave {
  color: var(--muted);
  margin-left: 5px;
}
.phrase-context button:enabled:hover {
  background: var(--sea);
  color: var(--green);
}
.practice-summary {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 2px;
  line-height: 1.3;
  font-size: 12px;
  color: var(--muted);
  margin-inline: 6px;
}
.practice-summary strong {
  color: var(--ink);
  font-size: 13px;
  font-weight: 620;
}
.practice-summary > * {
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
@container stand (max-width: 855px) {
  .phrase-context,
  .phrase-switch {
    gap: 3px;
  }
  .phrase-context button {
    padding-inline: 5px;
    font-size: 12px;
  }
  .practice-summary {
    margin: 0;
    font-size: 11px;
  }
  .practice-summary strong {
    font-size: 12px;
  }
}
</style>
