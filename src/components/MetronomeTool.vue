<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, watch, onBeforeUnmount, onMounted } from 'vue'
import {
  ChevronDown,
  Metronome,
  PictureInPicture2,
  Play,
  Square,
  Volume2,
  VolumeX,
  X,
} from '@lucide/vue'
import {
  MetronomePlayer,
  meterDefaults,
  readMetronome,
  type MetronomeFrame,
} from '../learning/metronome'
import { clicks, divisions } from '../learning/scorePlayback'
import { practiceTempo } from '../learning/coach'
import { openStrip, type StripAction, type StripState } from '../learning/metronomeWindow'
import MetronomeTempo from './MetronomeTempo.vue'
import MetronomeBeats from './MetronomeBeats.vue'
import MetronomeAdvanced from './MetronomeAdvanced.vue'
import MetronomeStrip from './MetronomeStrip.vue'

type Mode = 'panel' | 'mini' | 'pinned'
const props = defineProps<{ mode: Mode; night: boolean; blocked: boolean }>()
const emit = defineEmits<{ mode: [mode: Mode]; close: [] }>()
const key = 'studio.metronome.v1'
const settings = ref(readMetronome(localStorage.getItem(key)))
const labels = computed(() => [tr('metronomeTool.noSubdivision'), ...divisions.slice(1).map(uiLabel)])
const dialog = ref<HTMLDialogElement>()
const needle = ref<SVGGElement>()
const advanced = ref(false)
const running = ref(false)
const liveTempo = ref(settings.value.bpm)
const bpm = computed(() => (running.value ? liveTempo.value : settings.value.bpm))
const beat = ref(-1)
const bar = ref(0)
const elapsed = ref(0)
const silent = ref(false)
const done = ref(false)
const failure = ref('')
let lastVolume = settings.value.volume || 65
const clock = computed(() => {
  const time = settings.value.timer
    ? Math.max(0, settings.value.minutes * 60 - elapsed.value)
    : elapsed.value
  return [Math.floor(time / 60), time % 60].map((n) => String(n).padStart(2, '0')).join(':')
})
const state = computed<StripState>(() => ({
  bpm: bpm.value,
  accents: [...settings.value.accents],
  beat: beat.value,
  volume: settings.value.volume,
  running: running.value,
  silent: silent.value,
  night: props.night,
  blocked: props.blocked,
  clock: clock.value,
  notice: props.blocked
    ? tr('metronomeTool.inUse')
    : failure.value
      ? tr('metronomeTool.view')
      : done.value
        ? tr('metronomeTool.finished')
        : '',
}))
const uniform = computed(() =>
  settings.value.divisions.every((d) => d === settings.value.divisions[0])
    ? settings.value.divisions[0]
    : 0,
)
function setMeter() {
  const s = settings.value
  const division = uniform.value || 1
  s.accents = meterDefaults(s.meter)
  s.divisions = s.accents.map(() => division)
}
function cycle(i: number) {
  const accents = settings.value.accents
  if (i >= 0 && i < accents.length) accents[i] = (accents[i] + 3) % 4
}
function mute() {
  if (settings.value.volume) {
    lastVolume = settings.value.volume
    settings.value.volume = 0
  } else settings.value.volume = lastVolume
}

