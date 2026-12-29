<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Keyboard as KeyIcon } from '@lucide/vue'
import { useAudio } from '../audio'
import { moveReed, firstPianoBase, lastPianoBase, pianoWindow } from '../learning/instrumentKeys'
import {
  guitarRows,
  instrumentKey,
  instrumentNames,
  playable,
  type CompositionInstrument,
  type InstrumentNote,
} from '../learning/compositionInstruments'
import type { Tuning } from '../learning/instruments'
import { scoreFingerings, label, reedText, reference, type Reed } from '../music'
import { referencePress } from '../referencePress'
import Keyboard from './Keyboard.vue'
import CompositionHarmonica from './CompositionHarmonica.vue'
import CompositionGuitar from './CompositionGuitar.vue'

const props = withDefaults(
  defineProps<{
    target: number
    harmonicaShift: number
    writing: boolean
    disabled: boolean
    a4: number
    topD?: boolean
    initialCollapsed?: boolean
    fixed?: boolean
    initialSlide?: boolean
    initialBase?: number
    initialString?: number
  }>(),
  { initialString: 1, initialBase: 60 },
)
const emit = defineEmits<{
  note: [midi: number]
  multiple: []
  message: [text: string]
  change: []
  transpose: []
}>()
const instrument = defineModel<CompositionInstrument>('instrument', { default: 'piano' })
const tuning = defineModel<Tuning>('tuning', { default: 'standard' })
const piano = ref<InstanceType<typeof Keyboard>>()
const base = computed(() => piano.value?.base ?? 60)
const stringNo = ref(props.initialString)
const slide = ref(props.initialSlide)
const shiftDown = ref(false)
const slideOn = computed(() => slide.value || shiftDown.value)
const navigation = ref<Reed>()
const collapsed = ref(props.initialCollapsed)
const enabled = ref(false)
const mapped = ref(false)
const held = shallowReactive(new Map<string, InstrumentNote>())
const pressed = computed(() => [...held.values()].map((note) => note.midi))
const last = shallowRef<InstrumentNote>()
// The paper and candidate use written pitches. Keys and sound use physical pitches.
const physicalTarget = computed(() => (props.target < 0 ? -1 : props.target + props.harmonicaShift))
const picked = computed(() =>
  last.value?.midi === physicalTarget.value ? last.value : [...held.values()].at(-1),
)
const target = computed(() => picked.value?.midi ?? physicalTarget.value)
const outside = computed(
  () => target.value >= 0 && !playable(target.value, instrument.value, tuning.value, props.topD),
)
function fingering(midi: number) {
  const all = scoreFingerings(midi, props.topD)
  return all.find((r) => r.slide === slideOn.value) ?? all[0]
}
const selectedReed = computed(() => picked.value?.reed ?? fingering(target.value))

const description = computed(() => {
  const midi = target.value
  if (outside.value) {
    return instrument.value === 'guitar'
      ? tr('compositionPiano.thisNoteIsOutsideTheCurrent')
      : tr('compositionPiano.outOfRange', {
          v0: label(midi),
          v1: uiLabel(instrumentNames[instrument.value]),
        })
  }
  if (instrument.value === 'piano') {
    const { low, high } = pianoWindow(base.value)
    return label(low) + ' – ' + label(high)
  }
  if (instrument.value === 'guitar') {
    const matches = guitarRows(tuning.value)
      .flat()
      .filter((f) => f.midi === midi)
    const p = picked.value?.fret ?? matches.find((f) => f.string === stringNo.value) ?? matches[0]
    return p
      ? tr('compositionGuitar.fretTitle', { v0: p.string, v1: p.fret, v2: label(midi) })
      : tr('compositionGuitar.stringNumber', { v0: stringNo.value })
  }
  const reed = selectedReed.value
  if (reed)
    return (
      reedText(reed) + (props.harmonicaShift ? tr('compositionActions.sounding') : ' · ') + label(midi)
    )
  if (mapped.value && navigation.value) return reedText({ ...navigation.value, slide: slideOn.value })
  return tr('compositionPiano.chromaticLastHoleSlideInDraw') + (props.topD ? 'D7' : 'C7')
})

const audio = useAudio()
watch(audio.problem, (text) => {
  if (text) emit('message', text)
})

