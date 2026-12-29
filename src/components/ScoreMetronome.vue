<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, onBeforeUnmount, watch } from 'vue'
import { Metronome } from './musicIcons'
import { VolumeX, ChevronDown, X, Headphones } from '@lucide/vue'
import { clicks, defaultClickVolume, divisions, type Rhythm } from '../learning/scorePlayback'
import type { MeterBeat } from '../learning/scoreMeter'
const rhythm = defineModel<Rhythm>({ required: true })
const headphones = defineModel<boolean>('headphones', { required: true })
const props = defineProps<{
  canMix: boolean
  stepwise: boolean
  bpm: number
  pulse: MeterBeat
  loading: boolean
  running: boolean
  preview: boolean
  silent: boolean
  scoring?: boolean
  disabled?: boolean
  guided?: boolean
}>()
const root = ref<HTMLElement>()
const opener = ref<HTMLButtonElement>()
const open = ref(false)
const free = computed(() => !props.guided && rhythm.value.mode === 'free')
const audible = computed(
  () =>
    !free.value &&
    !props.stepwise &&
    (props.scoring ? headphones.value : rhythm.value.audible) &&
    rhythm.value.volume > 0,
)
const meter = computed(() => props.pulse.beats + '/' + 4 / props.pulse.unit)
function setAudible(on: boolean) {
  if (props.scoring) headphones.value = on
  else rhythm.value.audible = on
}
function toggle() {
  if (free.value) return
  const on = !audible.value
  if (on && !rhythm.value.volume) rhythm.value.volume = defaultClickVolume
  setAudible(on)
}
function changeVolume(event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  rhythm.value.volume = value
  setAudible(value > 0)
}
function changeDemoVolume(event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  rhythm.value.demoVolume = value
  if (props.canMix && !props.preview) rhythm.value.demoEnabled = value > 0
}
function dismiss(event: Event) {
  if (!root.value?.contains(event.target as Node)) open.value = false
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    event.stopPropagation()
    open.value = false
    opener.value?.focus({ preventScroll: true })
  }
}
function remove() {
  document.removeEventListener('pointerdown', dismiss, true)
  document.removeEventListener('focusin', dismiss, true)
  window.removeEventListener('keydown', key, true)
}
watch([() => props.disabled, () => props.guided, () => props.scoring], () => (open.value = false))
watch(open, (on) => {
  if (!on) return remove()
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('focusin', dismiss, true)
  window.addEventListener('keydown', key, true)
})
onBeforeUnmount(remove)
</script>

<template>
  <div class="metro" ref="root">
    <button
      class="sound"
      :class="{ on: audible && !silent && !preview }"
      :disabled="disabled || free || preview"
      :aria-label="tr('common.metronome')"
      :title="
        stepwise
          ? tr('scoreMetronome.pitchControlsProgressInNoteBy')
          : scoring
            ? audible
              ? tr('scoreMetronome.muteHeadphoneClick')
              : tr('scoreMetronome.enableHeadphoneClickWearHeadphonesWhen')
            : preview
              ? tr('scoreMetronome.previewPlaysWithoutAClick')
              : free
                ? tr('scoreMetronome.setYourOwnPaceInFree')
                : audible
                  ? tr('scoreMetronome.muteClick')
                  : tr('scoreMetronome.enableClick')
      "
      :aria-pressed="audible"
      @click="toggle"
    >
      <Headphones v-if="scoring" :size="16" />
      <Metronome v-else-if="audible && !silent && !preview" :size="17" /><VolumeX v-else :size="16" />
      <span class="metro-label">{{ tr('common.metronome') }}</span
      ><span class="meter">{{ meter }}</span>
    </button>
    <button
      ref="opener"
      class="options"
      :disabled="disabled || (free && !preview)"
      :aria-label="tr('scoreMetronome.metronomeSettings')"
      :title="tr('scoreMetronome.countInSubdivisionsVolume')"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronDown :size="14" />
    </button>
    <section v-if="open" class="beat-settings" :aria-label="tr('scoreMetronome.clickGuide')">
      <div class="heading">
        <strong>{{ tr('scoreMetronome.clickGuide') }}</strong><small>♩ = {{ bpm }} BPM</small
        ><button :aria-label="tr('scoreMetronome.closeMetronomeSettings')" @click="open = false">
          <X :size="16" />
        </button>
      </div>
      <p>
        {{
          scoring
            ? tr('scoreMetronome.scoringRunsOncePutOnHeadphones')
            : guided
              ? tr('scoreMetronome.practiceStartsWithAOneBar')
              : rhythm.mode === 'challenge'
                ? tr('scoreMetronome.twoBarsOnTwoBarsSilent')
                : rhythm.demoEnabled && canMix
                  ? tr('scoreMetronome.playTheSelectedPartTheClick')
                  : tr('scoreMetronome.followTheScoreSMeterAnd')
        }}
      </p>
      <label
        class="quiet-choice"
        v-if="!scoring && !guided && (rhythm.mode === 'beat' || rhythm.mode === 'challenge')"
      >
        <input
          type="checkbox"
          :aria-label="tr('scoreMetronome.silentChallenge')"
          :checked="rhythm.mode === 'challenge'"
          :disabled="running || preview"
          @change="rhythm.mode = ($event.target as HTMLInputElement).checked ? 'challenge' : 'beat'"
        />
        {{ tr('scoreMetronome.silentChallengeTwoBarsOnTwo') }}
      </label>
      <div class="choices">
        <label
          >{{ tr('scoreMetronome.countIn')
          }}<select
            :aria-label="tr('scoreMetronome.countIn')"
            :value="guided ? 'bar' : rhythm.lead"
            :disabled="guided || running || loading"
            @change="rhythm.lead = ($event.target as HTMLSelectElement).value as Rhythm['lead']"
          >
            <option value="bar">{{ tr('scoreMetronome.oneBar') }}</option>
            <option value="two">{{ tr('scoreMetronome.twoBeats') }}</option>
            <option value="off">{{ tr('scoreMetronome.none') }}</option>
          </select></label
        >
        <label
          >{{ tr('metronomeTool.subdivision')
          }}<select :aria-label="tr('metronomeTool.subdivision')" v-model.number="rhythm.division">
            <option v-for="(v, i) in divisions" :key="v" :value="i + 1">{{ uiLabel(v) }}</option>
          </select></label
        >
        <label
          >{{ tr('metronomeTool.clickSound')
          }}<select :aria-label="tr('metronomeTool.clickSound')" v-model="rhythm.click">
            <option v-for="(label, id) in clicks" :key="id" :value="id">{{ uiLabel(label) }}</option>
          </select></label
        >
        <label
          >{{ tr('scoreMetronome.guideSound')
          }}<select
            :aria-label="tr('scoreMetronome.guideSound')"
            v-model="rhythm.voice"
            :disabled="running || loading || preview"
          >
            <option value="auto" :title="tr('scoreMetronome.vocalPracticeUsesPiano')">
              {{ tr('scoreMetronome.matchInstrument') }}
            </option>
            <option value="harmonica">{{ tr('common.harmonica') }}</option>
            <option value="guitar">{{ tr('scoreMetronome.steelStringGuitar') }}</option>
            <option value="piano">{{ tr('common.piano') }}</option>
            <option value="violin">{{ tr('scoreMetronome.violin') }}</option>
            <option value="flute">{{ tr('scoreMetronome.flute') }}</option>
          </select></label
        >
      </div>
      <label class="volume"
        >{{ tr('metronomeTool.clickVolume')
        }}<input
          :aria-label="tr('metronomeTool.clickVolume')"
          :value="rhythm.volume"
          @input="changeVolume"
          type="range"
          min="0"
          max="100"
        /><output>{{ rhythm.volume }}%</output></label
      >
      <label class="volume"
        >{{ tr('scoreMetronome.guideVolume')
        }}<input
          :aria-label="tr('scoreMetronome.guideVolume')"
          :value="rhythm.demoVolume"
          @input="changeDemoVolume"
          type="range"
          min="0"
          max="100"
        /><output>{{ rhythm.demoVolume }}%</output></label
      >
      <small>{{ tr('scoreMetronome.whenTheQuarterNoteGetsOne') }}</small>
    </section>
  </div>
