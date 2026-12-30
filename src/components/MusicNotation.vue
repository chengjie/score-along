<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RotateCcw, X } from '@lucide/vue'
import { tr } from '../i18n'
import { signature } from '../learning/notation'
import { vocalMeters, type Rhythm, type VocalGrid } from '../learning/vocalRhythm'
import type { Melody } from '../learning/musicTypes'

const props = defineProps<{
  melody: Melody
  estimate?: Rhythm
  duration: number
  detail: string
  dirty: boolean
}>()
const emit = defineEmits<{
  timing: [value: VocalGrid]
  standard: [value: boolean]
  revert: []
  close: []
}>()
const minorKeys = ['A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯', 'G♯', 'D♯', 'A♯']
const keys = signature.map((name, i) => [name.replace('b', '♭').replace('#', '♯'), minorKeys[i] + 'm'])
const timing = ref({ ...props.melody.timing })
const valid = computed(() => {
  const { bpm, downbeat } = timing.value
  return (
    Number.isFinite(bpm) &&
    bpm >= 30 &&
    bpm <= 200 &&
    Number.isFinite(downbeat) &&
    downbeat >= 0 &&
    downbeat <= props.duration
  )
})
// Keep empty or incomplete numeric inputs local. A partially edited number
// must never invalidate the last readable copy of the song.
watch(
  timing,
  (v) => {
    if (valid.value) emit('timing', { ...v })
  },
  { deep: true },
)
const tempo = computed({
  get: () =>
    Number.isFinite(timing.value.bpm) ? Math.round(timing.value.bpm * 1000) / 1000 : timing.value.bpm,
  set: (bpm: number) => {
    timing.value.bpm = bpm
  },
})
function reset() {
  if (!props.estimate) return
  const { bpm, meter, downbeat, fifths } = props.estimate
  timing.value = { bpm, meter, downbeat, fifths }
}
const guidance = computed(() => {
  const e = props.estimate
  if (!e) return ''
  const missing = []
  if (e.confidence < 0.45) missing.push(tr('recorder.tempo'))
  if (e.meterConfidence < 0.45) missing.push(tr('vocalImport.meter'))
  if (e.keyConfidence < 0.45) missing.push(tr('vocalImport.keySignature'))
  const detected =
    e.keyConfidence >= 0.45
      ? tr('vocalImport.keyDetected', { key: keys[e.fifths + 7]?.[e.minor ? 1 : 0] })
      : ''
  return [
    detected,
    missing.length ? tr('vocalImport.reviewGrid', { fields: missing.join(' / ') }) : '',
  ].join(' ')
})
</script>

<template>
  <section
    class="music-notation"
    :aria-label="tr('musicEditor.settings')"
    @keydown.esc.stop="emit('close')"
  >
    <div class="heading">
      <strong>{{ tr('musicEditor.settings') }}</strong>
      <button :disabled="!estimate" :aria-label="tr('vocalImport.resetTiming')" @click="reset">
        <RotateCcw :size="14" />{{ tr('vocalImport.resetGrid') }}
      </button>
      <button :aria-label="tr('musicEditor.close')" @click="emit('close')"><X :size="16" /></button>
    </div>
    <div class="grid">
      <label
        >{{ tr('recorder.tempo') }} · BPM
        <div class="speed">
          <input
            type="number"
            min="30"
            max="200"
            step=".001"
            v-model.number="tempo"
            :aria-label="tr('vocalImport.analysisTempo')"
          />
          <button
            v-for="factor in [0.5, 2]"
            :key="factor"
            :aria-label="factor < 1 ? tr('vocalImport.halfTempo') : tr('vocalImport.doubleTempo')"
            :disabled="!valid || timing.bpm * factor < 30 || timing.bpm * factor > 200"
            @click="timing.bpm *= factor"
          >
            {{ factor === 0.5 ? '½×' : '2×' }}
          </button>
        </div>
      </label>
      <label
        >{{ tr('vocalImport.meter') }}
        <select v-model="timing.meter" :aria-label="tr('vocalImport.meter')">
          <option v-for="meter in vocalMeters" :key="meter" :value="meter">{{ meter }}</option>
        </select>
      </label>
      <label
        >{{ tr('vocalImport.downbeat') }}
        <input
          type="number"
          min="0"
          step=".001"
          :max="duration"
          v-model.number="timing.downbeat"
          :aria-label="tr('vocalImport.downbeat')"
        />
      </label>
      <label
        >{{ tr('vocalImport.keySignature') }}
        <select v-model.number="timing.fifths" :aria-label="tr('vocalImport.keySignature')">
          <option v-for="(pair, i) in keys" :key="i" :value="i - 7">{{ pair.join(' / ') }}</option>
        </select>
      </label>
    </div>
    <p v-if="!valid" role="alert">{{ tr('vocalImport.invalidGrid') }}</p>
    <p v-else-if="guidance">{{ guidance }}</p>
    <div class="formats" role="group" :aria-label="tr('vocalImport.output')">
      <button :aria-pressed="!melody.standard" @click="emit('standard', false)">
        {{ tr('vocalImport.original') }}
      </button>
      <button :aria-pressed="melody.standard" @click="emit('standard', true)">
        {{ tr('vocalImport.standard') }}
      </button>
    </div>
    <p>{{ melody.standard ? tr('vocalImport.standardHint') : tr('vocalImport.originalHint') }}</p>
    <p v-if="detail">{{ detail }}</p>
    <button
      v-if="melody.beforeReview?.length"
      :disabled="!!melody.undo.length || dirty"
      :title="tr('vocalImport.revertAutoHint')"
      @click="emit('revert')"
    >
      <RotateCcw :size="14" />{{ tr('vocalImport.revertAuto') }}
    </button>
  </section>
</template>

<style scoped>
.music-notation {
  display: grid;
  gap: 12px;
}
.heading,
.speed,
.formats {
  display: flex;
  gap: 4px;
  align-items: center;
}
.heading strong {
  font-size: 15px;
  flex: 1;
}
.grid {
  display: grid;
  grid-template-columns: 1.25fr 1fr;
  gap: 12px;
}
.grid label {
  display: grid;
  gap: 5px;
  color: var(--muted);
  min-width: 0;
}
.grid input,
.grid select {
  font: inherit;
  border-radius: var(--control-radius);
  border: 1px solid var(--line);
  background: var(--field);
  padding: 0 7px;
  color: var(--ink);
  height: 31px;
  width: 100%;
  min-width: 0;
}
p {
  margin: 0;
  color: var(--muted);
  line-height: 1.6;
}
p[role='alert'] {
  color: var(--danger);
}
button {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 4px;
  padding: 0 8px;
  height: 30px;
  font-size: 12px;
  color: var(--green);
  border-radius: 7px;
}
button:enabled:hover {
  background: var(--hover);
}
.speed button {
  background: var(--surface);
}
.formats {
  background: var(--surface);
  padding: 3px;
  border-radius: 9px;
}
.formats button {
  flex: 1;
  color: var(--muted);
}
.formats button[aria-pressed='true'] {
  background: var(--panel);
  color: var(--green);
  box-shadow: var(--shadow-sm);
}
</style>
