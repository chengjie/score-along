<script setup lang="ts">
import { tr } from '../i18n'
import { computed, defineAsyncComponent } from 'vue'
import { PianoKeys, Harmonica, PracticeNotes } from './musicIcons'
import { ArrowUpRight, Volume2, Guitar } from '@lucide/vue'
import { scoreFingerings, reedText, reference, label } from '../music'
import { lookupNote, tonicName } from '../learning/encyclopedia'
import { harmonicaOffset, soundingName as performancePitch, pitchName } from '../learning/notation'
import { practiceSounds } from '../tones'
import type { Step } from '../learning/score'
import { positions, type Tuning } from '../learning/instruments'
import { pianoKey, pianoNotes } from '../learning/piano'
import NumberGlyph from './NumberGlyph.vue'
import Keyboard from './Keyboard.vue'
import Frets from './Frets.vue'
const props = defineProps<{
  target: number
  topD: boolean
  a4: number
  step?: Step
  tonicOctave?: 4 | 5
  harpShift?: number
}>()
const emit = defineEmits<{
  listen: [hz: number]
  change: [m: number]
  play: [midi: number]
  lookup: [topic: string]
}>()
const instrument = defineModel<number>('instrument', { required: true })
const instrumentNames = {
  harmonica: 'common.harmonica',
  piano: 'common.piano',
  guitar: 'common.guitar',
}
const tonic = defineModel<number>('tonic', { required: true })
const tuning = defineModel<Tuning>('tuning', { required: true })
const visibleFret = computed(() => positions(tuning.value).some((p) => p.midi === props.target))
const visibleKey = computed(() => !!pianoKey(props.target))
const sound = computed(() => practiceSounds[instrument.value])
const tonicOctave = computed(() => props.tonicOctave ?? 4)
const offset = computed(() =>
  sound.value === 'harmonica' && props.harpShift !== undefined
    ? props.harpShift
    : harmonicaOffset(sound.value, tonicOctave.value),
)
// A score supplies a written pitch. Standalone lookup and the virtual
// instrument compare physical pitches, including the first-hole C4.
const written = computed(() => (props.step ? props.target : props.target - offset.value))
const note = computed(() => lookupNote(written.value, tonic.value, props.step, tonicOctave.value))
const sounding = computed(() => written.value + offset.value)
const soundingName = computed(() =>
  performancePitch(written.value, note.value.step.name, offset.value, note.value.step.fifths),
)
const reeds = computed(() => scoreFingerings(sounding.value, props.topD))
const playable = computed(
  () => [reeds.value.length > 0, visibleKey.value, visibleFret.value][instrument.value],
)
const Staff = defineAsyncComponent(() => import('./StaffView.vue'))
const tones = computed(() => {
  const notes = [...pianoNotes]
  const original = props.step?.midi ?? props.target
  if (!notes.includes(original)) notes.push(original)
  return notes
    .sort((a, b) => a - b)
    .map((midi) => ({
      midi,
      name: props.step?.midi === midi ? props.step.name : pitchName(midi, note.value.step.fifths),
    }))
})
// Centre the whole figure, including the extension dashes on long notes.
const longFigure = computed(() => {
  const { extra, override } = note.value.figure
  if (extra)
    return { transform: 'scale(' + (extra > 3 ? 1 : 1.5) + ') translateX(' + -7 * extra + 'px)' }
  if (override) return { transform: 'scale(1.15) translateX(-24px)' }
})
const hz = computed(() => reference(sounding.value, props.a4))
function pick(m: number) {
  emit('change', m)
  emit('listen', reference(props.step ? m + offset.value : m, props.a4))
}
</script>
<template>
  <section class="panel atlas-panel">
    <div class="atlas-controls">
      <h2><PracticeNotes />{{ tr('noteAtlas.noteExplorer') }}</h2>
      <label
        >{{ tr('noteAtlas.movableDo1') }}
        <select v-model="tonic" :aria-label="tr('noteAtlas.movableDoTonic')">
          <option v-for="i in 12" :key="i" :value="i - 1">{{ tonicName(i - 1, step) }}</option>
        </select>
      </label>
      <label
        >{{ step ? tr('noteAtlas.writtenPitch') : tr('noteAtlas.soundingPitch') }}
        <select
          :aria-label="tr('noteAtlas.viewNoteNames')"
          :value="target"
          @change="pick(Number(($event.target as HTMLSelectElement).value))"
        >
          <option v-for="t in tones" :key="t.midi" :value="t.midi">{{ t.name }}</option>
        </select>
      </label>
      <button class="primary" @click="emit('listen', hz)">
        <Volume2 :size="16" />{{ tr('noteAtlas.preview', { v0: soundingName }) }}
      </button>
    </div>
    <div v-if="note.context" class="context">
      <span>{{ note.context.items.join(' · ') }}</span>
      <button class="link" @click="emit('lookup', note.context.topic)">
        {{ tr('noteAtlas.lookUp', { v0: note.context.topic }) }}
      </button>
    </div>
    <div class="atlas">
      <div class="pitch-example" role="img" :aria-label="note.clef + ' ' + note.step.name">
        <Staff
          :steps="[note.step]"
          :tonic-octave="tonicOctave"
          :current="0"
          :left="0"
          :right="0"
          isolated
        />
      </div>
      <span>{{ tr('noteAtlas.fixedDo') }}<strong>{{ note.fixed }}</strong></span>
      <span>{{ tr('noteAtlas.movableDo') }}<strong>{{ note.movable }}</strong></span>
      <span
        >{{ tr('common.numbered') }}
        <strong class="atlas-degree">
          <NumberGlyph v-bind="note.figure" :style="longFigure" />
          <i v-for="n in note.figure.bars" :key="n" :style="{ top: 36 + (n - 1) * 5 + 'px' }" />
        </strong>
      </span>
    </div>
    <div class="caption">
      <span>{{
        tr('noteAtlas.middle1InNumberedNotationIs', {
          v0: note.clef,
          v1: tonicName(tonic, step),
          v2: tonicOctave,
        })
      }}</span>
      <span>
        {{ offset ? tr('compositionActions.written') : '' }}{{ note.step.name }}
        <template v-if="offset"> {{ tr('noteAtlas.harmonicaPitch', { v0: soundingName }) }}</template>
        <template v-else-if="note.step.name !== label(target)">{{
          tr('noteAtlas.sameAs', { v0: label(target) })
        }}</template>
        · {{ hz.toFixed(2) }} Hz
      </span>
    </div>
    <div class="sources">
      <button
        v-for="(v, i) in practiceSounds"
        :key="v"
        :aria-pressed="sound === v"
        @click="instrument = i"
      >
        <component :is="[Harmonica, PianoKeys, Guitar][i]" :size="16" />{{ tr(instrumentNames[v]) }}
      </button>
      <button class="open-instrument" v-if="playable" @click="emit('play', sounding)">
        {{ tr('noteAtlas.openInInstruments') }} <ArrowUpRight :size="15" />
      </button>
    </div>
    <div v-if="sound === 'harmonica'" class="reed-list">
      <span v-for="r in reeds" :key="[r.hole, r.draw, r.slide].join('/')">{{ reedText(r) }}</span>
      <p v-if="!reeds.length">{{ tr('noteAtlas.pitchOutsideHarmonicaRange') }}</p>
    </div>
    <template v-else-if="sound === 'piano'">
      <Keyboard :target="target" @select="pick" />
      <p v-if="!visibleKey">{{ tr('noteAtlas.pitchOutsideVirtualKeyboardRange') }}</p>
    </template>
    <template v-else>
      <Frets v-model:tuning="tuning" :target="target" @select="pick" />
      <p v-if="!visibleFret">{{ tr('noteAtlas.outsideTheFirst12FretsIn') }}</p>
    </template>
  </section>