// Keep frame-rate updates local to the pendulum. The strip only needs beat changes.
function move(frame: MetronomeFrame) {
  needle.value?.setAttribute(
    'transform',
    'rotate(' + -68 * Math.cos(frame.phase * Math.PI) + ' 175 120)',
  )
  beat.value = frame.beat
  bar.value = frame.bar + 1
  elapsed.value = Math.floor(frame.elapsed)
  silent.value = frame.silent
  liveTempo.value = frame.bpm
}
const player = new MetronomePlayer(
  move,
  () => {
    stop()
    done.value = true
    elapsed.value = settings.value.minutes * 60
  },
  (message) => {
    stop()
    failure.value = message
  },
)
watch(
  settings,
  (s) => {
    if (done.value) stop()
    player.update(s)
    localStorage.setItem(key, JSON.stringify(s))
  },
  { deep: true },
)
watch(
  () => props.blocked,
  (on) => {
    if (on) stop()
  },
)
function stop() {
  player.stop()
  running.value = done.value = silent.value = false
  beat.value = -1
  elapsed.value = bar.value = 0
  needle.value?.setAttribute('transform', 'rotate(-47 175 120)')
}
function toggle() {
  if (running.value) return stop()
  if (props.blocked) return
  failure.value = ''
  done.value = false
  running.value = true
  elapsed.value = 0
  liveTempo.value = settings.value.bpm
  player.start(settings.value)
}
function setTempo(n: number) {
  const next = practiceTempo(n, bpm.value)
  if (next === settings.value.bpm && next !== bpm.value) player.update(settings.value, true)
  else settings.value.bpm = next
}
const taps: number[] = []
const tapping = ref(false)
let tapTimeout = 0
function tap() {
  const now = performance.now()
  const delta = now - taps[taps.length - 1]
  if (delta < 180) return
  if (delta > 2200) taps.length = 0
  taps.push(now)
  if (taps.length > 6) taps.shift()
  if (taps.length > 1) setTempo((60000 * (taps.length - 1)) / (now - taps[0]))
  tapping.value = true
  clearTimeout(tapTimeout)
  tapTimeout = window.setTimeout(() => (tapping.value = false), 2200)
}
function keydown(e: KeyboardEvent) {
  if (
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.isComposing ||
    (e.target as Element).closest('input,select')
  )
    return
  if (e.code === 'Space') {
    if ((e.target as Element).matches('button:focus-visible')) return
    e.preventDefault()
    if (!e.repeat) toggle()
  } else if (e.key.toLowerCase() === 't' && !e.repeat) tap()
}

let strip: Awaited<ReturnType<typeof openStrip>> | undefined
let connecting = false
let disposed = false
async function pin() {
  if (props.mode === 'pinned') return emit('mode', 'mini')
  if (connecting) return
  connecting = true
  failure.value = ''
  try {
    const handle = await openStrip(state.value, action, () => {
      strip = undefined
      stop()
      emit('mode', 'mini')
    })
    if (disposed || props.mode !== 'mini') return await handle.close()
    strip = handle
    strip.send(state.value)
    emit('mode', 'pinned')
  } catch {
    failure.value = tr('metronomeTool.couldnTPinTheMiniBar')
  } finally {
    connecting = false
  }
}
function unpin() {
  const handle = strip
  strip = undefined
  void handle?.close().catch(() => {
    failure.value = tr('metronomeTool.miniWindowUnresponsiveCloseItAnd')
  })
}
function action(value: StripAction) {
  if (typeof value === 'object') return 'bpm' in value ? setTempo(value.bpm) : cycle(value.accent)
  switch (value) {
    case 'toggle':
      return toggle()
    case 'mute':
      return mute()
    case 'pin':
      return void pin()
    case 'expand':
      return emit('mode', 'panel')
    case 'close':
      return emit('close')
  }
}
watch(state, (s) => strip?.send(s))
watch(
  () => props.mode,
  (mode) => {
    if (mode !== 'pinned') unpin()
  },
)
watch(dialog, (element) => element?.showModal(), { flush: 'post' })
onMounted(() => window.addEventListener('pagehide', stop))
onBeforeUnmount(() => {
  disposed = true
  window.removeEventListener('pagehide', stop)
  clearTimeout(tapTimeout)
  stop()
  unpin()
})
</script>

