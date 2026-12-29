<script setup lang="ts">
import { tr } from '../i18n'
import { ref, computed } from 'vue'
import {
  blowKeys,
  drawKeys,
  firstPianoBase,
  fretKeys,
  pianoKeys,
  type KeyNote,
} from '../learning/instrumentKeys'
import { vReference } from '../referencePress'
import {
  ArrowUp,
  ArrowDown,
  Guitar,
  ArrowRight,
  PenLine,
  CircleHelp,
  Keyboard as KeyboardIcon,
} from '@lucide/vue'
import { Harmonica as HarmonicaIcon, PianoKeys } from './musicIcons'
import LightField from './LightField.vue'
import Harmonica from './Harmonica.vue'
import type { KeyLights } from '../learning/instruments'
import Keyboard from './Keyboard.vue'
import Frets from './Frets.vue'
import { holes, harp, label, reedText, type Reed } from '../music'
const tuning = defineModel<'standard' | 'dropD' | 'openG'>('tuning', { default: 'standard' })
function jump() {
  document.getElementById('special')?.scrollIntoView({ block: 'start' })
}
const instruments = computed(() => [
  tr('commandCenter.chromaticHarmonica'),
  tr('common.piano'),
  tr('common.guitar'),
])
const piano = ref<InstanceType<typeof Keyboard>>()
defineExpose({ piano })
const enabled = defineModel<boolean>('enabled', { required: true })
const stringNo = defineModel<number>('stringNo', { required: true })
const props = defineProps<{
  held: KeyNote[]
  lights: KeyLights | null
  instrument: number
  reed: Reed
  topD: boolean
  target: number
}>()
const pianoHeld = computed(() => props.held.flatMap((n) => (n.kind === 'piano' ? [n.midi] : [])))
const guitarHeld = computed(() => props.held.filter((n) => n.kind === 'guitar'))
const harpHeld = computed(() => props.held.find((n) => n.kind === 'harmonica'))
const showHoles = ref(false)
const slideNote = (slide: boolean) => label(harp({ ...props.reed, slide }, props.topD))
function holeHint(hole: number, draw: boolean) {
  const reed = { hole, draw, slide: props.reed.slide }
  return reedText(reed) + ' · ' + label(harp(reed, props.topD))
}
const emit = defineEmits<{
  compose: []
  atlas: []
  swap: [index: number]
  pick: [r: Reed]
  slide: [value: boolean]
  select: [midi: number]
}>()
</script>
<template>
  <div class="tabs instruments">
    <button
      v-for="(name, i) in instruments"
      :key="i"
      :class="{ on: instrument === i }"
      :aria-pressed="instrument === i"
      @click="emit('swap', i)"
    >
      <component :is="[HarmonicaIcon, PianoKeys, Guitar][i]" />{{ name }}
    </button>
    <button v-if="instrument === 0" class="drill-link" @click="emit('atlas')">
      {{ tr('encyclopedia.noteReference') }} <ArrowRight :size="15" />
    </button>
    <button v-else class="drill-link" @click="jump">
      {{ instrument === 1 ? tr('instrumentView.midiPlayAlong') : tr('instrumentView.tuningAndChords') }}
      <ArrowRight :size="15" />
    </button>
    <button @click="emit('compose')">
      <PenLine :size="16" />{{ tr('instrumentView.composeWithThisInstrument') }}
    </button>
  </div>
  <section class="panel instrument" :class="{ inhale: !instrument && reed.draw }">
    <div class="stage">
      <LightField
        :hole="instrument ? (target % 12) + 1 : reed.hole"
        :draw="!instrument && reed.draw"
        :slide="!instrument && reed.slide"
      />
      <div class="stagehead">
        <div class="stage-id">
          <b>{{
            [
              tr('harmonicaKeyPicker.keyOfC'),
              (piano?.keyCount ?? pianoKeys.length) + tr('instrumentView.keys'),
              tr('instrumentView.label6Strings'),
            ][instrument]
          }}</b
          ><span>{{
            [
              tr('instrumentView.label12HoleChromaticHarmonica'),
              tr('instrumentView.virtualPiano'),
              tr('compositionGuitar.guitarFretboard'),
            ][instrument]
          }}</span>
          <button
            v-if="!instrument"
            class="hole-guide"
            :aria-label="tr('instrumentView.holesAndSlide')"
            :aria-expanded="showHoles"
            aria-controls="hole-tip"
            :title="tr('instrumentView.holesAndSlide')"
            @click="showHoles = !showHoles"
          >
            <CircleHelp :size="17" />
          </button>
        </div>
        <div v-if="instrument && enabled" class="key-guide">
          <template v-if="instrument === 1">
            <span v-if="pianoHeld.length > 1" class="sounding-notes">{{
              [...pianoHeld]
                .sort((a, b) => a - b)
                .map((n) => label(n))
                .join('　')
            }}</span>
            <template v-else>
              <template v-if="piano?.base === firstPianoBase">{{
                tr('instrumentView.lLowestThreeNotes')
              }}</template
              >{{ tr('instrumentView.zMLowRegisterQI') }}
            </template>
          </template>
          <template v-else>{{ tr('instrumentView.string16SelectStringQ', { v0: stringNo }) }}</template>
        </div>
        <button
          class="key-toggle"
          :aria-label="tr('compositionPiano.computerKeyboard')"
          :aria-pressed="enabled"
          :title="
            enabled
              ? tr('instrumentView.disableComputerKeyboardAndKeyLabels')
              : tr('instrumentView.enableComputerKeyboardAndKeyLabels')
          "
          @click="enabled = !enabled"
        >
          <KeyboardIcon :size="17" />{{ tr('compositionPiano.computerKeyboard')
          }}<span class="led"></span>
        </button>
        <div v-if="instrument === 0" class="switch">
          <button
            :aria-pressed="!reed.slide"
            :title="tr('instrumentView.releaseSlideCurrentFingeringPlays') + slideNote(false)"
            :class="{ on: !reed.slide }"
            @click="emit('slide', false)"
          >
            {{ tr('compositionPiano.releaseSlide') }}
          </button>
          <button
            :aria-pressed="reed.slide"
            :class="{ on: reed.slide }"
            :title="tr('instrumentView.pressSlideCurrentFingeringPlays') + slideNote(true)"
            @click="emit('slide', true)"
          >
            {{ tr('compositionPiano.pressSlide') }}
          </button>
        </div>
      </div>
      <div v-if="!instrument" v-show="showHoles" id="hole-tip">
        <span>{{ tr('instrumentView.countHolesFromLeftToRight') }}</span>
        <b>{{
          tr('instrumentView.holeSlideOutSlideIn', {
            v0: reed.hole,
            v1: reed.draw ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow'),
            v2: slideNote(false),
            v3: slideNote(true),
          })
        }}</b>
      </div>
      <Harmonica
        v-if="instrument === 0"
        :selected="reed.hole"
        :slide="reed.slide"
        @pick="(hole) => emit('pick', { ...reed, hole })"
        @toggle="emit('slide', !reed.slide)"
      />
      <Keyboard
        v-else-if="instrument === 1"
        ref="piano"
        :held="pianoHeld"
        :mapped="enabled"
        :lights="lights"
        :target="target"
        @select="emit('select', $event)"
      />
      <Frets
        v-else
        v-model:string-no="stringNo"
        :held="guitarHeld"
        :shortcuts="enabled ? fretKeys : undefined"
        v-model:tuning="tuning"
        :target="target"
        @select="emit('select', $event)"
      />
    </div>
    <div v-if="instrument === 0" class="chart" :class="{ mapped: enabled }">
      <div v-for="draw in [false, true]" :key="String(draw)" :class="['notes', { draw }]">
        <span
          ><component :is="draw ? ArrowDown : ArrowUp" :size="15" />{{
            draw ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow')
          }}</span
        >
        <button
          v-for="hole in holes"
          :key="hole"
          :class="{
            picked: reed.hole === hole && reed.draw === draw,
            held: harpHeld?.hole === hole && harpHeld.draw === draw,
          }"
          :aria-keyshortcuts="enabled ? (draw ? drawKeys : blowKeys)[hole - 1] : undefined"
          :aria-label="
            hole +
            tr('compositionHarmonica.hole') +
            (draw ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow'))
          "
          :title="holeHint(hole, draw)"
          :aria-pressed="reed.hole === hole && reed.draw === draw"
          v-reference="() => emit('pick', { hole, draw, slide: reed.slide })"
        >
          <kbd aria-hidden="true" v-if="enabled">{{ (draw ? drawKeys : blowKeys)[hole - 1] }}</kbd>
          {{ label(harp({ hole, draw, slide: reed.slide }, topD)) }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.stagehead {
  gap: 12px;
}
.stage-id {
  margin-right: auto;
}
.stage-id .hole-guide {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: #e5dfff;
  margin-left: -5px;
}
.stage-id .hole-guide:is(:hover, [aria-expanded='true']) {
  background: #ffffff30;
  color: white;
}
#hole-tip {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 4px 12px;
  margin: 10px 3% 0;
  border-radius: 9px;
  padding: 8px 12px;
  font-size: 14px;
  line-height: 1.5;
  background: #100c25bf;
  color: #f6f3ff;
}
#hole-tip b {
  color: var(--ray);
}
.sounding-notes {
  font-size: 13px;
  font-weight: 600;
  color: #e1f9bf;
}
.key-guide {
  color: #e4ddff;
  font-size: 13px;
  white-space: nowrap;
}
button.key-toggle {
  display: inline-flex;
  gap: 7px;
  align-items: center;
  background: #1313288c;
  color: #e2dff4;
  border: 1px solid #ffffff30;
  border-radius: 11px;
  padding: 9px 13px;
  font-size: 13px;
}
button.key-toggle:hover {
  background: #ffffff20;
}
.key-toggle .led {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #9a98ab;
}
.key-toggle[aria-pressed='true'] .led {
  background: #d1ff94;
  box-shadow: 0 0 9px #ccff91a8;
}
.chart.mapped {
  padding-block: 14px 16px;
  gap: 7px;
}
.mapped .notes button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: clamp(46px, 6.8vh, 57px);
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.notes kbd {
  display: grid;
  place-items: center;
  background: color-mix(in srgb, currentColor 9%, transparent);
  color: inherit;
  font:
    650 12px/1 -apple-system,
    sans-serif;
  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);
  box-shadow: 0 1px color-mix(in srgb, currentColor 18%, transparent);
  border-radius: 5px;
  min-width: 22px;
  height: 17px;
  padding: 0;
}
.mapped .notes button.held {
  transform: translateY(2px);
  box-shadow:
    inset 0 0 0 2px #fff9,
    0 0 14px color-mix(in srgb, var(--pick) 38%, transparent);
}
.mapped .notes .held kbd {
  color: var(--pick);
  background: #211936;
  border-color: transparent;
}
@media (max-width: 1080px), (max-height: 710px) {
  .chart.mapped {
    padding-block: 10px 11px;
    gap: 6px;
  }
  .key-guide {
    font-size: 12px;
  }
  .mapped .notes button {
    margin-inline: 2px;
    gap: 3px;
    height: 44px;
  }
}
</style>