function silence() {
  held.clear()
  last.value = undefined
  audio.silence()
}
function reset() {
  silence()
  mapped.value = shiftDown.value = false
  navigation.value = undefined
}
function preview(written: number) {
  const midi = written + props.harmonicaShift
  if (props.disabled || midi < 0 || midi > 127) return
  silence()
  const reed = instrument.value === 'harmonica' ? fingering(midi) : undefined
  void audio.listen(reference(midi, props.a4), instrument.value, reed)
}
function choose(next: CompositionInstrument) {
  if (instrument.value === next) return
  emit('change')
  instrument.value = next
}
function tune(event: Event) {
  const select = event.target as HTMLSelectElement
  emit('change')
  tuning.value = select.value as Tuning
  select.blur()
}
function focusPanel(event: MouseEvent) {
  if ((event.target as Element).closest('select')) return
  event.preventDefault()
  const panel = event.currentTarget as HTMLElement
  panel.focus({ preventScroll: true })
}
function toggleKeys() {
  if (props.disabled) return
  enabled.value = !mapped.value
  reset()
  mapped.value = enabled.value
}
function togglePanel() {
  reset()
  collapsed.value = !collapsed.value
}
function shift(delta: -1 | 1) {
  if (props.disabled) return
  silence()
  piano.value?.shiftOctave(delta, false)
}

// Notes sharing a guitar string or a single breath replace one another.
function voice(note: InstrumentNote) {
  if (note.reed) return 'reed'
  return note.fret ? 'string-' + note.fret.string : 'piano-' + note.midi
}
function sound(note: InstrumentNote) {
  void audio.keyOn(voice(note), reference(note.midi, props.a4), instrument.value, note.reed)
}
// Only an explicit attack can write a note. Updating a fingering, moving
// between strings or restoring an earlier sound must never advance the score.
function press(id: string, note: InstrumentNote) {
  if (held.has(id)) return
  if (note.fret) stringNo.value = note.fret.string
  if (note.reed) navigation.value = undefined
  last.value = note
  held.set(id, note)
  sound(note)
  if (held.size === 1) emit('note', note.midi - props.harmonicaShift)
  else emit('multiple')
}
function release(id: string) {
  const note = held.get(id)
  if (!note) return
  const slot = voice(note)
  const same = [...held.values()].filter((other) => voice(other) === slot)
  held.delete(id)
  if (same.at(-1) !== note) return
  const previous = same.at(-2)
  if (previous) sound(previous)
  else audio.keyOff(slot)
}
let gesture = 0
function playKey(note: InstrumentNote) {
  if (props.disabled) return
  mapped.value = enabled.value
  const id = 'pointer-' + ++gesture
  const down = referencePress()
  press(id, note)
  if (down) down.end = () => release(id)
  else release(id) // Activation by assistive technology has no corresponding up event.
}
function keydown(event: KeyboardEvent) {
  if (!mapped.value || props.disabled || event.defaultPrevented || event.isComposing) return
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const el = event.target
  if (
    el instanceof HTMLElement &&
    (el.isContentEditable ||
      el.closest('input,textarea,select,dialog,[role=textbox],[role=combobox],[role=slider]'))
  )
    return
  const code = event.code
  if (instrument.value === 'piano' && (code === 'Minus' || code === 'Equal')) {
    event.preventDefault()
    if (!event.repeat) shift(code === 'Minus' ? -1 : 1)
    return
  }
  if (instrument.value === 'harmonica') {
    shiftDown.value = event.shiftKey
    if (code === 'KeyS') {
      event.preventDefault()
      if (!event.repeat) slide.value = !slide.value
      return
    }
    if (code.startsWith('Arrow')) {
      const from = navigation.value ??
        last.value?.reed ??
        fingering(physicalTarget.value) ?? { hole: 5, draw: false, slide: slide.value }
      event.preventDefault()
      navigation.value = moveReed(code, from)
      return
    }
  }
  if (instrument.value === 'guitar' && (code === 'ArrowUp' || code === 'ArrowDown')) {
    event.preventDefault()
    stringNo.value = Math.min(6, Math.max(1, stringNo.value + (code === 'ArrowUp' ? -1 : 1)))
    return
  }
  const note = instrumentKey(
    code,
    instrument.value,
    base.value,
    stringNo.value,
    tuning.value,
    slideOn.value,
    props.topD,
  )
  if (!note) {
    if (/^(Digit|Numpad\d|Arrow)/.test(code)) event.preventDefault()
    return
  }
  event.preventDefault()
  if (!event.repeat) press(code, note)
}
watch([instrument, tuning], reset, { flush: 'sync' })
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled) reset()
  },
  { flush: 'sync' },
)
const events = new AbortController()
onMounted(() => {
  const { low, high } = pianoWindow(props.initialBase)
  if (
    piano.value &&
    props.initialBase >= firstPianoBase &&
    props.initialBase <= lastPianoBase &&
    props.initialBase % 12 === 0 &&
    (props.target < 0 || (props.target >= low && props.target <= high))
  )
    piano.value.base = props.initialBase
  const { signal } = events
  // Command shortcuts may swallow other key-up events in macOS.
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Meta') silence()
    },
    { signal },
  )
  window.addEventListener(
    'keyup',
    (event) => {
      if (event.key === 'Shift') shiftDown.value = event.shiftKey
      release(event.code)
    },
    { signal, capture: true },
  )
  window.addEventListener('blur', reset, { signal })
  window.addEventListener('pagehide', reset, { signal })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) reset()
    },
    { signal },
  )
})
onBeforeUnmount(() => {
  events.abort()
  reset()
})
defineExpose({ reset, preview, keydown, mapped, collapsed })
</script>

