<script setup lang="ts">
import { computed } from 'vue'
import {
  Play,
  Pause,
  Square,
  Mic,
  ChevronRight,
  Headphones,
  Music2,
  CassetteTape,
  RotateCcw,
} from '@lucide/vue'
import ScoreMetronome from './ScoreMetronome.vue'
import { defaultDemoVolume, type Rhythm } from '../learning/scorePlayback'
import type { MeterBeat } from '../learning/scoreMeter'
import type { SessionMode } from '../learning/scoreModes'
import PracticeSettings from './PracticeSettings.vue'

const props = defineProps<{
  base: number
  mode: SessionMode
  canMix: boolean
  track: string
  backing: boolean
  canAttach: boolean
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
const headphones = defineModel<boolean>('headphones', { required: true })
const bpm = defineModel<number>('bpm', { required: true })
const rhythm = defineModel<Rhythm>('rhythm', { required: true })
const loop = defineModel<boolean>('loop', { required: true })
const count = defineModel<number>('count', { required: true })
const rest = defineModel<number>('rest', { required: true })

const emit = defineEmits<{ toggle: []; toggleBacking: []; preview: []; reset: []; finish: [] }>()
const practiceMode = computed(() => (props.guided || props.previewingDrill ? 'beat' : props.mode))
const free = computed(() => practiceMode.value === 'free')
const occupied = computed(() => props.busy || props.pending)
const settingsDisabled = computed(
  () => props.settingsLocked || occupied.value || practiceMode.value === 'wait',
)
const action = computed(() => {
  if (props.actionLabel) return props.actionLabel
  if (props.pending) return '取消连接'
  if (props.busy) return props.mode === 'wait' ? '停止逐音' : '停止评分'
  if (props.scoring) return props.mode === 'wait' ? '开始逐音' : '开始评分'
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
const demoOn = computed(() => props.canMix && rhythm.value.demoEnabled && rhythm.value.demoVolume > 0)
const mixHint = computed(() => {
  if (props.preview) return '试听结束后可调整跟谱声音'
  if (props.guided || props.previewingDrill) return '局部练习时只打拍，可单独试听'
  if (practiceMode.value === 'wait' || free.value) return '选择跟谱练习后可开启'
  if (props.scoring) return '评分时暂停示范音和伴奏，以免影响音高判断'
  return ''
})
function toggleDemo() {
  if (!props.canMix) return
  const on = !demoOn.value
  if (on && !rhythm.value.demoVolume) rhythm.value.demoVolume = defaultDemoVolume
  rhythm.value.demoEnabled = on
}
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
        <Headphones :size="16" /><span>试听</span>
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
        v-model:headphones="headphones"
        :can-mix="canMix"
        :stepwise="practiceMode === 'wait'"
        :scoring="scoring && practiceMode !== 'wait'"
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
    <div class="mix" role="group" aria-label="跟谱声音">
      <button
        class="guide-sound"
        aria-label="示范音"
        :disabled="!canMix || preview || pending"
        :aria-pressed="demoOn"
        :title="mixHint || (demoOn ? '关闭示范音，保持当前进度' : '跟谱时播放旋律，节拍器可独立开关')"
        @click="toggleDemo"
      >
        <Music2 :size="16" /><span>示范音</span>
      </button>
      <button
        class="backing"
        aria-label="伴奏"
        :disabled="!canMix || preview || pending || (!track && !canAttach)"
        :aria-pressed="canMix && backing"
        :title="
          mixHint ||
          (!track
            ? canAttach
              ? '选择本机伴奏音频'
              : '结束本轮后可选择伴奏'
            : (backing ? '暂停伴奏 · ' : '同步播放伴奏 · ') + track)
        "
        @click="emit('toggleBacking')"
      >
        <CassetteTape :size="16" /><span>伴奏</span>
      </button>
    </div>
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
.mix,
.transport-aux {
  display: flex;
  flex: none;
  gap: var(--transport-gap);
}
.transport-aux {
  margin-right: 8px;
}
.transport-aux button,
.mix button,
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
.mix .guide-sound {
  width: 78px;
}
.mix .backing,
.transport-aux .demo {
  width: 68px;
}
.mix button[aria-pressed='true'] {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 24%, transparent);
}
.mix button:is(:hover:enabled, [aria-pressed='true']),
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
@container stand (max-width: 1090px) {
  .transport {
    --transport-gap: 4px;
  }
  .transport-aux {
    margin-right: 2px;
  }
  .transport-aux .demo {
    width: 40px;
    font-size: 12px;
  }
  .transport-aux .demo svg {
    display: none;
  }
}
@container stand (max-width: 945px) {
  .mix .guide-sound {
    width: 56px;
  }
  .mix .backing {
    width: 46px;
  }
  .mix svg {
    display: none;
  }
}
@container stand (max-width: 905px) {
  .mix .guide-sound {
    width: 48px;
  }
  .mix .backing {
    width: 38px;
  }
  .mix button {
    font-size: 12px;
  }
  .transport-aux {
    margin-right: 2px;
  }
  .transport-aux button,
  .transport-aux .demo {
    width: 36px;
  }
}
@container stand (max-width: 785px) {
  .transport {
    --transport-gap: 3px;
  }
  .transport-aux {
    margin-right: 0;
  }
  .transport-aux button,
  .transport-aux .demo {
    width: 31px;
  }
}
</style>