<template>
  <dialog
    v-if="mode === 'panel'"
    ref="dialog"
    :aria-label="tr('common.metronome')"
    @keydown.stop="keydown"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <div class="layout" :class="{ expanded: advanced }">
      <div class="face">
        <div class="heading">
          <h2 tabindex="-1" autofocus><Metronome :size="21" />{{ tr('common.metronome') }}</h2>
          <button
            :aria-label="settings.volume ? tr('metronomeBeats.mute') : tr('metronomeStrip.unmute')"
            @click="mute"
          >
            <component :is="settings.volume ? Volume2 : VolumeX" :size="17" />
          </button>
          <input
            type="range"
            min="0"
            max="100"
            :aria-label="tr('metronomeTool.clickVolume')"
            v-model.number="settings.volume"
          />
          <span>{{ settings.volume }}%</span>
          <button
            class="shrink"
            :aria-label="tr('metronomeTool.miniMode')"
            @click="emit('mode', 'mini')"
          >
            <PictureInPicture2 :size="16" />{{ tr('metronomeTool.mini') }}
          </button>
          <button :aria-label="tr('metronomeStrip.closeMetronome')" @click="emit('close')">
            <X :size="18" />
          </button>
        </div>
        <svg class="pendulum" viewBox="0 0 350 138" aria-hidden="true">
          <path
            d="M72.1 78.4 A111 111 0 0 1 277.9 78.4"
            fill="none"
            stroke="var(--line)"
            stroke-width="2"
          />
          <path d="M175 29V106" stroke="var(--line)" stroke-dasharray="3 4" />
          <g v-for="i in 33" :key="i" :transform="'rotate(' + (i - 17) * 4.25 + ' 175 120)'">
            <path
              :d="(i - 1) % 4 ? 'M175 14v4' : 'M175 13v10'"
              stroke-linecap="round"
              :stroke="(i - 1) % 4 ? 'var(--line)' : 'var(--muted)'"
            />
          </g>
          <g v-for="a in [-68, 68]" :key="a" :transform="'rotate(' + a + ' 175 120)'">
            <circle
              cx="175"
              cy="9"
              r="6"
              fill="var(--panel)"
              stroke="currentColor"
              stroke-width="2.5"
            />
          </g>
          <path d="M128 120h94" stroke="var(--line)" stroke-linecap="round" stroke-width="3" />
          <g ref="needle" transform="rotate(-47 175 120)" class="needle">
            <path d="M175 120V11" stroke="currentColor" stroke-width="5" stroke-linecap="round" />
            <rect x="162" y="32" width="26" height="19" rx="5" fill="currentColor" />
            <path d="M168 41.5h14" stroke="var(--metro-on)" stroke-linecap="round" stroke-width="2.5" />
          </g>
          <circle cx="175" cy="120" r="11" fill="currentColor" />
          <circle cx="175" cy="120" r="4.5" fill="var(--panel)" />
        </svg>
        <MetronomeTempo :bpm="bpm" @change="setTempo" />
        <div class="beat-row">
          <MetronomeBeats :accents="settings.accents" :beat="beat" @cycle="cycle" />
        </div>
        <div class="controls">
          <label
            >{{ tr('composer.timeSignature') }}
            <select
              :aria-label="tr('composer.timeSignature')"
              v-model="settings.meter"
              @change="setMeter"
            >
              <option v-for="m in ['2/4', '3/4', '4/4', '6/8']" :key="m">{{ m }}</option>
            </select>
          </label>
          <label
            >{{ tr('metronomeTool.subdivision') }}
            <select
              :aria-label="tr('metronomeTool.subdivision')"
              :value="uniform"
              @change="settings.divisions.fill(Number(($event.target as HTMLSelectElement).value))"
            >
              <option v-if="!uniform" value="0" disabled>{{ tr('metronomeTool.perBeat') }}</option>
              <option v-for="(label, i) in labels" :key="i" :value="i + 1">{{ uiLabel(label) }}</option>
            </select>
          </label>
          <label
            >{{ tr('metronomeTool.tone') }}
            <select :aria-label="tr('metronomeTool.clickSound')" v-model="settings.click">
              <option v-for="(label, id) in clicks" :key="id" :value="id">{{ uiLabel(label) }}</option>
            </select>
          </label>
        </div>
        <div class="info">
          <span v-if="blocked">{{ tr('metronomeTool.stopPlayAlongScoringOrRecording') }}</span>
          <span v-else-if="failure" role="alert">{{ failure }}</span>
          <span v-else-if="done" role="status">{{ tr('metronomeTool.practiceComplete') }}</span>
          <span v-else-if="tapping">{{ tr('metronomeTool.keepTappingToSetTempo') }}</span>
          <span v-else-if="running || settings.timer">
            {{ settings.timer ? tr('metronomeTool.remaining') : '' }}{{ clock
            }}<template v-if="bar"> {{ tr('metronomeTool.bar', { v0: bar }) }}</template
            >{{ silent ? tr('metronomeTool.silent') : '' }}
          </span>
          <span v-else>{{
            settings.meter === '6/8'
              ? tr('metronomeTool.setTempoInQuarterNotesClicks')
              : tr('metronomeTool.clickABeatToChangeIts')
          }}</span>
          <button :aria-expanded="advanced" @click="advanced = !advanced">
            {{ tr('metronomeAdvanced.advancedPractice') }}<ChevronDown :size="15" />
          </button>
        </div>
        <div class="actions">
          <button
            :disabled="blocked"
            :aria-label="running ? tr('common.stop') : tr('common.start')"
            @click="toggle"
          >
            <component :is="running ? Square : Play" :size="17" fill="currentColor" />{{
              running ? tr('common.stop') : tr('common.start')
            }}<kbd>{{ tr('metronomeTool.space') }}</kbd>
          </button>
          <button :aria-label="tr('metronomeTool.tapTempo')" @click="tap">
            {{ tr('metronomeTool.tapTempo') }}<kbd>T</kbd>
          </button>
        </div>
      </div>
      <MetronomeAdvanced v-if="advanced" v-model="settings" :labels="labels" />
    </div>
  </dialog>
  <div v-else-if="mode === 'mini'" class="metro-dock">
    <MetronomeStrip :state="state" @action="action" />
  </div>