<template>
  <section
    class="composition-piano"
    :class="{ collapsed }"
    :aria-label="
      tr('compositionPiano.inputMode', {
        v0: uiLabel(instrumentNames[instrument]),
        v1: writing ? tr('composer.insert') : tr('composer.try'),
      })
    "
    tabindex="-1"
    @mousedown="focusPanel"
  >
    <div class="piano-head">
      <div class="instrument-tabs" role="group" :aria-label="tr('compositionPiano.editorInstrument')">
        <button
          v-for="(name, id) in instrumentNames"
          :key="id"
          :aria-pressed="instrument === id"
          :disabled="disabled"
          @click="choose(id)"
        >
          {{ uiLabel(name) }}
        </button>
      </div>
      <span :title="description">{{ description }}</span>
      <button
        v-if="outside && !fixed"
        class="transpose"
        :disabled="disabled"
        @click="emit('transpose')"
      >
        {{ tr('compositionPiano.viewTransposition') }}
      </button>
      <div class="piano-actions">
        <template v-if="!collapsed">
          <select
            v-if="instrument === 'guitar'"
            :value="tuning"
            :aria-label="tr('compositionPiano.guitarTuning')"
            :disabled="disabled"
            @change="tune"
          >
            <option value="standard">{{ tr('compositionPiano.standardTuning') }}</option>
            <option value="dropD">Drop D</option>
            <option value="openG">Open G</option>
          </select>
          <div
            v-if="instrument === 'harmonica'"
            class="slide"
            role="group"
            :aria-label="tr('compositionPiano.harmonicaSlide')"
          >
            <button
              v-for="state in [false, true]"
              :key="Number(state)"
              :aria-pressed="slideOn === state"
              :disabled="disabled"
              :title="mapped ? tr('compositionPiano.pressSToToggleTheSlide') : undefined"
              :aria-keyshortcuts="mapped && slideOn !== state ? 'S' : undefined"
              @click="slide = state"
            >
              {{ state ? tr('compositionPiano.pressSlide') : tr('compositionPiano.releaseSlide') }}
              <kbd v-if="mapped && state" aria-hidden="true">S</kbd>
            </button>
          </div>
          <button :disabled="disabled" :aria-pressed="mapped" @click="toggleKeys">
            <KeyIcon :size="16" />{{ tr('compositionPiano.computerKeyboard') }}
          </button>
        </template>
        <button :aria-expanded="!collapsed" @click="togglePanel">
          <component :is="collapsed ? ChevronUp : ChevronDown" :size="15" />
          {{
            collapsed ? tr('compositionPiano.showInstrument') : tr('compositionPiano.hideInstrument')
          }}
        </button>
      </div>
    </div>
    <CompositionHarmonica
      v-if="!collapsed && instrument === 'harmonica'"
      :target="target"
      :selected="selectedReed"
      :navigation="navigation"
      :disabled="disabled"
      :mapped="mapped"
      :slide="slideOn"
      :top-d="topD"
      @play="playKey"
    />
    <CompositionGuitar
      v-if="!collapsed && instrument === 'guitar'"
      :target="target"
      :picked="picked"
      :disabled="disabled"
      :mapped="mapped"
      :tuning="tuning"
      v-model:string-no="stringNo"
      @play="playKey"
    />
    <div v-show="!collapsed && instrument === 'piano'" class="keybed">
      <button
        :aria-label="tr('compositionPiano.octaveDown')"
        :title="mapped ? tr('compositionPiano.octaveDown2') : tr('compositionPiano.octaveDown')"
        :aria-keyshortcuts="mapped ? '-' : undefined"
        :disabled="disabled || base <= firstPianoBase"
        @click="shift(-1)"
      >
        <ChevronLeft :size="17" />
      </button>
      <Keyboard
        ref="piano"
        compact
        :disabled="disabled"
        :target="instrument === 'piano' ? target : -1"
        :held="pressed"
        :mapped="mapped"
        @select="playKey({ midi: $event })"
      />
      <button
        :aria-label="tr('compositionPiano.octaveUp')"
        :title="mapped ? tr('compositionPiano.octaveUp2') : tr('compositionPiano.octaveUp')"
        :aria-keyshortcuts="mapped ? '=' : undefined"
        :disabled="disabled || base >= lastPianoBase"
        @click="shift(1)"
      >
        <ChevronRight :size="17" />
      </button>
    </div>
  </section>
