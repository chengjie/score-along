<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import { CassetteTape, ChevronRight, FileAudio, X } from '@lucide/vue'
import { atBeat, type Step } from '../learning/score'
import type { Part } from '../learning/scoreFiles'
import type { ScoreInstrument } from '../learning/scoreGuide'

const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{
  trackName: string
  canSync: boolean
  enabled: boolean
  bpm: number
  beat: number
  steps: Step[]
  instrument: ScoreInstrument
  tonicOctave?: 4 | 5
  parts: Part[]
  part: number
  otherScores: Part[]
}>()
const trackTempo = defineModel<number>('trackTempo', { required: true })
const offsetSeconds = defineModel<number>('offsetSeconds', { required: true })
const emit = defineEmits<{
  attach: [event: Event]
  detach: []
  part: [index: number]
  switchPart: [index: number]
  seek: [index: number]
  record: []
}>()
const parallel = ref(false)
const speed = computed(() => props.bpm / trackTempo.value)
const unavailable = computed(() => {
  if (!props.canSync) return '选择「跟谱练习」并关闭评分。慢练和单独试听时伴奏暂停。'
  if (!props.enabled) return '点底栏「伴奏」即可重新开启，无需重新选文件。'
  if (speed.value < 0.25 || speed.value > 4) return '请将跟奏速度调至伴奏原速的 0.25–4 倍。'
  return ''
})

function chooseTrack(event: Event) {
  const picker = event.target as HTMLInputElement
  if (picker.files?.length) emit('attach', event)
  picker.value = ''
}
function selectPart(event: Event) {
  const picker = event.target as HTMLSelectElement
  const index = Number(picker.value)
  // The parent can ask to keep a pending take before committing this change.
  picker.value = String(props.part)
  emit('part', index)
}
function timing(event: Event, key: 'tempo' | 'offset') {
  const input = event.target as HTMLInputElement
  const model = key === 'tempo' ? trackTempo : offsetSeconds
  if (input.validity.valid && Number.isFinite(input.valueAsNumber)) model.value = input.valueAsNumber
  else input.value = String(model.value)
}
</script>

<template>
  <div class="practice-backing">
    <div class="row">
      <strong>已有伴奏音频同步</strong>
      <small role="status">{{ !trackName ? '未关联' : unavailable ? '已暂停' : '同步就绪' }}</small>
    </div>
    <small v-if="!trackName"
      >选择有权使用的本机音频。在「跟谱练习」中可用底栏「伴奏」开关控制播放，换曲后解除关联。</small
    >
    <small v-else>{{ unavailable || '开始练习时，伴奏将从对应拍位同步播放。' }}</small>
    <div class="row source">
      <label class="pick">
        <FileAudio :size="16" /><span>{{ trackName || '选择伴奏音频' }}</span>
        <input type="file" accept="audio/*" aria-label="选择伴奏音频" @change="chooseTrack" />
      </label>
      <button v-if="trackName" aria-label="移除伴奏" title="移除伴奏" @click="emit('detach')">
        <X :size="16" />
      </button>
    </div>
    <template v-if="trackName">
      <label
        >原速（BPM）<input
          aria-label="原速"
          type="number"
          min="20"
          max="300"
          step="any"
          :value="trackTempo"
          @change="timing($event, 'tempo')"
      /></label>
      <label
        >首拍秒数<input
          type="number"
          step="0.01"
          min="0"
          :value="offsetSeconds"
          @change="timing($event, 'offset')"
      /></label>
    </template>
    <label v-if="parts.length > 1" class="divider">
      MIDI 音轨
      <select aria-label="MIDI 音轨" :value="part" @change="selectPart">
        <option v-for="(t, i) in parts" :key="i" :value="i">{{ t.name }}</option>
      </select>
    </label>
    <details
      v-if="otherScores.length"
      class="divider"
      @toggle="parallel = ($event.target as HTMLDetailsElement).open"
    >
      <summary>其他声部 · {{ otherScores.length }} 轨</summary>
      <template v-if="parallel">
        <small>点音符对照主谱拍位。评分仅针对主练声部的主音。</small>
        <div v-for="(p, i) in otherScores" :key="i" class="part">
          <button @click="emit('switchPart', i)">改练 {{ p.name }}</button>
          <StaffView
            secondary
            :instrument="instrument"
            :tonic-octave="tonicOctave"
            :steps="p.steps"
            :current="atBeat(p.steps, beat)"
            :left="0"
            :right="p.steps.length - 1"
            @seek="emit('seek', atBeat(steps, p.steps[$event].start))"
          />
        </div>
      </template>
    </details>
    <div class="divider">
      <button class="library" @click="emit('record')">
        <CassetteTape :size="16" />录音回放<ChevronRight :size="15" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.practice-backing {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
.practice-backing small {
  font-size: 12px;
  line-height: 1.6;
}
.practice-backing [role='status'] {
  color: var(--green);
}
.practice-backing label {
  min-height: 34px;
  margin: 0;
  border-bottom: 0;
  gap: 8px;
  font-size: 13px;
}
.practice-backing input[type='number'],
.practice-backing select {
  font: inherit;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  border: 1px solid var(--line);
  background: var(--surface);
  padding: 6px 8px;
  border-radius: 8px;
  height: 34px;
  max-width: 60%;
}
.practice-backing input[type='number'] {
  width: 92px;
}
.source {
  gap: 6px;
}
.practice-backing button,
.practice-backing .pick {
  min-height: 34px;
  padding: 6px 10px;
  font-size: 13px;
  background: var(--surface);
  color: var(--ink);
  border-radius: 8px;
  overflow-wrap: anywhere;
}
.practice-backing button:hover,
.practice-backing .pick:hover,
.practice-backing .pick:focus-within {
  color: var(--green);
  background: var(--sea);
}
.practice-backing .pick {
  flex: 1;
  justify-content: center;
  position: relative;
  min-width: 0;
}
.pick:focus-within {
  outline: 2px solid var(--accent);
}
.pick input {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}
.practice-backing .divider {
  border-top: 1px solid var(--line);
  padding-top: 14px;
  margin-top: 4px;
}
summary {
  cursor: pointer;
  font-weight: 600;
  margin-bottom: 5px;
}
.part {
  margin-top: 12px;
}
.part :deep(.row.notation) {
  justify-content: flex-start;
  gap: 6px;
}
.part :deep(.row.notation label) {
  min-height: 26px;
  border: none;
  margin: 0;
}
.library {
  width: 100%;
}
.library svg:last-child {
  margin-left: auto;
}
</style>
