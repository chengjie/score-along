<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import PlayAlong from './PlayAlong.vue'
import { selectedInput } from '../audio'
import { rhythmReport } from '../learning/rhythm'
import { latency } from '../learning/studio'
import { tabScale, shapes } from '../learning/hands'
import type { Tuning } from '../learning/instruments'
import { label } from '../music'
import { clickSound } from '../learning/studio'
const props = defineProps<{ tuning: Tuning }>()
const emit = defineEmits<{ tune: [n: number] }>()
const root = ref(48),
  minor = ref(false),
  a = ref(0),
  b = ref(3),
  turn = ref(0),
  changes = ref(0),
  since = ref(0),
  msg = ref(''),
  bpm = ref(72),
  pattern = ref('下上下上'),
  pulse = ref(-1)
const scale = computed(() => tabScale(props.tuning, root.value, minor.value))
const shape = computed(() => shapes[turn.value ? b.value : a.value])
let ctx: AudioContext | undefined,
  raf = 0
let stream: MediaStream | undefined
const measure = ref(false),
  active = ref(false)
function stop() {
  active.value = false
  stream?.getTracks().forEach((t) => {
    t.onended = null
    t.stop()
  })
  stream = undefined
  void ctx?.close()
  ctx = undefined
  cancelAnimationFrame(raf)
  pulse.value = -1
}
function reset() {
  changes.value = turn.value = 0
  since.value = 0
  msg.value = ''
  stop()
}
watch([a, b, pattern, bpm, measure, () => props.tuning], reset)
function transition() {
  if (!since.value) {
    since.value = performance.now()
    msg.value = tr('fretSkills.clickConfirmAfterChangingChords')
    return
  }
  changes.value++
  turn.value = 1 - turn.value
  if (changes.value === 8) {
    const spent = Math.round((performance.now() - since.value) / 100) / 10
    msg.value = tr('fretSkills.eightChangesIn') + spent + tr('fretSkills.sCheckThatEachStringRings')
    since.value = 0
    changes.value = 0
  }
}
async function strum() {
  stop()
  active.value = true
  msg.value = ''
  try {
    const c = (ctx = new AudioContext())
    await c.resume()
    if (c !== ctx) return
    const times: number[] = []
    const waveform = new Float32Array(1024)
    let mic: AnalyserNode | undefined,
      floor = 0.003,
      last = -1000,
      prev = 0.003
    if (measure.value) {
      const input = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          deviceId: selectedInput.value ? { exact: selectedInput.value } : undefined,
        },
      })
      if (c !== ctx) {
        input.getTracks().forEach((t) => t.stop())
        return
      }
      stream = input
      input.getAudioTracks()[0].onended = () => {
        stop()
        msg.value = tr('fretSkills.strummingInputDisconnected')
      }
      mic = c.createAnalyser()
      mic.fftSize = 1024
      c.createMediaStreamSource(input).connect(mic)
    }
    const start = c.currentTime + (mic ? 1.1 : 0.2),
      period = 30 / bpm.value
    for (let i = 0; i < 8; i++) clickSound(c, start + i * period * 2, i % 4 === 0)
    function tick() {
      const k = Math.floor((c.currentTime - start) / period)
      const ms = (c.currentTime - start) * 1000
      if (mic) {
        mic.getFloatTimeDomainData(waveform)
        const rms = Math.sqrt(waveform.reduce((t, x) => t + x * x, 0) / waveform.length)
        if (ms < -250) floor = 0.9 * floor + 0.1 * rms
        else if (
          ms >= -140 &&
          ms - last > Math.min(140, period * 650) &&
          rms > Math.max(0.006, 3 * floor, 1.65 * prev)
        ) {
          last = ms
          times.push(ms - latency(selectedInput.value))
        }
        prev = 0.65 * prev + 0.35 * rms
      }
      if (k >= 16) {
        if (mic) {
          const r = rhythmReport(
            Array.from({ length: 16 }, (_, i) => ({
              bar: 1 + Math.floor(i / 8),
              beat: i % 8,
              time: i * period * 1000,
              period: period * 1000,
              accent: false,
              silent: false,
              hit: pattern.value[i % pattern.value.length] !== '空',
            })),
            times,
          )
          stop()
          if (!times.length) {
            msg.value = tr('fretSkills.noStrumAttacksDetectedThisRound')
            return
          }
          msg.value =
            tr('fretSkills.strummingRhythm') +
            r.score +
            tr('fretSkills.ptsAverageOffset') +
            r.mean +
            tr('fretSkills.msMissed') +
            r.miss +
            tr('fretSkills.extra') +
            r.extra
          return
        }
        stop()
        msg.value = tr('fretSkills.finishedCheckWhetherYourUpstrokesCame')
        return
      }
      pulse.value = k % pattern.value.length
      raf = requestAnimationFrame(tick)
    }
    tick()
  } catch {
    stop()
    msg.value = tr('fretSkills.checkMicrophonePermissionsAndYourAudio')
  }
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') stop()
}
function hide() {
  if (document.hidden) stop()
}
window.addEventListener('keydown', key)
document.addEventListener('visibilitychange', hide)
onBeforeUnmount(() => {
  stop()
  window.removeEventListener('keydown', key)
  document.removeEventListener('visibilitychange', hide)
})
</script>
<template>
  <section class="panel lab frets3">
    <h2>{{ tr('fretSkills.scalePatternsTab') }}</h2>
    <div class="tools">
      <select v-model="root" :aria-label="tr('fretSkills.scaleTonic')">
        <option v-for="n in 12" :key="n" :value="47 + n">{{ label(47 + n) }}</option></select
      ><label><input type="checkbox" v-model="minor" />{{ tr('fretSkills.naturalMinor') }}</label
      ><small>{{ tr('fretSkills.string1IsAtTheTop') }}</small>
    </div>
    <div class="tabline" v-for="i in 6" :key="i">
      <b>{{ tr('fretSkills.string', { v0: i }) }}</b
      ><button
        v-for="s in scale"
        :key="s.midi"
        :disabled="s.string !== i"
        @click="emit('tune', s.midi)"
      >
        {{ s.string === i ? s.fret : '―' }}
      </button>
    </div>
    <template v-if="tuning === 'standard'">
      <h3>{{ tr('fretSkills.barreChordsAndChordChanges') }}</h3>
      <div class="tools">
        <select
          v-for="i in 2"
          :key="i"
          :aria-label="tr('fretSkills.changeChord') + i"
          :value="i === 1 ? a : b"
          @change="
            i === 1
              ? (a = Number(($event.target as HTMLSelectElement).value))
              : (b = Number(($event.target as HTMLSelectElement).value))
          "
        >
          <option v-for="(s, j) in shapes" :key="j" :value="j">{{ s[0] }}</option>
        </select>
        <button :disabled="a === b" @click="transition">
          {{
            since ? tr('fretSkills.confirmChange') + changes + '/8' : tr('fretSkills.startChordChanges')
          }}
        </button>
      </div>
      <div class="stage">
        <b>{{ tr('fretSkills.strings6To1', { v0: shape[0], v1: shape[1] }) }}</b>
        <p>{{ uiLabel(shape[2]) }}</p>
      </div></template
    >
    <PlayAlong :tuning="tuning" />
    <h3>{{ tr('fretSkills.strummingRhythm2') }}</h3>
    <label
      ><input type="checkbox" v-model="measure" :disabled="active" />{{
        tr('fretSkills.detectStrumAttacksWithTheMicrophone')
      }}</label
    >
    <p v-if="measure">{{ tr('fretSkills.wearHeadphonesStayQuietForOne') }}</p>
    <div class="tools">
      <select :aria-label="tr('fretSkills.strummingPattern')" v-model="pattern">
        <option value="下上下上">{{ tr('fretSkills.symbol') }}</option>
        <option value="下空下上空上下上">{{ tr('fretSkills.symbol2') }}</option>
        <option value="下空下空">{{ tr('fretSkills.symbol3') }}</option>
      </select>
      <input type="range" min="40" max="140" v-model.number="bpm" />{{ bpm }} BPM<button
        @click="active ? stop() : strum()"
      >
        {{ active ? tr('fretSkills.stopStrumming') : tr('fretSkills.strumToTheBeat') }}
      </button>
    </div>
    <div class="strip3">
      <span v-for="(s, i) in pattern" :key="i" :class="{ now: i === pulse }">{{
        uiLabel(pattern)[i] ?? s
      }}</span>
    </div>
    <p role="status">{{ msg }}</p>
  </section>
</template>
<style scoped>
.tabline {
  display: grid;
  grid-template-columns: 50px repeat(8, 1fr);
  gap: 4px;
  align-items: center;
  border-bottom: 1px solid var(--line);
}
.tabline button {
  min-height: 0;
  padding: 3px;
}
.tabline button:disabled {
  background: none;
}
.frets3 h3 {
  margin: 20px 0 8px;
}
</style>