</template>

<style scoped>
.composition-piano {
  outline: none;
  border-top: 1px solid var(--line);
  user-select: none;
  /* Leave space for all six strings without moving the input and transport bars. */
  height: clamp(184px, 23vh, 208px);
  display: flex;
  flex-direction: column;
  color: var(--ink);
}
.composition-piano.collapsed {
  height: auto;
}
.piano-head,
.instrument-tabs,
.piano-actions,
.slide {
  display: flex;
  align-items: center;
  gap: 10px;
}
.piano-head {
  padding: 0 10px;
  min-height: 35px;
  border-bottom: 1px solid var(--line);
}
.instrument-tabs {
  gap: 4px;
}
@media (max-width: 1160px) {
  .piano-head:lang(en) :is(button, select) {
    padding-inline: 5px;
    font-size: 12px;
  }
  .piano-head:lang(en),
  .piano-head:lang(en) .piano-actions {
    gap: 4px;
  }
}
.instrument-tabs button {
  line-height: 32px;
  border-bottom: 3px solid transparent;
  padding: 0 10px;
}
.instrument-tabs button:is(:hover, [aria-pressed='true']) {
  border-bottom-color: var(--accent);
  color: var(--green);
}
.piano-head span {
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
}
.transpose {
  color: var(--green);
  font-size: 12px;
}
.piano-actions {
  margin-left: auto;
  gap: 6px;
}
.piano-actions button,
.keybed > button,
.piano-actions select {
  border-radius: 6px;
  font-size: 13px;
  gap: 5px;
  color: var(--muted);
}
.piano-actions select,
.slide {
  padding: 1px;
  gap: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 7px;
}
.piano-actions select {
  height: 27px;
  padding: 0 6px;
}
.piano-actions button {
  padding: 4px 8px;
}
.piano-actions button[aria-pressed='true'],
.piano-actions button:hover:enabled,
.keybed > button:hover:enabled {
  color: var(--green);
  background: var(--sea);
}
.slide button[aria-pressed='true'] {
  color: var(--metro-on);
  background: var(--accent);
}
.slide kbd,
.composition-piano :deep(.composition-harmonica kbd),
.composition-piano :deep(.composition-guitar kbd) {
  display: inline-grid;
  place-items: center;
  box-shadow: none;
  min-width: 17px;
  height: 16px;
  padding: 0 2px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--surface);
  color: var(--ink);
  font:
    600 11px/1 ui-monospace,
    monospace;
}
.keybed {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) 24px;
  gap: 3px;
  width: min(100%, 1160px);
  margin: 6px auto;
  padding-inline: 4px;
}
.keybed :deep(.keys) {
  height: 100%;
  width: 100%;
  margin: 0;
  background: #1e1e25;
  border-radius: 7px;
  gap: 1px;
}
.keybed :deep(.keys button) {
  flex-basis: 0;
  min-width: 0;
  border: 0;
  border-radius: 4px;
  background: linear-gradient(#f6f2eb, #fffcf6 14%, #f6f3ee);
  box-shadow:
    inset 0 2px 4px #40332121,
    inset 0 -3px #dedbd6;
  color: #68667b;
  padding: 0 0 9px;
  font-size: 14px;
  transition: none;
  outline-offset: -4px;
}
.keybed :deep(.keys button.black) {
  height: 58%;
  padding-bottom: 11px;
  background: linear-gradient(#34343b, #1b1b20);
  box-shadow:
    inset 0 0 0 1px #09090c,
    inset 0 -7px #101014,
    inset 0 -8px #3b3b44,
    0 3px 4px #0003;
}
.keybed :deep(.keys button:hover:enabled) {
  filter: brightness(0.94);
}
.keybed :deep(.keys button.selected) {
  box-shadow:
    inset 0 0 0 3px #9773fa,
    inset 0 -5px #7356d6;
  color: #5337a8;
}
.keybed :deep(.keys button.held) {
  box-shadow: inset 0 -4px #7354da;
  color: #231744;
  background: linear-gradient(#997cf2, #d3c6ff);
}
</style>
