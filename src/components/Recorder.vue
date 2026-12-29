<script setup lang="ts">
import { scoreTitle } from '../learning/repertoire'
import { tr, locale, uiLabel } from '../i18n'
import { computed, ref, shallowRef, onBeforeUnmount, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  AudioLines,
  Clock3,
  Disc3,
  Download,
  Headphones,
  Library,
  ListMusic,
  Pause,
  Play,
  Save,
  Square,
  Star,
  Trash2,
  Undo2,
} from '@lucide/vue'
import FilePicker from './FilePicker.vue'
import { VoiceMic } from './musicIcons'
import {
  flags,
  tapInput,
  waitForUnmute,
  rate,
  limit,
  pcm,
  samples,
  plot,
  encodeAudio,
  measureDelay,
  makeTape,
  retainedReview,
  tapeUrl,
  type Tape,
} from '../learning/tape'
import { clamp, clickSound, latency, delayKey } from '../learning/studio'
import { selectedInput as device } from '../audio'
import { list, put, remove } from '../learning/shelf'
import { atBeat } from '../learning/score'
import type { Sheet } from '../learning/scoreFiles'
import TakeReport from './TakeReport.vue'
import Mixer from './Mixer.vue'
import { recordingMeasures, recordingSteps, splice } from '../learning/review'
import { spectrum } from '../capture/monitor'
import { label } from '../music'
type RecordingContext = { sheet: Sheet; bpm: number; harmonicaShift?: number }
const props = defineProps<{ a4: number; tolerance: number; context?: RecordingContext }>()
const devices = ref<MediaDeviceInfo[]>([]),
  lag = ref(latency(device.value)),
  db = ref(-100),
  floor = ref(-100)
watch(device, (v) => (lag.value = latency(v)))
function setLag() {
  lag.value = Math.round(clamp(lag.value, 0, 500))
  localStorage.setItem(delayKey(device.value), String(lag.value))
}
const busy = ref(''),
  msg = ref(''),
  clock = ref(0),
  tapes = shallowRef<Tape[]>([]),
  sheets = shallowRef<Sheet[]>([])
const current = ref<Tape>(),
  draft = ref(false),
  a = ref(0),
  b = ref(0),
  speed = ref(1),
  shift = ref(0),
  loop = ref(false),
  head = ref(0),
  live = ref(false)
const keep = ref(0),
  other = ref(''),
  mix = ref(false),
  gain = ref(0.5),
  deleting = ref(false)
const audio = computed(() => (current.value ? samples(current.value.audio) : new Int16Array()))
const duration = computed(() => audio.value.length / rate),
  points = computed(() => plot(audio.value, props.a4))