</template>
<style scoped>
.metro {
  position: relative;
  flex: 0 0 132px;
  display: flex;
  align-items: center;
  gap: 1px;
  white-space: nowrap;
}
.metro button {
  padding: 0;
  height: var(--control-size);
  background: var(--surface);
  color: var(--ink);
  border-radius: 9px 0 0 9px;
  font-size: 13px;
  gap: 4px;
}
.metro .sound {
  flex: 1;
  font-variant-numeric: tabular-nums;
}
.metro button.on,
.metro button:hover:enabled,
.metro .options[aria-expanded='true'] {
  background: var(--sea);
  color: var(--green);
}
.metro .sound.on {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 20%, transparent);
}
.metro button:disabled {
  opacity: 0.58;
}
.metro .options {
  border-radius: 0 9px 9px 0;
  width: 25px;
}
.beat-settings {
  position: absolute;
  z-index: 30;
  bottom: calc(100% + 10px);
  right: 0;
  max-height: calc(100dvh - 105px);
  overflow-y: auto;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 12px 42px #16132e35;
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 14px 17px;
  width: 320px;
  white-space: normal;
}
.beat-settings .quiet-choice {
  justify-content: flex-start;
  margin-block: 10px 14px;
}
.beat-settings .quiet-choice input {
  flex: none;
}
@container stand (max-width: 1090px) {
  .metro {
    flex-basis: 88px;
  }
  .metro .sound {
    font-size: 12px;
    gap: 3px;
  }
  .metro-label {
    display: none;
  }
}
@container stand (max-width: 905px) {
  .metro {
    flex-basis: 72px;
  }
  .metro .sound {
    font-size: 11px;
    gap: 2px;
  }
  .metro .sound svg {
    width: 14px;
  }
}
@container stand (max-width: 785px) {
  .metro {
    flex-basis: 62px;
  }
  .metro .options {
    width: 21px;
  }
  .metro .sound {
    gap: 1px;
  }
}
.heading,
.volume {
  display: flex;
  align-items: center;
  gap: 10px;
}
.heading strong {
  font-size: 15px;
}
.heading button {
  margin-left: auto;
  height: 26px;
  padding: 5px;
  border-radius: 7px;
}
.beat-settings p,
.beat-settings small {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.45;
}
.beat-settings p {
  margin: 7px 0 12px;
}
.choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  margin-bottom: 12px;
}
.beat-settings label {
  min-height: 0;
  border: none;
  padding: 0;
  margin: 0;
  display: flex;
  font-size: 13px;
  font-weight: 500;
  gap: 5px;
}
.choices label {
  flex-direction: column;
  align-items: stretch;
}
.beat-settings select {
  font: inherit;
  height: 32px;
  padding: 4px 6px;
  margin: 0;
  width: 100%;
}
.beat-settings input {
  flex: 1;
  accent-color: var(--green);
  min-width: 0;
}
.beat-settings output {
  font-variant-numeric: tabular-nums;
  text-align: right;
  min-width: 36px;
}
.beat-settings .volume {
  gap: 10px;
  margin: 8px 0;
}
</style>
