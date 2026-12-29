<script setup lang="ts">
import { tr } from '../i18n'
import { computed, defineAsyncComponent, ref } from 'vue'
import { CassetteTape, ChevronRight, X } from '@lucide/vue'
import FilePicker from './FilePicker.vue'
import { atBeat, type Step } from '../learning/score'
import { partLabel, type Part } from '../learning/scoreFiles'
import type { ScoreInstrument } from '../learning/scoreGuide'
import type { Reed } from '../music'

const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{
  trackName: string
  canSync: boolean
  enabled: boolean
  bpm: number
  readBeat: () => number
  steps: Step[]
  instrument: ScoreInstrument
  transposed: boolean
  tonicOctave?: 4 | 5
  parts: Part[]
  part: number
  otherScores: Part[]
  routesFor: (part: Part) => (Reed | null)[]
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
const routes = computed(() =>
  parallel.value && props.instrument === 'harmonica' ? props.otherScores.map(props.routesFor) : [],
)
const speed = computed(() => props.bpm / trackTempo.value)
const unavailable = computed(() => {
  if (!props.canSync) return tr('practiceBacking.selectPlayAlongAndTurnOff')
  if (!props.enabled) return tr('practiceBacking.clickBackingInTheBottomBar')
  if (speed.value < 0.25 || speed.value > 4) return tr('practiceBacking.setPracticeTempoBetween025')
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
      <strong>{{ tr('practiceBacking.backingAudioSync') }}</strong>
      <small role="status">{{
        !trackName
          ? tr('practiceBacking.unlinked')
          : unavailable
            ? tr('composer.paused')
            : tr('practiceBacking.readyToSync')
      }}</small>
    </div>
    <small v-if="!trackName">{{ tr('practiceBacking.chooseLocalAudioYouHavePermission') }}</small>
    <small v-else>{{ unavailable || tr('practiceBacking.backingStartsOnTheMatchingBeat') }}</small>
    <small v-if="transposed">{{ tr('practiceBacking.backingAudioStaysInItsOriginal') }}</small>
    <div class="row source">
      <FilePicker
        :label="tr('practiceBacking.chooseBackingAudio')"
        :filename="trackName"
        accept="audio/*"
        @change="chooseTrack"
      />
      <button
        v-if="trackName"
        :aria-label="tr('practiceBacking.removeBacking')"
        :title="tr('practiceBacking.removeBacking')"
        @click="emit('detach')"
      >
        <X :size="16" />
      </button>
    </div>
    <template v-if="trackName">
      <label
        >{{ tr('practiceBacking.originalTempoBpm')
        }}<input
          :aria-label="tr('practiceBacking.originalTempo')"
          type="number"
          min="20"
          max="300"
          step="any"
          :value="trackTempo"
          @change="timing($event, 'tempo')"
      /></label>
      <label
        >{{ tr('practiceBacking.firstBeatS')
        }}<input
          type="number"
          step="0.01"
          min="0"
          :value="offsetSeconds"
          @change="timing($event, 'offset')"
      /></label>
    </template>
    <label v-if="parts.length > 1" class="divider">
      {{ tr('practiceBacking.midiTracks') }}
      <select :aria-label="tr('practiceBacking.midiTracks')" :value="part" @change="selectPart">
        <option v-for="(t, i) in parts" :key="i" :value="i">{{ partLabel(t) }}</option>
      </select>
    </label>
    <details
      v-if="otherScores.length"
      class="divider"
      @toggle="parallel = ($event.target as HTMLDetailsElement).open"
    >
      <summary>{{ tr('practiceBacking.otherVoicesTracks', { v0: otherScores.length }) }}</summary>
      <template v-if="parallel">
        <small>{{ tr('practiceBacking.clickANoteToSeeThe') }}</small>
        <div v-for="(p, i) in otherScores" :key="i" class="part">
          <button @click="emit('switchPart', i)">
            {{ tr('practiceBacking.practice', { v0: partLabel(p) }) }}
          </button>
          <StaffView
            secondary
            :instrument="instrument"
            :routes="routes[i]"
            :tonic-octave="tonicOctave"
            :steps="p.steps"
            :current="atBeat(p.steps, readBeat())"
            :left="0"
            :right="p.steps.length - 1"
            @seek="emit('seek', atBeat(steps, p.steps[$event].start))"
          />
        </div>
      </template>
    </details>
    <div class="divider">
      <button class="library" @click="emit('record')">
        <CassetteTape :size="16" />{{ tr('navigation.recordings') }}<ChevronRight :size="15" />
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
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: var(--control-height);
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
.practice-backing button {
  min-height: 34px;
  padding: 6px 10px;
  font-size: 13px;
  background: var(--surface);
  color: var(--ink);
  border-radius: 8px;
  overflow-wrap: anywhere;
}
.practice-backing button:hover {
  color: var(--green);
  background: var(--sea);
}
.source :deep(.file-picker) {
  flex: 1;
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
.part :deep(.preview-bar) {
  gap: 6px;
}
.part :deep(.notation-parts) {
  flex-wrap: wrap;
  height: auto;
}
.library {
  width: 100%;
}
.library svg:last-child {
  margin-left: auto;
}
</style>
