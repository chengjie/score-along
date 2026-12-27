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
  pending: boolean
  lap: number
  actionLabel?: string
  demoLabel?: string
  demoLocked?: boolean
  canFinish?: boolean
  startDisabled: boolean
  settingsLocked?: boolean
  guided?: boolean
  drill?: boolean
  previewingDrill?: boolean
}>()
const bpm = defineModel<number>('bpm', { required: true })
const rhythm = defineModel<Rhythm>('rhythm', { required: true })
const loop = defineModel<boolean>('loop', { required: true })
const count = defineModel<number>('count', { required: true })
const rest = defineModel<number>('rest', { required: true })

const emit = defineEmits<{ toggle: []; preview: []; reset: []; finish: [] }>()
const practiceMode = computed(() => (props.guided || props.previewingDrill ? 'beat' : props.mode))
const free = computed(() => practiceMode.value === 'free')
const occupied = computed(() => props.busy || props.pending)
const settingsDisabled = computed(
  () => props.settingsLocked || occupied.value || practiceMode.value === 'wait',
)
const action = computed(() => {
  if (props.actionLabel) return props.actionLabel
  if (props.pending) return '取消连接'
  if (props.busy) return props.mode === 'wait' ? '停止等音' : '停止评分'
  if (props.scoring) return props.mode === 'wait' ? '开始等音' : '开始评分'
  return props.playing ? '暂停' : free.value ? '下一音' : '开始练习'
})
const actionIcon = computed(() => {
  if (occupied.value || (props.preview && props.guided)) return Square
  if (props.playing) return Pause
  if (free.value) return ChevronRight
  return props.scoring ? Mic : Play
})
const demo = computed(
  () => props.demoLabel || (props.preview && !props.guided ? '停止示范' : '试听选段示范'),
)
</script>
<template>
  <div class="transport" tabindex="-1" :inert="locked">
    <button
      class="primary start"
      @click="emit('toggle')"
      :disabled="startDisabled"
      :title="scoring && !occupied ? '点击后将开启麦克风，从选段起点练习一遍' : action"
    >
      <component
        :is="actionIcon"
        :size="15"
        :fill="actionIcon === Mic || actionIcon === ChevronRight ? 'none' : 'currentColor'"
      />{{ action }}
    </button>
    <div class="transport-aux">
      <button
        class="finish"
        aria-label="结束本轮"
        :title="recording ? '停止跟练，保留已录片段供回放' : '结束本轮'"
        :disabled="!canFinish"
        @click="emit('finish')"
      >
        <Square :size="14" fill="currentColor" />
      </button>
      <button
        aria-label="回到起点"
        title="回到选段起点"
        class="restart"
        :disabled="occupied || previewingDrill"
        @click="emit('reset')"
      >
        <RotateCcw :size="16" />
      </button>
      <button
        class="demo"
        :aria-pressed="preview"
        :aria-label="demo"
        :disabled="
          demoLocked || occupied || recording || (guided && preview) || (previewingDrill && !demoLabel)
        "
        :title="
          demoLocked
            ? '结束本轮后可试听示范'
            : preview || demoLabel
              ? demo
              : '单独试听一遍选段，仅用于有权播放的曲谱'
        "
        @click="emit('preview')"
      >
        <AudioLines :size="17" /><span>示范</span>
      </button>
    </div>
    <PracticeSettings
      v-model:bpm="bpm"
      v-model:loop="loop"
      v-model:count="count"
      v-model:rest="rest"
      :mode="practiceMode"
      :playing="playing"
      :base="base"
      :lap="lap"
      :scoring="scoring"
      :disabled="settingsDisabled"
    >
      <ScoreMetronome
        v-model="rhythm"
        :scoring="scoring"
        :pulse="pulse"
        :bpm="bpm"
        :running="playing"
        :preview="preview"
        :loading="loading"
        :silent="silent"
        :guided="guided || drill"
        :disabled="occupied || practiceMode === 'wait' || (free && !preview) || previewingDrill"
      />
      <template v-if="previewingDrill" #repeats><slot name="repeats" /></template>
    </PracticeSettings>
    <slot />
  </div>
</template>
<style scoped>
.transport {
  --transport-gap: 6px;
  --control-size: 40px;
  display: flex;
  align-items: center;
  gap: var(--transport-gap);
  min-width: 0;
  height: 58px;
  border-top: 1px solid var(--line);
  white-space: nowrap;
  outline: none;
}
.transport-aux {
  display: flex;
  gap: var(--transport-gap);
  margin-right: 14px;
}
.transport-aux button,
.transport .start {
  height: var(--control-size);
  width: 40px;
  padding: 0;
  gap: 6px;
  font-size: 13px;
  font-weight: 590;
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
}
.transport-aux .demo {
  width: 73px;
}
.transport-aux button:is(:hover, [aria-pressed='true']):enabled {
  background: var(--sea);
  color: var(--green);
}
.transport .start {
  flex: 0 0 110px;
  font-weight: 660;
  color: white;
  background: var(--green);
}
:root[data-theme='night'] .transport .start {
  color: #1c1534;
}
.transport .start:enabled:hover {
  filter: brightness(1.08);
}
@container stand (max-width: 940px) {
  .transport {
    --transport-gap: 4px;
  }
  .transport-aux {
    margin-right: 6px;
  }
  .transport-aux .demo {
    width: 40px;
  }
  .transport-aux .demo span {
    display: none;
  }
}
@container stand (max-width: 780px) {
  .transport-aux {
    margin-right: 2px;
  }
  .transport-aux button,
  .transport-aux .demo {
    width: 36px;
  }
}
</style>