</template>
<style scoped>
.atlas-panel {
  padding: clamp(16px, 2cqi, 26px);
}
.atlas-controls,
.atlas-controls label,
.context,
.caption,
.reed-list {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
}
.atlas-controls label {
  color: var(--muted);
  gap: 8px;
}
.atlas-controls h2 {
  font-size: 18px;
  margin-right: auto;
}
.atlas-controls select {
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--field);
  color: var(--ink);
}
.context {
  margin-top: 14px;
  color: var(--muted);
}
.caption {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: var(--muted);
  justify-content: space-between;
}
.atlas {
  margin: 16px 0 10px;
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) repeat(3, 1fr);
  align-items: center;
  text-align: center;
  border-radius: 14px;
  background: #f4f6fc;
  padding: 8px 16px;
  color: #52536b;
}
.atlas strong {
  display: block;
  font: 600 clamp(25px, 4cqi, 34px) Georgia;
  color: #1e1e35;
  position: relative;
  margin: 10px auto;
  width: fit-content;
}
.atlas .atlas-degree {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 40px;
}
.atlas-degree .degree {
  transform: scale(1.65);
}
.atlas-degree i {
  position: absolute;
  width: 22px;
  height: 2px;
  background: currentColor;
}
.pitch-example {
  min-height: 147px;
  min-width: 0;
}
.sources {
  margin: 20px 0 14px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}
.atlas-panel .sources {
  flex-wrap: wrap;
}
.open-instrument {
  margin-left: auto;
}
.reed-list {
  gap: 10px;
}
.reed-list span {
  color: var(--green);
  background: var(--sea);
  border-radius: 8px;
  padding: 9px 12px;
}
.atlas-panel p {
  color: var(--muted);
}
</style>