</template>

<style scoped>
.metro-dock {
  grid-column: -2 / -1;
  grid-row: 2;
  display: flex;
  justify-content: center;
  padding: 0 10px 8px;
}
dialog {
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--panel);
  color: var(--ink);
  padding: 0;
  max-width: calc(100vw - 24px);
  max-height: calc(100dvh - 36px);
  box-shadow: 0 24px 76px #09082042;
}
dialog::backdrop {
  background: #08071365;
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}
.layout {
  display: grid;
  grid-template-columns: min(438px, calc(100vw - 26px));
}
.layout.expanded {
  grid-template-columns: 438px 356px;
}
.face {
  padding: 18px 24px 24px;
  font-variant-numeric: tabular-nums;
}
.heading,
.heading h2,
.info,
.actions {
  display: flex;
  align-items: center;
}
.heading {
  gap: 5px;
  color: var(--muted);
  font-size: 12px;
}
.heading h2 {
  gap: 8px;
  margin-right: auto;
  color: var(--ink);
  font-size: 17px;
  outline: 0;
}
.heading h2 svg,
.pendulum {
  color: var(--green);
}
.heading input {
  margin: 0;
  width: 68px;
  accent-color: var(--green);
  cursor: pointer;
}
.heading span {
  min-width: 34px;
  text-align: right;
}
.heading button,
.info button {
  padding: 7px;
  gap: 4px;
  border-radius: 7px;
  font-size: 13px;
}
.heading .shrink {
  margin-left: 7px;
}
.heading button:hover,
.info button:hover {
  color: var(--green);
  background: var(--surface);
}
.pendulum {
  display: block;
  width: 350px;
  max-width: 100%;
  margin: 18px auto 0;
}
.beat-row {
  margin: 18px 0;
  min-height: 49px;
  display: flex;
  align-items: center;
}
.controls {
  display: grid;
  grid-template-columns: 1fr 1.25fr 1fr;
  gap: 12px;
}
.controls label {
  display: grid;
  gap: 7px;
  color: var(--muted);
  font-size: 12px;
}
.controls select {
  width: 100%;
  height: 36px;
  background: var(--surface);
  color: var(--ink);
  border-radius: 8px;
  padding: 0 9px;
  font-size: 14px;
  font-weight: 500;
}
.info {
  justify-content: space-between;
  gap: 8px;
  margin: 14px 0;
  color: var(--muted);
  font-size: 12px;
  min-height: 32px;
}
.info button {
  color: var(--green);
  flex-shrink: 0;
  margin-right: -6px;
}
.info button[aria-expanded='true'] svg {
  transform: rotate(180deg);
}
.actions {
  gap: 12px;
}
.actions button {
  flex: 1;
  border-radius: 11px;
  background: var(--surface);
  height: 47px;
  font-size: 15px;
}
.actions button:first-child {
  flex: 1.35;
  color: var(--metro-on);
  background: var(--green);
}
.actions button:hover:enabled {
  filter: brightness(1.07);
  box-shadow: 0 0 0 1px var(--accent);
}
.actions button:active:enabled {
  transform: scale(0.985);
}
.actions kbd {
  background: transparent;
  border: 0;
  color: inherit;
  font: inherit;
  font-weight: 450;
  font-size: 11px;
  padding: 1px 5px;
  border-radius: 4px;
  opacity: 0.78;
  box-shadow: 0 0 0 1px currentColor;
  margin-left: 4px;
}
@media (max-width: 830px) {
  .layout.expanded {
    grid-template-columns: min(438px, calc(100vw - 26px));
  }
}
@media (prefers-reduced-motion: reduce) {
  .needle {
    transform: none;
  }
}
</style>
