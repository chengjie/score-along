<script setup lang="ts">
import { computed } from 'vue'
import { Play, Pause, Square, Mic, ChevronRight, AudioLines, RotateCcw } from '@lucide/vue'
import ScoreMetronome from './ScoreMetronome.vue'
import type { Rhythm } from '../learning/scorePlayback'
import type { MeterBeat } from '../learning/scoreMeter'
import type { SessionMode } from '../learning/scoreModes'
import PracticeSettings from './PracticeSettings.vue'

const props = defineProps<{
  base: number
  mode: SessionMode
  recording: boolean
  pulse: MeterBeat
  playing: boolean
  preview: boolean
  loading: boolean
  silent: boolean
  scoring: boolean
  busy: boolean
  locked: boolean
  ready: boolean
  pending: boolean
  lap: number
}>()
const bpm = defineModel<number>('bpm', { required: true })
const rhythm = defineModel<Rhythm>('rhythm', { required: true })
const loop = defineModel<boolean>('loop', { required: true })
const count = defineModel<number>('count', { required: true })
const rest = defineModel<number>('rest', { required: true })

const emit = defineEmits<{ toggle: []; preview: []; reset: []; finish: [] }>()
const free = computed(() => props.mode === 'free')

const action = computed(() => {
  if (props.pending) return '取消连接'
  if (props.busy) return props.mode === 'wait' ? '停止等音' : '停止评分'
  if (props.scoring) return props.mode === 'wait' ? '开始等音' : '开始评分'
  return props.playing ? '暂停' : free.value ? '下一音' : '开始练习'
})
</script>
<template>
  <div class="transport" tabindex="-1" :inert="locked">
    <button
      class="primary start"
      @click="emit('toggle')"
      :disabled="scoring && !busy && !pending && !ready"
      :title="scoring && !busy ? '点击后将开启麦克风，从选段起点练习一遍' : action"
    >
      <component
        :is="pending || busy ? Square : playing ? Pause : free ? ChevronRight : scoring ? Mic : Play"
        :size="15"
      />{{ action }}
    </button>
    <div class="transport-aux" :inert="busy || pending">
      <button aria-label="回到起点" title="回到选段起点" class="icon restart" @click="emit('reset')">
        <RotateCcw :size="16" />
      </button>
      <button v-if="recording" title="停止跟练，保留已录片段供回放" @click="emit('finish')">
        <Square :size="14" />结束本轮
      </button>
      <button
        v-else
        class="icon"
        :aria-pressed="preview"
        :aria-label="preview ? '停止示范' : '试听选段示范'"
        :title="preview ? '停止示范' : '单独试听一遍选段，仅用于有权播放的曲谱'"
        @click="emit('preview')"
      >
        <AudioLines :size="17" /><span class="long">{{ preview ? '停止示范' : '听示范' }}</span>
      </button>
    </div>
    <PracticeSettings
      v-model:bpm="bpm"
      v-model:loop="loop"
      v-model:count="count"
      v-model:rest="rest"
      :mode="mode"
      :playing="playing"
      :base="base"
      :lap="lap"
      :scoring="scoring"
      :inert="busy || pending"
    >
      <ScoreMetronome
        v-if="!free && mode !== 'wait'"
        v-model="rhythm"
        :scoring="scoring"
        :pulse="pulse"
        :bpm="bpm"
        :running="playing"
        :preview="preview"
        :loading="loading"
        :silent="silent"
      />
    </PracticeSettings>
    <slot />
  </div>
</template>
