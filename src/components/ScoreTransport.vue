<script setup lang="ts">
import { tr } from '../i18n'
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
  if (props.pending) return tr('app.cancelConnection')
  if (props.busy)
    return props.mode === 'wait' ? tr('scoreTransport.stop') : tr('scoreTransport.stopScoring')
  if (props.scoring)
    return props.mode === 'wait' ? tr('scoreTransport.start') : tr('scoreTransport.startScoring')
  return props.playing
    ? tr('common.pause')
    : free.value
      ? tr('scorePractice.next')
      : tr('scorePractice.start')
})
const actionIcon = computed(() => {
  if (occupied.value || (props.preview && props.guided)) return Square
  if (props.playing) return Pause
  if (free.value) return ChevronRight
  return props.scoring ? Mic : Play
})
const demo = computed(
  () =>
    props.demoLabel ||
    (props.preview && !props.guided
      ? tr('scorePractice.stopGuide')
      : tr('scorePractice.previewSelectionWithGuide')),
)
const demoOn = computed(() => props.canMix && rhythm.value.demoEnabled && rhythm.value.demoVolume > 0)
const mixHint = computed(() => {
  if (props.preview) return tr('scoreTransport.adjustPracticeAudioWhenThePreview')
  if (props.guided || props.previewingDrill) return tr('scoreTransport.drillsUseTheClickOnlyPreview')
  if (practiceMode.value === 'wait' || free.value) return tr('scoreTransport.selectPlayAlongToEnable')
  if (props.scoring) return tr('scoreTransport.guideAndBackingAreMutedDuring')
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
      :title="scoring && !occupied ? tr('scoreTransport.turnOnTheMicAndPractice') : action"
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
        :aria-label="tr('scoreTransport.endTake')"
        :title="
          recording
            ? tr('scoreTransport.stopPracticeAndKeepRecordedAudio')
            : tr('scoreTransport.endTake')
        "
        :disabled="!canFinish"
        @click="emit('finish')"
      >
        <Square :size="14" fill="currentColor" />
      </button>
      <button
        :aria-label="tr('scoreTransport.toStart')"
        :title="tr('scoreTransport.backToSelectionStart')"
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
            ? tr('scoreTransport.previewTheGuideWhenThisTake')
            : preview || demoLabel
              ? demo
              : tr('scoreTransport.playTheSelectionOnceOnlyPreview')
        "
        @click="emit('preview')"
      >
        <Headphones :size="16" /><span>{{ tr('common.preview') }}</span>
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
    <div class="mix" role="group" :aria-label="tr('scoreTransport.practiceAudio')">
      <button
        class="guide-sound"
        :aria-label="tr('scoreTransport.guide')"
        :disabled="!canMix || preview || pending"
        :aria-pressed="demoOn"
        :title="
          mixHint ||
          (demoOn
            ? tr('scoreTransport.muteTheGuideWithoutLosingYour')
            : tr('scoreTransport.playTheMelodyAsYouPractice'))
        "
        @click="toggleDemo"
      >
        <Music2 :size="16" /><span>{{ tr('scoreTransport.guide') }}</span>
      </button>
      <button
        class="backing"
        :aria-label="tr('common.backing')"
        :disabled="!canMix || preview || pending || (!track && !canAttach)"
        :aria-pressed="canMix && backing"
        :title="
          mixHint ||
          (!track
            ? canAttach
              ? tr('scoreTransport.chooseALocalBackingTrack')
              : tr('scoreTransport.chooseABackingTrackWhenThis')
            : (backing ? tr('scoreTransport.pauseBacking') : tr('scoreTransport.playBackingInSync')) +
              track)
        "
        @click="emit('toggleBacking')"
      >
        <CassetteTape :size="16" /><span>{{ tr('common.backing') }}</span>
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
  color: var(--on-primary);
  background: var(--green);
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
