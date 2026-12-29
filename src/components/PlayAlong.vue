<script setup lang="ts">
import { scoreTitle } from '../learning/repertoire'
import { tr } from '../i18n'
import { ref, computed, shallowRef, watch, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { list } from '../learning/shelf'
import { catalog, edition } from '../learning/repertoire'
import type { Sheet } from '../learning/scoreFiles'
import { chordName, keyboardEvents, guitarTab } from '../learning/ensemble'
import { label } from '../music'
import { atBeat } from '../learning/score'
import { velocityReport } from '../learning/hands'
import type { Tuning } from '../learning/instruments'
const Staff = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{
  keys?: {
    device: number
    down: number[]
    held: number[]
    velocity?: Record<number, number>
    pedal: boolean
  }
  tuning?: Tuning
}>()
const books = shallowRef<Sheet[]>(catalog.map(edition))
const id = ref('edition-mozart'),
  all = ref(false),
  i = ref(-1),
  status = ref(''),
  shift = ref(-12),
  bpm = ref(72),
  open = ref(false)
const work = computed(() => books.value.find((s) => s.id === id.value) ?? books.value[0])
const events = computed(() => keyboardEvents(work.value, all.value))
const tab = computed(() => guitarTab(work.value, props.tuning ?? 'standard', shift.value))
const current = computed(() => events.value[i.value])
const span = computed(() => Math.max(0, i.value) - (Math.max(0, i.value) % 8))
let started = 0,
  errors = 0,
  pedal = 0,
  vel: number[] = [],
  release = false,
  raf = 0,
  blocked = false
void list<Sheet>('sheet')
  .then(
    (rows) => (books.value = [...books.value.filter((b) => !rows.some((r) => r.id === b.id)), ...rows]),
  )
  .catch(() => (status.value = tr('playAlong.couldNotLoadTheLocalScore')))
function cancel() {
  cancelAnimationFrame(raf)
  i.value = -1
  status.value = ''
}
watch([id, all, shift, bpm, open, () => props.tuning, () => props.keys?.device], cancel)
function start() {
  cancel()
  i.value = errors = pedal = 0
  vel = []
  started = performance.now()
  release = blocked = false
  if (!props.keys) raf = requestAnimationFrame(tick)
}
function tick(t: number) {
  const steps = work.value.steps,
    at = ((t - started) * bpm.value) / 60000
  if (at >= steps.at(-1)!.start + steps.at(-1)!.length) {
    cancel()
    status.value = tr('playAlong.tabPracticeComplete') + bpm.value + ' BPM'
    return
  }
  i.value = atBeat(steps, at)
  raf = requestAnimationFrame(tick)
}
function play(keys: number[]) {
  if (!current.value) return
  if (!keys.length) {
    blocked = release = false
    return
  }
  if (release) return
  const expected = current.value.notes
  if (keys.some((n) => !expected.includes(n))) {
    if (!blocked) errors++
    blocked = true
    status.value = tr('playAlong.extraNotesReleaseTheKeysAnd')
    return
  }
  if (!expected.every((n) => keys.includes(n))) return
  for (const n of keys) {
    const v = props.keys?.velocity?.[n]
    if (v) vel.push(v)
  }
  if (props.keys?.pedal || props.keys?.held.length) pedal++
  release = true
  i.value++
  status.value = tr('playAlong.releaseTheKeysToContinue')
  if (i.value === events.value.length) {
    const score = Math.round((100 * i.value) / (i.value + errors))
    status.value = tr('playAlong.pieceComplete') + score + tr('hands.pts') + velocityReport(vel, pedal)
    i.value = -1
  }
}
watch(
  () => props.keys,
  (k) => {
    if (k?.device) play(k.down)
  },
)
function hide() {
  if (document.hidden) cancel()
}
function esc(e: KeyboardEvent) {
  if (e.key === 'Escape') cancel()
}
document.addEventListener('visibilitychange', hide)
window.addEventListener('keydown', esc)
onBeforeUnmount(() => {
  cancel()
  document.removeEventListener('visibilitychange', hide)
  window.removeEventListener('keydown', esc)
})
</script>
<template>
  <details class="panel lab along" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>
      {{ keys ? tr('playAlong.midiPlayAlongAndChordRecognition') : tr('playAlong.guitarTabPractice') }}
    </summary>
    <template v-if="open">
      <div class="tools">
        <select v-model="id" :aria-label="tr('playAlong.drillScore')">
          <option v-for="s in books" :key="s.id" :value="s.id">{{ scoreTitle(s) }}</option>
        </select>
        <template v-if="keys"
          ><label
            ><input type="checkbox" v-model="all" />{{
              tr('playAlong.combineSimultaneousNotesAcrossVoices')
            }}</label
          ><b>{{ chordName(keys.down) }}</b></template
        >
        <template v-else
          ><select v-model="shift" :aria-label="tr('playAlong.tabOctave')">
            <option :value="-12">{{ tr('compositionPiano.octaveDown') }}</option>
            <option :value="0">{{ tr('playAlong.originalRegister') }}</option></select
          ><input type="range" min="30" max="180" v-model="bpm" />{{ bpm }} BPM</template
        >
        <button :disabled="!events.length" @click="i < 0 ? start() : cancel()">
          {{ i < 0 ? tr('playAlong.startDrill') : tr('playAlong.stopDrill') }}
        </button>
      </div>
      <template v-if="keys">
        <p>{{ tr('playAlong.playEachGroupInOnsetOrder') }}</p>
        <template v-if="current">
          <b
            >{{ i + 1 }} / {{ events.length }} · {{ current.notes.map((n) => label(n)).join(' + ') }}
            {{ chordName(current.notes) }}</b
          >
          <div v-if="!keys.device" class="tools">
            <button :disabled="i === 0" @click="i--">{{ tr('playAlong.previousGroup') }}</button>
            <button :disabled="i === events.length - 1" @click="i++">
              {{ tr('playAlong.nextGroup') }}
            </button>
          </div>
          <Staff
            instrument="piano"
            secondary
            :tonic-octave="work.tonicOctave"
            :steps="work.steps"
            :left="0"
            :right="work.steps.length - 1"
            :current="atBeat(work.steps, current.start)"
            @seek="
              (j) => {
                const k = events.findIndex((e) => e.start >= work.steps[j].start)
                if (k >= 0) status = tr('playAlong.groupAt', { n: k + 1 })
              }
            "
          />
        </template>
      </template>
      <template v-else>
        <p>{{ tr('playAlong.eightEventsPerScreenString1') }}</p>
        <div v-for="s in 6" :key="s" class="strip3">
          <b>{{ tr('fretSkills.string', { v0: s }) }}</b
          ><span
            v-for="(group, j) in tab.slice(span, span + 8)"
            :key="j"
            :class="{ now: i === span + j }"
            >{{
              group === null
                ? '×'
                : (group.find((p) => p.string === s)?.fret ?? (group.length ? '—' : ' '))
            }}</span
          >
        </div>
      </template>
      <p role="status">{{ status }}</p>
    </template>
  </details>
</template>