const sheet = computed(() => sheets.value.find((s) => s.id === current.value?.sheet))
// A different score has its own written register. Keep the offset only for
// the original link, including when the user undoes an unsaved reassignment.
let originalLink: Pick<Tape, 'sheet' | 'harmonicaShift'> = {}
function rememberLink({ sheet, harmonicaShift }: Tape) {
  originalLink = { sheet, harmonicaShift }
}
const linkedSheet = computed({
  get: () => current.value?.sheet,
  set(id: string | undefined) {
    if (!current.value) return
    current.value.sheet = id
    current.value.harmonicaShift = id === originalLink.sheet ? originalLink.harmonicaShift : undefined
  },
})
// The selected score origin is local to this listening session. Keep it
// separate from the saved audio offset, which is measured in seconds.
const first = ref(0)
watch(
  [() => current.value?.id, () => current.value?.sheet],
  () => {
    first.value = 0
  },
  { flush: 'sync' },
)
const measures = computed(() => (sheet.value ? recordingMeasures(sheet.value.steps) : []))
const excerpt = computed(() => {
  const steps = sheet.value && current.value ? recordingSteps(current.value, sheet.value) : []
  const origin = steps[first.value]?.start ?? 0
  return steps.slice(first.value).map((s) => ({ ...s, start: s.start - origin }))
})
const beat = computed(() =>
  current.value ? ((head.value - current.value.start) * current.value.bpm) / 60 : 0,
)
const index = computed(() => (sheet.value ? atBeat(excerpt.value, beat.value) : 0))
const linked = computed(() => excerpt.value[index.value])
const concerns = computed(() =>
  current.value && sheet.value
    ? flags(
        points.value,
        duration.value,
        excerpt.value,
        current.value.bpm,
        current.value.start,
        props.tolerance,
      )
    : [],
)
const mixer = ref<InstanceType<typeof Mixer>>()
const frequencyBin = computed(() => Math.floor((head.value * rate) / 512) * 512)
const spectrumAtHead = computed(() =>
  spectrum(
    Float32Array.from(
      audio.value.subarray(Math.max(0, frequencyBin.value - 1024), frequencyBin.value + 1024),
      (x) => x / 32768,
    ),
    rate,
  ),
)
const referenceLine = computed(() => {
  const t = current.value
  if (!sheet.value || !t || !duration.value || !t.bpm) return ''
  return excerpt.value
    .filter((s) => s.midi !== null)
    .map(
      (s) =>
        'M' +
        (1000 * (t.start + (s.start * 60) / t.bpm)) / duration.value +
        ' ' +
        clamp(158 - (s.midi! - 48), 105, 177) +
        'h' +
        (60000 * s.length) / t.bpm / duration.value,
    )
    .join(' ')
})
function trim(cut: boolean) {
  try {
    const left = a.value,
      right = b.value
    const p = splice(audio.value, left, right, cut)
    const prev = current.value!
    if (p.length < rate * 0.25) throw Error()
    create(p, prev.title.slice(0, 82) + (cut ? tr('recorder.cut') : tr('recorder.selection')))
    current.value!.bpm = prev.bpm
    if (!cut && prev.start >= left && prev.start < right) {
      current.value!.start = prev.start - left
      current.value!.sheet = prev.sheet
      current.value!.harmonicaShift = prev.harmonicaShift
      rememberLink(prev)
    }
    msg.value = tr('recorder.createdASeparateDraftAndKept')
  } catch {
    msg.value = tr('recorder.leaveAtLeast025Seconds')
  }
}
const best = computed(() => tapes.value.filter((t) => t.star).length)
const pitch = computed(
  () => points.value[Math.floor((head.value / duration.value) * points.value.length)]?.midi,
)
let session = 0,
  ctx: AudioContext | undefined,
  stream: MediaStream | undefined,
  closeTap: (() => void) | undefined,
  timer = 0
let chunks: Float32Array[] = [],
  frames = 0,
  expected = 0,
  last = 0
const player = new Audio(),
  layer = new Audio()
let raf = 0
function pause() {
  mixer.value?.stop()
  cancelAnimationFrame(raf)
  player.pause()
  layer.pause()
  for (const p of [player, layer])
    if (p.src) {
      URL.revokeObjectURL(p.src)
      p.removeAttribute('src')
    }
  live.value = false
}
function pos(t: number) {
  head.value = clamp(t, 0, duration.value)
  if (live.value) {
    player.currentTime = head.value
    if (mix.value && layer.src) layer.currentTime = head.value
  }
}
function track() {
  if (!live.value) return
  head.value = player.currentTime
  if (head.value >= b.value || player.ended) {
    if (loop.value) {
      pos(a.value)
      void player.play()
      if (mix.value && layer.src) void layer.play()
    } else {
      pause()
      return
    }
  }
  raf = requestAnimationFrame(track)
}
async function play() {
  pause()
  if (b.value <= a.value || !current.value) {
    msg.value = tr('recorder.theEndMustComeAfterThe')
    return
  }
  try {
    const sources = [player],
      second = tapes.value.find((t) => t.id === other.value)
    if (mix.value && second && second.id !== current.value.id) sources.push(layer)
    head.value = head.value >= a.value && head.value < b.value - 0.03 ? head.value : a.value
    for (const p of sources) {
      p.src = tapeUrl(p === player ? audio.value : samples(second!.audio))
      p.currentTime = head.value
      p.volume = p === player ? 1 : gain.value
      p.preservesPitch = !shift.value
      p.playbackRate = shift.value ? 2 ** (shift.value / 12) : speed.value
    }
    live.value = true
    await Promise.all(sources.map((p) => p.play()))
    track()
  } catch {
    pause()
    msg.value = tr('recorder.couldnTPlayThisClip')
  }
}
async function refresh() {
  try {
    const all = await list<Tape>('tape')
    for (const t of all) if (t.expires && t.expires <= Date.now()) await remove(t.id)
    tapes.value = all.filter((t) => !t.expires || t.expires > Date.now())
    sheets.value = await list<Sheet>('sheet')
  } catch {
    msg.value = tr('recorder.couldnTReadYourLocalRecordings')
  }
}
void refresh()
async function inputs() {
  try {
    devices.value = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput' && d.deviceId,
    )
  } catch {
    msg.value = tr('recorder.couldnTListInputDevicesTry')
  }
}
void inputs()
const savedDetails = ref('')
function details() {
  const t = current.value
  return t ? JSON.stringify([t.title, t.start, t.bpm, t.note, t.sheet, t.star, keep.value]) : ''
}
const unsaved = computed(() => draft.value || (!!current.value && details() !== savedDetails.value))
const leaveWarning = computed(() =>
  draft.value
    ? tr('recorder.thisRecordingHasnTBeenSaved')
    : unsaved.value
      ? tr('recorder.youLlLoseChangesToThe')
      : '',
)
function prepareLeave() {
  pause()
  if (busy.value) end(busy.value === '录音中', tr('recorder.captureStoppedListenToTheAvailable'))
}
defineExpose({ leaveWarning, prepareLeave, audioBusy: computed(() => !!busy.value || live.value) })
function open(t: Tape, fresh = false) {
  pause()
  rememberLink(t)
  current.value = { ...t }
  draft.value = fresh
  head.value = a.value = 0
  b.value = duration.value
  msg.value = ''
  deleting.value = false
  keep.value = t.expires ? Math.max(1, Math.ceil((t.expires - Date.now()) / 86400000)) : 0
  savedDetails.value = details()
}
function create(p: Int16Array, title: string, linked?: RecordingContext) {
  if (p.length < rate * 0.25) {
    msg.value = tr('recorder.lessThan025SecondsOf')
    return
  }
  const tape = makeTape(p, title, linked?.bpm ?? 80, linked?.sheet.id)
  if (linked?.harmonicaShift) tape.harmonicaShift = linked.harmonicaShift
  open(tape, true)
}
let overdubAt: number | undefined
function end(save = false, notice = '') {
  const hz = ctx?.sampleRate ?? 48000
  session++
  clearInterval(timer)
  closeTap?.()
  closeTap = undefined
  stream?.getTracks().forEach((t) => {
    t.onended = t.onmute = null
    t.stop()
  })
  stream = undefined
  mixer.value?.stop()
  void ctx?.close()
  ctx = undefined
  busy.value = ''
  if (save && frames) {
    const data = new Float32Array(frames)
    let i = 0
    for (const block of chunks) {
      data.set(block, i)
      i += block.length
    }
    create(
      pcm(data, hz).subarray(Math.round((overdubAt ?? 0) * rate)),
      (props.context?.sheet.name.slice(0, 60) ?? tr('common.performance')) +
        ' · ' +
        new Date().toLocaleString(locale.value),
      props.context,
    )
  }
  overdubAt = undefined
  chunks = []
  frames = 0
  if (notice) msg.value = notice
}
async function begin(test = false, overdub = false) {
  pause()
  msg.value = ''
  busy.value = '连接中'
  clock.value = 0
  const id = ++session
  try {
    const c = (ctx = new AudioContext())
    await c.resume()
    if (id !== session) return
    const input = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: device.value ? { exact: device.value } : undefined,
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
      },
    })
    if (id !== session) {
      input.getTracks().forEach((t) => t.stop())
      return
    }
    stream = input
    void inputs()
    const track = input.getAudioTracks()[0]
    if (
      !track ||
      track.readyState === 'ended' ||
      (device.value && track.getSettings?.().deviceId && track.getSettings().deviceId !== device.value)
    )
      throw Error(tr('recorder.deviceChanged'))
    const interrupted = (reason: string) => {
      if (id === session) end(!test, reason)
    }
    track.onended = () => interrupted(tr('recorder.deviceDisconnectedAudioCapturedBeforeThe'))
    if (track.muted) {
      const warmup = waitForUnmute(track)
      closeTap = warmup.cancel
      await warmup.ready
      if (id !== session) return
      if (track.muted) return interrupted(tr('recorder.theMicIsMutedUnmuteIt'))
    }
    track.onmute = () => interrupted(tr('recorder.theMicWasMutedCaptureStopped'))
    const hits: number[] = [],
      cues: number[] = [],
      noise: number[] = []
    expected = 0
    last = performance.now()
    const discontinuity = () => interrupted(tr('recorder.captureStoppedDueToAGap'))
    const consume = (block: Float32Array, time: number) => {
      if (id !== session) return
      if (expected && Math.abs(time - expected) > 0.12) return discontinuity()
      last = performance.now()
      let sum = 0
      for (const x of block) sum += x * x
      db.value = Math.round(10 * Math.log10(Math.max(1e-10, sum / block.length)))
      expected = time + block.length / c.sampleRate
      if (test) {
        if (time < cues[0] - 0.12) {
          noise.push(db.value)
          floor.value = noise.slice().sort((a, b) => a - b)[Math.floor(noise.length / 2)]
        }
        const threshold = Math.max(0.009, 10 ** ((floor.value + 15) / 20))
        const k = block.findIndex((x) => Math.abs(x) > threshold)
        if (k >= 0 && time - (hits.at(-1) ?? -1) > 0.4) hits.push(time + k / c.sampleRate)
        if (time > cues[3] + 0.58) {
          const result = measureDelay(
            hits.map((t) => t * 1000),
            cues.map((t) => t * 1000),
          )
          end()
          if (result !== null) {
            lag.value = result
            setLag()
            msg.value =
              tr('recorder.savedRoundTripLatency') +
              result +
              tr('recorder.msNoiseFloor') +
              floor.value +
              ' dBFS'
          } else msg.value = tr('recorder.fewerThanThreeConsistentEchoesTry') + floor.value + ' dBFS'
        }
      } else {
        if (overdub && overdubAt === undefined) {
          const when = c.currentTime + 0.15
          overdubAt = Math.max(0, when - time + lag.value / 1000)
          mixer.value?.start(c, when)
        }
        chunks.push(block)
        frames += block.length
        clock.value = frames / c.sampleRate
        if (clock.value >= limit) end(true, tr('recorder.label10MinuteLimitReached'))
      }
    }
    const detach = await tapInput(c, input, consume, discontinuity)
    if (id !== session) {
      detach()
      return
    }
    closeTap = detach
    busy.value = test ? '校准中' : '录音中'
    if (test)
      for (let i = 0; i < 4; i++) {
        const t = c.currentTime + 0.8 + i * 0.76
        cues.push(t)
        clickSound(c, t, true)
      }
    last = performance.now()
    timer = window.setInterval(() => {
      if (performance.now() - last > 1700) interrupted(tr('recorder.noInputForAnExtendedPeriod'))
    }, 300)
  } catch {
    if (id === session) end(false, tr('recorder.couldnTRecordCheckMicrophoneAccess'))
  }
}
async function load(e: Event) {
  const input = e.target as HTMLInputElement,
    f = input.files?.[0]
  input.value = ''
  if (!f) return
  const id = ++session
  busy.value = '解码中'
  pause()
  try {
    if (f.size > 120 * 1024 * 1024) throw Error()
    const c = (ctx = new AudioContext())
    const buf = await c.decodeAudioData(await f.arrayBuffer())
    if (id !== session) return
    if (buf.duration > limit) throw Error()
    const data = new Float32Array(buf.length)
    for (let i = 0; i < buf.numberOfChannels; i++) {
      const channel = buf.getChannelData(i)
      for (let j = 0; j < data.length; j++) data[j] += channel[j] / buf.numberOfChannels
    }
    create(pcm(data, buf.sampleRate), f.name)
  } catch {
    if (id === session) msg.value = tr('recorder.chooseASupportedAudioFileUp')
  } finally {
    if (id === session) end()
  }
}
async function save() {
  const t = current.value
  if (!t) return
  t.expires = keep.value ? Date.now() + keep.value * 86400000 : 0
  t.bpm = clamp(t.bpm, 30, 200)
  t.start = clamp(t.start, 0, duration.value)
  try {
    const snapshot = details()
    const reviewId = retainedReview(
      tapes.value.find((item) => item.id === t.id),
      t,
    )
    const saved: Tape = { ...t, reviewId }
    await put(saved)
    if (t !== current.value) return
    rememberLink(saved)
    t.reviewId = reviewId
    savedDetails.value = snapshot
    draft.value = false
    await refresh()
    msg.value = tr('recorder.savedToLocalRecordings')
  } catch {
    msg.value = tr('recorder.couldnTSaveCheckAvailableSpace')
  }
}
async function erase() {
  if (!current.value) return
  if (!deleting.value) {
    deleting.value = true
    return
  }
  pause()
  try {
    await remove(current.value.id)
    current.value = undefined
    draft.value = false
    await refresh()
  } catch {
    msg.value = tr('recorder.couldnTRemoveTheRecording')
  }
}
function undo() {
  const tape = tapes.value.find((t) => t.id === current.value?.id)
  if (tape) open(tape)
  else msg.value = tr('recorder.theOriginalIsNoLongerIn')
}
function swap() {
  const second = tapes.value.find((t) => t.id === other.value)
  if (!second || !current.value) return
  const offset = head.value,
    prev = current.value.id
  open(second)
  other.value = prev
  pos(offset)
  void play()
}
async function download() {
  try {
    const p = audio.value.slice(Math.round(a.value * rate), Math.round(b.value * rate))
    if (!p.length) throw Error()
    if (isTauri())
      msg.value =
        tr('recorder.savedToDownloads') + (await invoke<string>('save_wav', { pcm: encodeAudio(p) }))
    else {
      const link = document.createElement('a')
      link.href = tapeUrl(p)
      link.download = 'ScoreAlong.wav'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    }
  } catch {
    msg.value = tr('recorder.couldnTExportCheckTheSelection')
  }
}
function cancel() {
  pause()
  if (busy.value) end()
}
function hide() {
  if (document.hidden) {
    pause()
    if (busy.value) end(busy.value === '录音中', tr('recorder.captureStoppedWhenTheWindowWas'))
  }
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape' && !document.querySelector('dialog[open]')) prepareLeave()
}
navigator.mediaDevices?.addEventListener?.('devicechange', inputs)
document.addEventListener('visibilitychange', hide)
window.addEventListener('keydown', key)
onBeforeUnmount(() => {
  cancel()
  navigator.mediaDevices?.removeEventListener?.('devicechange', inputs)
  document.removeEventListener('visibilitychange', hide)
  window.removeEventListener('keydown', key)
})
</script>
<template>
  <section class="panel lab recorder">
    <div class="band recorder-heading">
      <h2><VoiceMic :size="18" />{{ tr('recorder.recordAPerformance') }}</h2>
      <small v-if="context && !current" class="linked-sheet">
        {{
          tr('recorder.newRecordingLinkedToBpmYou', { v0: scoreTitle(context.sheet), v1: context.bpm })
        }}
      </small>
    </div>
    <div class="monitor">
      <div class="band">
        <div class="elapsed">
          <small>{{ tr('recorder.duration') }}</small>
          <strong>{{ tr('practiceTools.s', { v0: clock.toFixed(1) }) }}</strong>
        </div>
        <div class="level">
          <small
            ><AudioLines :size="15" />{{
              busy ? uiLabel(busy) + tr('recorder.inputLevel') : tr('inputDevice.inputLevel')
            }}
            <b>{{ db }} dBFS</b></small
          >
          <div class="track">
            <i :style="{ width: clamp(100 + db, 0, 100) + '%' }" :class="{ clipping: db > -3 }" />
          </div>
        </div>
        <button v-if="busy" class="record-action stop" @click="end(busy === '录音中')">
          <Square :size="16" />{{
            busy === '录音中' ? tr('recorder.stopListen') : tr('recorder.cancel')
          }}
        </button>
        <button v-else class="record-action" :disabled="unsaved" @click="begin()">
          <VoiceMic :size="16" />{{ tr('recorder.startRecording') }}
        </button>
      </div>
      <small>{{ tr('recorder.upTo10MinutesProcessedMono') }}</small>
    </div>
    <div class="tools inputs">
      <label
        >{{ tr('recorder.recordingDevice') }}
        <select v-model="device" :disabled="!!busy" :aria-label="tr('recorder.recordingDevice')">
          <option value="">{{ tr('captureStudio.systemDefaultInput') }}</option>
          <option v-for="d in devices" :key="d.deviceId" :value="d.deviceId">
            {{ d.label || tr('recorder.audioInput') }}
          </option>
        </select></label
      >
      <button :disabled="!!busy" @click="begin(true)">
        <Clock3 :size="16" />{{ tr('recorder.measureRoundTripLatency') }}
      </button>
      <label
        >{{ tr('recorder.offset') }}
        <input
          :aria-label="tr('recorder.latencyCompensation')"
          type="number"
          min="0"
          max="500"
          v-model.number="lag"
          @change="setLag"
        />
        ms</label
      >
    </div>
    <small>{{ tr('recorder.stayQuietDuringCalibrationYourSpeakers') }}</small>
    <Mixer
      v-if="tapes.length"
      ref="mixer"
      :tapes="tapes"
      :busy="busy"
      :draft="unsaved"
      @pause="pause"
      @record="begin(false, true)"
    />
    <p v-if="msg" class="message" role="status">{{ msg }}</p>
    <div v-if="current" :inert="!!busy" class="playback">
      <div class="band take-heading">
        <Headphones :size="18" aria-hidden="true" />
        <input :aria-label="tr('recorder.recordingName')" v-model="current.title" maxlength="96" /><b
          >{{ head.toFixed(2) }} / {{ duration.toFixed(2) }} s　{{
            pitch ? label(Math.round(pitch)) : '—'
          }}</b
        >
      </div>
      <svg
        viewBox="0 0 1000 180"
        class="wide waveform"
        :aria-label="tr('recorder.waveformAndPitch')"
        @click="pos(($event.offsetX / ($event.currentTarget as SVGElement).clientWidth) * duration)"
      >
        <rect width="1000" height="180" fill="#191924" />
        <path
          v-for="p in points"
          :key="p.x"
          :d="'M' + p.x + ' ' + (53 - p.peak * 50) + ' v' + Math.max(1, p.peak * 100)"
          stroke="#b29bfa"
          stroke-width="2"
        />
        <path v-if="referenceLine" :d="referenceLine" stroke="#53d8ff" stroke-width="2" />
        <template v-for="p in points" :key="'p' + p.x">
          <circle
            v-if="p.midi"
            :cx="p.x"
            :cy="clamp(158 - (p.midi - 48), 105, 177)"
            r="2"
            fill="#ffdb77"
          />
        </template>
        <rect
          :x="(1000 * a) / duration"
          :width="(Math.max(0, b - a) * 1000) / duration"
          height="180"
          fill="#ffffff12"
        />
        <path :d="'M' + (head / duration) * 1000 + ' 0v180'" stroke="orange" stroke-width="3" />
      </svg>
      <svg viewBox="0 0 800 38" class="wide" :aria-label="tr('recorder.spectrumAtPlayhead')">
        <rect
          v-for="(v, i) in spectrumAtHead"
          :key="i"
          :x="20 * i"
          :y="37 - clamp((v + 90) * 0.4, 0, 36)"
          :height="clamp((v + 90) * 0.4, 0, 36)"
          rx="2"
          width="17"
          fill="var(--accent)"
        />
      </svg>
      <small>{{ tr('recorder.spectrumAtPlayhead08Khz') }}</small>
      <input
        type="range"
        class="wide"
        min="0"
        step=".01"
        :max="duration"
        :value="head"
        :aria-label="tr('recorder.playbackPosition')"
        @input="pos(Number(($event.target as HTMLInputElement).value))"
      />
      <div class="tools">
        <button class="primary" @click="live ? pause() : play()">
          <Pause v-if="live" :size="16" /><Play v-else :size="16" />{{
            live ? tr('recorder.pausePlayback') : tr('recorder.playSelection')
          }}
        </button>
        <button @click="a = head">{{ tr('recorder.setA') }}</button
        ><button @click="b = head">{{ tr('recorder.setB') }}</button
        ><button
          @click="
            a = 0;
            b = duration;
            pos(0)
          "
        >
          {{ tr('recorder.fullTake') }}
        </button>
        <label
          ><input type="checkbox" v-model="loop" />{{
            tr('recorder.loop', { v0: a.toFixed(1), v1: b.toFixed(1) })
          }}</label
        >
        <select
          :aria-label="tr('recorder.playbackSpeed')"
          v-model="speed"
          @change="
            shift = 0;
            pause()
          "
        >
          <option v-for="s in [0.5, 0.75, 1, 1.25, 1.5]" :key="s" :value="s">
            {{ tr('recorder.symbol', { v0: s }) }}
          </option>
        </select>
        <label
          >{{ tr('compositionActions.keyChange')
          }}<select
            :aria-label="tr('recorder.playbackTranspose')"
            v-model="shift"
            @change="
              speed = 1;
              pause()
            "
          >
            <option v-for="i in 25" :key="i" :value="i - 13">
              {{ tr('recorder.semitones', { v0: i - 13 }) }}
            </option>
          </select></label
        >
      </div>
      <small>{{ tr('recorder.speedChangesPreservePitchTransposingAlso') }}</small>
      <div class="tools sync">
        <ListMusic :size="18" aria-hidden="true" />
        <select v-model="linkedSheet" :aria-label="tr('recorder.syncWithScore')">
          <option :value="undefined">{{ tr('recorder.linkScore') }}</option>
          <option v-for="s in sheets" :key="s.id" :value="s.id">{{ scoreTitle(s) }}</option>
        </select>
        <label v-if="sheet"
          >{{ tr('recorder.startingBar') }}
          <select :aria-label="tr('recorder.startingBar')" v-model="first">
            <option v-for="item in measures" :key="item.index" :value="item.index">
              {{ item.name }}
            </option>
          </select>
        </label>
        <label
          >{{ tr('recorder.tempo')
          }}<input
            :aria-label="tr('recorder.syncTempo')"
            type="number"
            min="30"
            max="200"
            v-model.number="current.bpm" /></label
        ><button @click="current.start = head">{{ tr('recorder.setBeat1Here') }}</button>
      </div>
      <small v-if="sheet">{{
        tr('recorder.theSelectedBarStartsAtSeconds', { v0: current.start.toFixed(2) })
      }}</small>
      <small v-else>{{
        sheets.length ? tr('recorder.linkAScoreAboveAndSet') : tr('recorder.saveTheScoreInMyScores')
      }}</small>
      <div class="strip3" v-if="sheet && linked">
        <b>{{ tr('recorder.bar', { v0: linked.bar }) }}</b
        ><button
          v-for="(s, i) in excerpt.slice(Math.max(0, index - 3), index + 5)"
          :key="s.start"
          :aria-pressed="beat >= 0 && s === linked"
          @click="pos(current.start + (s.start * 60) / current.bpm)"
        >
          {{ first + i + 1 + Math.max(0, index - 3) }} · {{ uiLabel(s.name) }}
        </button>
      </div>
      <TakeReport
        v-if="sheet"
        :key="current.id + '/' + sheet.id"
        :left="first"
        :t="current"
        :sheet="sheet"
        :tapes="tapes"
        :a4="a4"
        :tolerance="tolerance"
        @seek="
          (l, r) => {
            pause()
            shift = 0
            mix = false
            a = l
            b = r
            pos(l)
            loop = true
            play()
          }
        "
      />
      <details v-if="sheet">
        <summary>{{ tr('recorder.pitchCheckSpotsToReview', { v0: concerns.length }) }}</summary>
        <p>{{ tr('recorder.alignTheFirstBeatAndTempo') }}</p>
        <div class="tools">
          <button
            v-for="r in concerns"
            :key="r.index"
            @click="
              pause();
              a = r.from;
              b = r.to;
              pos(a);
              loop = true;
              play()
            "
          >
            {{ r.description }}
          </button>
        </div>
      </details>
      <div class="tools actions">
        <label><input type="checkbox" v-model="current.star" />{{ tr('recorder.bestTake') }}</label>
        <select v-model="keep" :aria-label="tr('recorder.keepFor')">
          <option :value="0">{{ tr('recorder.keepIndefinitely') }}</option>
          <option v-for="n in [...new Set([7, 30, 90, keep])].filter(Boolean)" :key="n" :value="n">
            {{ tr('recorder.keepForDays', { v0: n }) }}
          </option>
        </select>
        <span v-if="unsaved">{{ tr('recorder.unsaved') }}</span>
        <button v-if="unsaved && !draft" @click="undo">
          <Undo2 :size="16" />{{ tr('recorder.revertChanges') }}
        </button>
        <button class="primary" @click="save"><Save :size="16" />{{ tr('recorder.saveTake') }}</button>
        <button @click="download"><Download :size="16" />{{ tr('recorder.exportWav') }}</button>
        <div class="clip-actions">
          <button v-if="!unsaved" @click="trim(false)">{{ tr('recorder.copyAB') }}</button>
          <button v-if="!unsaved" @click="trim(true)">{{ tr('recorder.copyWithoutAB') }}</button>
          <button class="erase" @click="erase">
            <Trash2 :size="16" />{{
              deleting
                ? tr('recorder.confirmRemoval')
                : draft
                  ? tr('recorder.discardTake')
                  : tr('recorder.deleteRecording')
            }}
          </button>
        </div>
      </div>
      <textarea
        :aria-label="tr('recorder.reviewNotes')"
        v-model="current.note"
        maxlength="3000"
        :placeholder="tr('recorder.reviewNotesMarkMomentsToRevisit')"
      />
      <div class="tools" v-if="!draft && tapes.length > 1">
        <select v-model="other" :aria-label="tr('recorder.compareTakes')" @change="pause">
          <option value="">{{ tr('recorder.chooseAnotherRecording') }}</option>
          <option v-for="t in tapes.filter((t) => t.id !== current?.id)" :value="t.id" :key="t.id">
            {{ t.title }}
          </option></select
        ><button :disabled="!other || unsaved" @click="swap">{{ tr('recorder.switchAB') }}</button
        ><label
          ><input type="checkbox" v-model="mix" @change="pause" />{{
            tr('recorder.layerTracks')
          }}</label
        ><input
          type="range"
          :aria-label="tr('recorder.track2Volume')"
          min="0"
          max="1"
          step=".05"
          v-model="gain"
          @input="layer.volume = gain"
        />
      </div>
    </div>
    <div class="band collection">
      <h2><Library :size="18" />{{ tr('recorder.recordings') }}</h2>
      <small>{{ tr('recorder.savedLocallyFavorites', { v0: tapes.length, v1: best }) }}</small>
      <FilePicker
        :label="tr('recorder.importYourAudio')"
        accept="audio/*"
        :disabled="unsaved || !!busy"
        @change="load"
      />
    </div>
    <div v-if="tapes.length" class="tiles">
      <button
        class="tile"
        v-for="t in tapes"
        :key="t.id"
        :aria-current="t.id === current?.id"
        :disabled="unsaved || !!busy"
        @click="
          other = '';
          open(t)
        "
      >
        <Star v-if="t.star" :size="18" fill="currentColor" :aria-label="tr('recorder.favorite')" />
        <Disc3 v-else :size="18" aria-hidden="true" />
        <span>{{ t.title }}<small>{{ new Date(t.time).toLocaleString(locale) }}</small></span>
      </button>
    </div>
    <div v-else class="empty">
      <AudioLines :size="24" aria-hidden="true" />
      <span>{{ tr('recorder.noRecordingsYet') }}</span>
      <small>{{ tr('recorder.saveAPerformanceOrImportLocal') }}</small>
    </div>
  </section>
</template>

<style scoped>
.recorder {
  font-variant-numeric: tabular-nums;
}
.recorder .band h2 {
  margin: 0;
}
.recorder .recorder-heading {
  margin-top: 0;
}
.linked-sheet {
  overflow-wrap: anywhere;
}
.recorder small {
  font-size: 12px;
  line-height: 1.6;
}
.monitor {
  padding: 18px 22px;
  border-radius: var(--radius);
  background: radial-gradient(ellipse at 78% 0%, #483970, transparent 70%), #211f34;
  color: white;
}
.monitor small {
  color: #d4cfee;
}
.monitor .band {
  gap: clamp(18px, 3vw, 48px);
  margin: 0 0 12px;
}
.elapsed strong {
  display: block;
  font-size: 30px;
  letter-spacing: -0.03em;
}
.level {
  flex: 1;
  min-width: 160px;
}
.level small {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.level b {
  margin-left: auto;
  color: #92f3db;
}
.monitor .track {
  background: #f1eaff40;
  border-radius: 2px;
  height: 13px;
  -webkit-mask-image: repeating-linear-gradient(90deg, black 0 6px, transparent 6px 9px);
  mask-image: repeating-linear-gradient(90deg, black 0 6px, transparent 6px 9px);
}
.monitor .track i {
  background: #92f3db;
}
.monitor .track .clipping {
  background: #ffb375;
}
.recorder .monitor button.record-action {
  color: #291948;
  background: #dfd5ff;
  min-height: 38px;
  min-width: 134px;
  font-weight: 620;
  border-color: transparent;
}
.recorder .monitor button.stop {
  background: #ffb5ba;
  color: #561927;
}
.recorder .monitor button.record-action:hover:enabled {
  background: #fff;
}
.inputs label:first-child {
  flex: 1;
  min-width: 180px;
}
.inputs select {
  flex: 1;
  min-width: 0;
}
.recorder :is(.inputs, .sync) input {
  width: 76px;
}
.recorder .message {
  background: var(--sea);
  color: var(--green);
  border-radius: var(--control-radius);
  padding: 8px 12px;
  font-size: 13px;
}
.recorder > details {
  padding: 0;
  margin-bottom: 0;
}
.recorder .collection,
.recorder .playback,
.recorder .sync,
.recorder .actions {
  border-top: 1px solid var(--line);
  margin-top: 18px;
  padding-top: 18px;
}
.sync > select {
  max-width: 30%;
}
.take-heading input {
  flex: 1;
}
.recorder .waveform {
  display: block;
  cursor: crosshair;
  border-radius: var(--control-radius);
}
.clip-actions {
  display: flex;
  gap: inherit;
  margin-left: auto;
}
.recorder .actions .erase {
  color: var(--danger);
}
.collection small {
  margin-right: auto;
}
.recorder .empty {
  padding: 24px;
  display: grid;
  justify-items: center;
  gap: 6px;
  font-weight: 550;
  color: var(--muted);
  background: var(--surface);
  border-radius: var(--control-radius);
}
.recorder .empty small {
  font-weight: 400;
}
.recorder .tiles .tile {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  background: var(--surface);
  padding: 12px;
  height: auto;
}
.recorder .tiles .tile[aria-current='true'] {
  border-color: var(--accent);
}
.recorder .tile span {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.recorder .tile small {
  margin: 0;
}
.recorder :is(.tile, .empty, .take-heading, .sync) > svg {
  color: var(--green);
}
</style>
