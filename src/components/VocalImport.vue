<script setup lang="ts">
import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  FileAudio,
  Save,
  Scissors,
  Trash2,
  Play,
  Pause,
  Undo2,
  X,
  Check,
  CircleAlert,
} from '@lucide/vue'
import { label } from '../music'
import type { Sheet } from '../learning/scoreFiles'
import { analyzeVocal, vocalCapabilities } from '../learning/vocalNative'
import {
  isolateLead,
  trackMelody,
  validCorrection,
  vocalRate,
  vocalSeconds,
  vocalSteps,
  type VocalNote,
} from '../learning/vocalImport'

const props = defineProps<{ a4: number }>()
const emit = defineEmits<{ save: [sheet: Sheet]; close: [] }>()
type Mode = 'mix' | 'dry'
type Engine = 'native' | 'lite'
type Note = VocalNote & { reviewed?: boolean }
type Edit = { index: number; note: Note; count: number }
const type = ref<Mode>('mix')
const method = ref<'auto' | 'lite'>('auto')
const caps = shallowRef<Awaited<ReturnType<typeof vocalCapabilities>>>()
const checking = vocalCapabilities()
  .catch(() => ({
    mdx: false,
    full: false,
    game: false,
    tiny: false,
    reason: tr('vocalImport.couldnTCheckLocalModels'),
  }))
  .then((value) => (caps.value = value))
const unavailable = computed(() => {
  const c = caps.value
  if (!c) return ''
  if (c.preview) return tr('vocalNative.browserPreviewUsesBasicAnalysis')
  if (!c.game && !c.full) {
    const reason = c.reason || tr('vocalImport.melodyModelMissing')
    return reason + tr('vocalImport.usingBasicAnalysis')
  }
  if (type.value === 'mix' && !c.mdx) return tr('vocalImport.vocalSeparationModelMissingUsingBasic')
  return ''
})
const detail = ref(''),
  fallback = ref(''),
  reused = ref(false)
const title = ref(''),
  bpm = ref(80),
  name = ref('')
const loading = ref(''),
  progress = ref(0),
  problem = ref('')
const source = shallowRef<AudioBuffer>(),
  lead = shallowRef<AudioBuffer>()
const duration = computed(() => source.value?.duration ?? 0)
const notes = shallowRef<Note[]>([])
const index = ref(0),
  position = ref(0)
const current = computed(() => notes.value[index.value])
const draft = ref<Note>({ midi: 0, start: 0, end: 0 })
const dirty = computed(
  () =>
    !!current.value &&
    (draft.value.midi !== current.value.midi ||
      draft.value.start !== current.value.start ||
      draft.value.end !== current.value.end),
)
const undo = ref<Edit[]>([])
function needsReview(n: Note) {
  return !n.reviewed && n.confidence != null && n.confidence < 0.65
}
const pending = computed(() => notes.value.flatMap((n, i) => (needsReview(n) ? [i] : [])))
// Many uncertain notes invite a comparison. The ratio is not an estimate
// of separation quality, so never replace the user's work automatically.
const suggestComparison = computed(
  () =>
    type.value === 'mix' &&
    method.value === 'auto' &&
    !unavailable.value &&
    !fallback.value &&
    !loading.value &&
    notes.value.length >= 10 &&
    pending.value.length >= 0.8 * notes.value.length,
)
const nextPending = computed(() => pending.value.find((i) => i > index.value) ?? pending.value[0])

// The open dialog owns one File and one decode. Keep independent edit histories
// for its last eight analyses. Separation is independent of concert pitch, so
// at most two mono previews (22.05 and 16 kHz, < 88 MiB total) are retained.
let file: File | undefined
let activeKey = ''
const previews = new Map<Engine, AudioBuffer>()
const sessions = new Map<
  string,
  {
    notes: Note[]
    undo: Edit[]
    draft: Note
    index: number
    position: number
    detail: string
  }
>()
function suspend() {
  if (!activeKey) return
  sessions.set(activeKey, {
    notes: notes.value,
    undo: undo.value,
    draft: draft.value,
    index: index.value,
    position: position.value,
    detail: detail.value,
  })
  if (sessions.size >= 8) sessions.delete(sessions.keys().next().value!)
  activeKey = ''
}
function resume(key: string, engine: Engine) {
  const saved = sessions.get(key)
  if (!saved) return false
  sessions.delete(key)
  notes.value = saved.notes
  undo.value = saved.undo
  index.value = saved.index
  draft.value = saved.draft
  position.value = saved.position
  detail.value = saved.detail
  lead.value = type.value === 'mix' ? previews.get(engine) : undefined
  reused.value = true
  activeKey = key
  return true
}
let task: AbortController | undefined
let audio: AudioContext | undefined
let running: AudioBufferSourceNode | undefined
let frame = 0,
  ticket = 0
const playing = ref<'song' | 'voice' | 'phrase'>()

function stop() {
  ticket++
  cancelAnimationFrame(frame)
  if (running) {
    running.onended = null
    running.stop()
    running.disconnect()
    running = undefined
  }
  playing.value = undefined
}
function hidden() {
  if (document.hidden) stop()
}
document.addEventListener('visibilitychange', hidden)
onBeforeUnmount(() => {
  task?.abort()
  stop()
  sessions.clear()
  previews.clear()
  file = undefined
  source.value = lead.value = undefined
  void audio?.close().catch(() => {})
  document.removeEventListener('visibilitychange', hidden)
})

// Reject long compressed recordings before decoding their full PCM buffers.
function checkDuration(file: File, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const probe = new Audio()
    const url = URL.createObjectURL(file)
    const timeout = setTimeout(() => finish(tr('vocalImport.audioReadTimedOutTryWav')), 15000)
    const cancel = () => finish(tr('vocalImport.canceled'))
    function finish(error?: string) {
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      probe.onloadedmetadata = probe.onerror = null
      probe.removeAttribute('src')
      probe.load()
      URL.revokeObjectURL(url)
      if (error) reject(Error(error))
      else resolve()
    }
    signal.addEventListener('abort', cancel, { once: true })
    probe.preload = 'metadata'
    probe.onloadedmetadata = () =>
      finish(
        probe.duration > 0 && probe.duration <= vocalSeconds
          ? undefined
          : tr('vocalImport.chooseANonemptyAudioFileUp'),
      )
    probe.onerror = () => finish(tr('vocalImport.couldnTReadThisFileCheck'))
    probe.src = url
  })
}
async function lightweight(original: AudioBuffer, mode: Mode, a4: number, signal: AbortSignal) {
  let input = original
  if (original.sampleRate !== vocalRate) {
    const ctx = new OfflineAudioContext(
      original.numberOfChannels,
      Math.ceil(original.duration * vocalRate),
      vocalRate,
    )
    const node = ctx.createBufferSource()
    node.buffer = original
    node.connect(ctx.destination)
    node.start()
    input = await ctx.startRendering()
    signal.throwIfAborted()
  }
  const left = input.getChannelData(0)
  const right = input.numberOfChannels === 2 ? input.getChannelData(1) : undefined
  const separating = mode === 'mix'
  let mono = left
  let isolated: AudioBuffer | undefined
  if (separating) {
    loading.value = tr('vocalImport.separatingVocals')
    mono = await isolateLead(left, right, signal, (p) => (progress.value = p * 0.6))
    signal.throwIfAborted()
    isolated = new AudioBuffer({ length: mono.length, sampleRate: vocalRate, numberOfChannels: 1 })
    isolated.getChannelData(0).set(mono)
  } else if (right) {
    mono = left.map((v, i) => (v + right[i]) / 2)
  }
  loading.value = tr('vocalImport.extractingMelody')
  const found = await trackMelody(
    mono,
    a4,
    signal,
    (p) => (progress.value = separating ? 0.6 + p * 0.4 : p),
  )
  // A half sample can round up on the 44.1 → 22.05 kHz path.
  const last = found.at(-1)
  if (last) last.end = Math.min(last.end, original.duration)
  return {
    notes: found,
    lead: isolated,
    detail: separating
      ? tr('vocalImport.basicAnalysisSpectralSeparation')
      : tr('vocalImport.basicAnalysisSoloVoice'),
  }
}
watch([type, method, () => props.a4], () => void analyze())
async function analyze(selected = file) {
  if (!selected) return
  task?.abort()
  const job = (task = new AbortController())
  const signal = job.signal
  stop()
  if (selected !== file) {
    file = selected
    activeKey = ''
    sessions.clear()
    previews.clear()
    source.value = undefined
    name.value = selected.name
    title.value = (selected.name.replace(/\.[^.]+$/, '') || tr('vocalImport.vocalMelody')).slice(0, 100)
  } else suspend()
  problem.value = detail.value = fallback.value = ''
  reused.value = false
  loading.value = tr('vocalImport.readingAudio')
  progress.value = position.value = index.value = 0
  notes.value = []
  undo.value = []
  lead.value = undefined
  const mode = type.value,
    tuning = props.a4
  const key = (engine: Engine) => [mode, tuning, engine].join('/')
  try {
    const c = await checking
    signal.throwIfAborted()
    if (!source.value) {
      if (!selected.size || selected.size > 64 * 1024 * 1024)
        throw Error(tr('vocalImport.chooseANonemptyAudioFileUp2'))
      await checkDuration(selected, signal)
      signal.throwIfAborted()
      const bytes = await selected.arrayBuffer()
      signal.throwIfAborted()
      // Retain full-band stereo even if the user starts on the lightweight path.
      const ctx = new OfflineAudioContext(2, 1, c.game || c.full ? 44100 : vocalRate)
      const decoded = await ctx.decodeAudioData(bytes)
      signal.throwIfAborted()
      if (decoded.duration > vocalSeconds || decoded.numberOfChannels > 2)
        throw Error(tr('vocalImport.chooseMonoOrStereoAudioUp'))
      source.value = decoded
    }
    const original = source.value
    let engine: Engine = method.value === 'auto' && !unavailable.value ? 'native' : 'lite'
    if (resume(key(engine), engine)) return
    let result: Awaited<ReturnType<typeof analyzeVocal>> | undefined
    if (engine === 'native') {
      loading.value = tr('vocalImport.preparingEnhancedAnalysis')
      try {
        result = await analyzeVocal(original, mode, tuning, signal, (fraction, stage) => {
          if (signal.aborted) return
          progress.value = fraction
          loading.value = stage
        })
      } catch (e) {
        signal.throwIfAborted()
        engine = 'lite'
        const reason = e instanceof Error ? e.message : typeof e === 'string' ? e : ''
        fallback.value =
          (reason || tr('vocalImport.enhancedAnalysisFailed')).replace(/[。，.,]$/, '') +
          tr('vocalImport.switchedToBasicAnalysis')
        if (resume(key(engine), engine)) return
        progress.value = 0
      }
    }
    result ??= await lightweight(original, mode, tuning, signal)
    signal.throwIfAborted()
    if (result.notes.length > 5000) throw Error(tr('vocalImport.moreThan5000NotesShorten'))
    notes.value = result.notes
    detail.value = result.detail
    lead.value = result.lead
    if (result.lead) previews.set(engine, result.lead)
    activeKey = key(engine)
    if (notes.value.length) select(0)
  } catch (e) {
    if (!signal.aborted)
      problem.value =
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : tr('vocalImport.couldnTDecodeAudioTryA')
  } finally {
    if (task === job) {
      if (activeKey && !notes.value.length && !undo.value.length)
        problem.value = tr('vocalImport.noClearSustainedNotesFoundSwitch')
      loading.value = ''
      task = undefined
    }
  }
}
function choose(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void analyze(file)
}
function select(n: number, move = true) {
  stop()
  if (!notes.value.length) return
  index.value = Math.max(0, Math.min(notes.value.length - 1, n))
  draft.value = { ...current.value }
  if (move) position.value = current.value.start
}
function seek(e: Event) {
  stop()
  position.value = (e.target as HTMLInputElement).valueAsNumber
  const i = notes.value.findIndex((n) => n.end > position.value)
  if (!dirty.value) select(i < 0 ? notes.value.length - 1 : i, false)
}
function change(...replacement: Note[]) {
  if (undo.value.length >= 100) undo.value.shift()
  undo.value.push({ index: index.value, note: current.value, count: replacement.length })
  const next = notes.value.slice()
  next.splice(index.value, 1, ...replacement)
  notes.value = next
  problem.value = ''
  select(index.value)
}
function restore() {
  const last = undo.value.pop()
  if (!last) return
  const next = notes.value.slice()
  next.splice(last.index, last.count, last.note)
  notes.value = next
  problem.value = ''
  select(last.index)
}
function correct() {
  if (!dirty.value) return true
  if (!validCorrection(notes.value, index.value, draft.value, duration.value)) {
    problem.value = tr('vocalImport.keepStartAndEndTimesWithin')
    return false
  }
  change({ ...draft.value, reviewed: true })
  return true
}
function split() {
  const at = current.value
  const cursor = position.value
  const mid =
    cursor >= at.start + 0.02 && cursor <= at.end - 0.02
      ? cursor
      : Math.round((at.start + at.end) * 500) / 1000
  change({ ...at, end: mid, reviewed: true }, { ...at, start: mid, reviewed: true })
  select(index.value + 1)
}
function save() {
  if (!correct()) return
  stop()
  try {
    const steps = vocalSteps(notes.value, duration.value, bpm.value)
    emit('save', {
      id: crypto.randomUUID(),
      kind: 'sheet',
      name: title.value.trim(),
      time: Date.now(),
      bpm: bpm.value,
      category: '人声转谱',
      star: false,
      marks: [],
      steps,
    })
  } catch (e) {
    problem.value = (e as Error).message
  }
}

async function listen(target: 'song' | 'voice' | 'phrase') {
  const repeat = playing.value === target
  stop()
  if (repeat) return
  const buffer = target === 'song' ? source.value : (lead.value ?? source.value)
  if (!buffer) return
  const id = ticket
  let from = position.value >= duration.value - 0.01 ? 0 : position.value
  let end = duration.value
  if (target === 'phrase') {
    const list = notes.value
    let i = index.value,
      j = i
    while (
      i > 0 &&
      list[i].start - list[i - 1].end < 0.45 &&
      current.value.start - list[i - 1].start < 4
    )
      i--
    while (
      j + 1 < list.length &&
      list[j + 1].start - list[j].end < 0.45 &&
      list[j + 1].end - current.value.end < 4
    )
      j++
    from = Math.max(0, list[i].start - 0.15)
    end = Math.min(end, list[j].end + 0.15)
  }
  playing.value = target
  try {
    const ctx = (audio ??= new AudioContext())
    await ctx.resume()
    if (id !== ticket) return
    const node = ctx.createBufferSource()
    node.buffer = buffer
    node.connect(ctx.destination)
    node.onended = () => {
      if (id !== ticket) return
      stop()
      position.value = target === 'phrase' ? current.value.start : 0
    }
    const start = ctx.currentTime
    node.start(start, from, end - from)
    running = node
    function update() {
      if (id !== ticket) return
      position.value = Math.min(end, ctx.currentTime - start + from)
      frame = requestAnimationFrame(update)
    }
    update()
  } catch {
    if (ticket === id) {
      stop()
      problem.value = tr('vocalImport.couldnTPreviewCheckTheAudio')
    }
  }
}

const grid = computed(() => {
  const width = Math.min(10, duration.value)
  const start = Math.max(0, Math.min(duration.value - width, position.value - width * 0.35))
  const visible: (Note & { i: number })[] = []
  const list = notes.value
  for (let i = 0; i < list.length && list[i].start < start + width; i++) {
    if (list[i].end > start) visible.push({ ...list[i], i })
  }
  const pitches = visible.map((n) => n.midi)
  const lower = pitches.length ? Math.min(...pitches) : 48
  const upper = pitches.length ? Math.max(...pitches) : 72
  const count = Math.max(12, upper - lower + 4)
  const bottom = Math.floor((lower + upper - count) / 2)
  const y = (m: number) => 100 - ((m - bottom) * 88) / count
  const x = (s: number) => ((s - start) * 760) / width
  return { visible, y, x, start, width }
})
function time(sec: number) {
  return Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0')
}
</script>

<template>
  <div class="vocal-import">
    <header>
      <h2><AudioLines :size="18" />{{ tr('scoreLibrary.localAudioAnalysis') }}</h2>
      <small>{{ tr('vocalImport.chooseAudioYouHavePermissionTo') }}</small>
      <button class="icon" :aria-label="tr('vocalImport.closeSongAnalysis')" @click="emit('close')">
        <X :size="17" />
      </button>
    </header>
    <div class="sources" :class="{ initial: !source && !loading }">
      <label class="choose">
        <FileAudio :size="!source && !loading ? 24 : 16" /><b>{{
          name || tr('vocalImport.chooseLocalAudio')
        }}</b>
        <small v-if="!source && !loading">{{ tr('vocalImport.wavMp3M4aOrOtherLocally') }}</small>
        <input
          type="file"
          accept="audio/*,.wav,.m4a,.mp3,.flac"
          :aria-label="tr('vocalImport.localSongFile')"
          @change="choose"
        />
      </label>
      <select :aria-label="tr('vocalImport.audioType')" v-model="type" :disabled="!!loading">
        <option value="mix">{{ tr('vocalImport.songMixIsolateLeadVocals') }}</option>
        <option value="dry">{{ tr('vocalImport.soloVoiceDetectDirectly') }}</option>
      </select>
      <select :aria-label="tr('vocalImport.analysisMethod')" v-model="method" :disabled="!!loading">
        <option value="auto">
          {{
            tr('tonePicker.auto', {
              v0: !caps
                ? tr('vocalImport.checking')
                : unavailable || fallback
                  ? tr('vocalImport.basic')
                  : tr('vocalImport.enhanced'),
            })
          }}
        </option>
        <option value="lite">{{ tr('vocalImport.basicOnly') }}</option>
      </select>
    </div>
    <div class="method" aria-live="polite">
      <small v-if="method === 'auto' && (fallback || unavailable)" class="alert">
        {{ fallback || unavailable }}
      </small>
      <small v-if="detail"
        >{{ detail }}{{ reused ? tr('vocalImport.previousResultRestored') : '' }}</small
      >
      <small v-else-if="!loading && type === 'dry'">{{
        tr('vocalImport.soloVocalsGoStraightToMelody')
      }}</small>
      <small v-else-if="!loading && (method === 'lite' || unavailable)">{{
        tr('vocalImport.bestForMixesWithCenteredLead')
      }}</small>
      <small v-else-if="!loading && caps">{{ tr('vocalImport.isolateTheLeadVocalLocallyThen') }}</small>
      <template v-if="suggestComparison">
        <small>{{ tr('vocalImport.mostNotesNeedReviewCompareBoth') }}</small>
        <button @click="method = 'lite'">{{ tr('vocalImport.compareWithBasic') }}</button>
      </template>
      <button v-if="fallback && !loading" @click="analyze()">
        {{ tr('vocalImport.retryEnhanced') }}
      </button>
    </div>

    <div v-if="loading" class="loading" role="status">
      <span>{{ loading }} · {{ Math.round(progress * 100) }}%</span>
      <progress :value="progress" max="1"></progress>
      <button @click="emit('close')">{{ tr('vocalImport.cancelAnalysis') }}</button>
    </div>
    <template v-else-if="source">
      <div class="transport">
        <button :aria-pressed="playing === 'song'" @click="listen('song')">
          <Pause v-if="playing === 'song'" :size="14" /><Play v-else :size="14" />{{
            playing === 'song' ? tr('vocalImport.pauseOriginal') : tr('vocalImport.previewOriginal')
          }}
        </button>
        <button v-if="lead" :aria-pressed="playing === 'voice'" @click="listen('voice')">
          <Pause v-if="playing === 'voice'" :size="14" /><Play v-else :size="14" />{{
            playing === 'voice' ? tr('vocalImport.pauseVocals') : tr('vocalImport.previewVocals')
          }}
        </button>
        <button v-if="current" :aria-pressed="playing === 'phrase'" @click="listen('phrase')">
          {{ playing === 'phrase' ? tr('vocalImport.pausePhrase') : tr('vocalImport.previewPhrase') }}
        </button>
        <input
          :aria-label="tr('vocalImport.previewPosition')"
          type="range"
          min="0"
          :max="duration"
          step=".01"
          :value="position"
          @input="seek"
        />
        <span>{{ time(position) }} / {{ time(duration) }}</span>
      </div>
      <template v-if="notes.length || undo.length">
        <svg
          class="lane"
          viewBox="0 0 760 120"
          :aria-label="tr('vocalImport.detectedMelodyClickANoteTo')"
        >
          <line
            v-for="y in [20, 40, 60, 80, 100]"
            :key="y"
            x1="0"
            x2="760"
            :y1="y"
            :y2="y"
            stroke="currentColor"
            opacity=".1"
          />
          <g
            v-for="n in grid.visible"
            :key="n.i"
            class="target"
            :class="{ chosen: n.i === index, uncertain: needsReview(n), reviewed: n.reviewed }"
            @click="!dirty && select(n.i)"
          >
            <title>
              {{ label(n.midi)
              }}{{
                needsReview(n)
                  ? tr('vocalImport.checkNeeded')
                  : n.reviewed
                    ? tr('vocalImport.checked')
                    : ''
              }}
            </title>
            <rect
              :x="grid.x(n.start)"
              :y="grid.y(n.midi) - 6"
              :width="Math.max(3, grid.x(n.end) - grid.x(n.start) - 1)"
              height="12"
              rx="4"
            />
            <text
              v-if="grid.x(n.end) - grid.x(n.start) > 33"
              :x="Math.max(0, grid.x(n.start)) + 6"
              :y="grid.y(n.midi) + 3"
            >
              {{ label(n.midi) }}
            </text>
            <circle
              v-if="needsReview(n)"
              :cx="Math.max(4, grid.x(n.start) + 4)"
              :cy="grid.y(n.midi) - 10"
              r="2.5"
            />
          </g>
          <line
            :x1="grid.x(position)"
            :x2="grid.x(position)"
            y1="1"
            y2="103"
            stroke="#f28b5b"
            stroke-width="2"
            pointer-events="none"
          />
          <text x="8" y="115">{{ grid.start.toFixed(1) }} s</text>
          <text x="752" y="115" text-anchor="end">{{ (grid.start + grid.width).toFixed(1) }} s</text>
        </svg>
        <div
          v-if="current && (pending.length || current.confidence != null || current.reviewed)"
          class="note-review"
        >
          <span v-if="current.reviewed" class="checked"
            ><Check :size="15" />{{ tr('vocalImport.checked2') }}</span
          >
          <span v-else-if="current.confidence != null" :class="{ alert: needsReview(current) }">
            <CircleAlert v-if="needsReview(current)" :size="15" />{{
              tr('vocalImport.noteConfidence', { v0: Math.round(current.confidence * 100) })
            }}
          </span>
          <span v-if="pending.length" class="alert" role="status">{{
            tr('vocalImport.toCheckNotes', { v0: pending.length })
          }}</span>
          <button
            v-if="pending.length"
            class="right"
            :disabled="dirty || nextPending === index"
            @click="select(nextPending)"
          >
            {{ tr('vocalImport.nextUnchecked') }}
          </button>
          <button
            v-if="needsReview(current)"
            :disabled="dirty"
            @click="change({ ...current, reviewed: true })"
          >
            {{ tr('vocalImport.markChecked') }}
          </button>
        </div>
        <div class="toolbar">
          <button
            :aria-label="tr('vocalImport.previousDetectedNote')"
            @click="select(index - 1)"
            :disabled="dirty || !index || !current"
          >
            <ChevronLeft :size="16" />
          </button>
          <b>{{ tr('vocalImport.note', { v0: current ? index + 1 : 0, v1: notes.length }) }}</b>
          <button
            :aria-label="tr('vocalImport.nextDetectedNote')"
            @click="select(index + 1)"
            :disabled="dirty || index + 1 >= notes.length"
          >
            <ChevronRight :size="16" />
          </button>
          <button
            v-if="current"
            :disabled="dirty || current.end - current.start < 0.05"
            @click="split"
            :title="tr('vocalImport.splitAtThePlayheadOrAt')"
          >
            <Scissors :size="15" />{{ tr('vocalImport.splitNote') }}
          </button>
          <button v-if="current" :disabled="dirty" @click="change()">
            <Trash2 :size="15" />{{ tr('scoreEditor.deleteNote') }}
          </button>
          <button
            class="right"
            :disabled="!undo.length && !dirty"
            @click="dirty ? select(index) : restore()"
          >
            <Undo2 :size="14" />{{ tr('vocalImport.undoCorrection') }}
          </button>
        </div>
        <div v-if="current" class="editor">
          <label
            >{{ tr('practiceHistory.pitch')
            }}<select :aria-label="tr('vocalImport.correctPitch')" v-model.number="draft.midi">
              <option v-for="n in 128" :key="n" :value="n - 1">{{ label(n - 1) }}</option>
            </select></label
          >
          <label
            >{{ tr('vocalImport.startS')
            }}<input
              :aria-label="tr('vocalImport.startS')"
              v-model.number="draft.start"
              type="number"
              step=".01"
              min="0"
              :max="duration"
          /></label>
          <label
            >{{ tr('vocalImport.endS')
            }}<input
              :aria-label="tr('vocalImport.endS')"
              v-model.number="draft.end"
              type="number"
              step=".01"
              min="0"
              :max="duration"
          /></label>
          <button :disabled="!dirty" @click="correct">{{ tr('vocalImport.applyCorrection') }}</button>
        </div>
        <div class="save">
          <label
            >{{ tr('compositionFiles.title')
            }}<input v-model="title" :aria-label="tr('vocalImport.songTitle')" maxlength="100"
          /></label>
          <label
            >{{ tr('recorder.tempo')
            }}<input
              type="number"
              min="30"
              max="200"
              v-model.number="bpm"
              :aria-label="tr('vocalImport.analysisTempo')"
            />BPM</label
          >
          <button class="primary" :disabled="!title.trim() || !current" @click="save">
            <Save :size="16" />{{ tr('vocalImport.saveToMyScores') }}
          </button>
        </div>
        <small>{{ tr('vocalImport.barsUse44TempoDoesn') }}</small>
      </template>
    </template>
    <p v-if="problem" role="alert">{{ problem }}</p>
  </div>
</template>

<style scoped>
.vocal-import {
  --warning-ink: #9a450d;
  display: grid;
  gap: 10px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
  font-size: 13px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
[data-theme='night'] .vocal-import {
  --warning-ink: #ffb470;
}
header,
.sources,
.method,
.note-review,
.note-review span,
.transport,
.editor,
.toolbar,
.save,
.loading,
.vocal-import label {
  display: flex;
  align-items: center;
  gap: 8px;
}
header,
.sources {
  margin: 0;
  height: auto;
  justify-content: flex-start;
}
.sources.initial {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px 16px;
  margin: 8px 0;
}
.sources.initial .choose {
  grid-row: span 2;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  padding: 16px;
  background: color-mix(in srgb, var(--sea) 50%, var(--panel));
}
.sources.initial .choose small {
  font-weight: 400;
  white-space: normal;
  text-align: center;
}
.sources.initial select {
  min-width: 212px;
}
header svg {
  color: var(--green);
}
header h2 {
  font-size: 17px;
  white-space: nowrap;
}
header small {
  margin-left: 8px;
}
p,
small {
  color: var(--muted);
  line-height: 1.55;
}
small {
  font-size: 12px;
}
.vocal-import label {
  margin: 0;
  border: none;
  padding: 0;
  min-height: 0;
}
.vocal-import input:not([type='file'], [type='range']),
.vocal-import select,
.vocal-import button,
.vocal-import .choose {
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  min-height: var(--control-height);
  padding: 6px 10px;
  font: inherit;
  color: var(--ink);
  background: var(--surface);
  white-space: nowrap;
}
.vocal-import select,
.vocal-import input:not([type='file'], [type='range']) {
  background: var(--field);
}
.vocal-import button {
  font-weight: 550;
  gap: 6px;
}
.vocal-import button:hover:enabled,
.vocal-import button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
.vocal-import button.primary {
  background: var(--green);
  color: var(--on-primary);
  padding-inline: 16px;
  font-weight: 650;
}
.vocal-import button.primary:hover:enabled {
  background: var(--green);
  color: var(--on-primary);
  filter: brightness(1.08);
}
.vocal-import .icon,
.right {
  margin-left: auto;
}
.vocal-import .icon {
  padding: 7px;
  border: 0;
  color: var(--muted);
  background: transparent;
}
.vocal-import .choose {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--line);
  flex: 1;
  min-width: 0;
  padding: 6px 10px;
  background: var(--field);
  color: var(--green);
  font-weight: 600;
  cursor: pointer;
}
.choose b {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}
.vocal-import .choose input {
  position: absolute;
  opacity: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}
.vocal-import .sources .choose:hover {
  border-color: var(--accent);
  background: var(--sea);
}
.choose:focus-within {
  outline: var(--focus);
  outline-offset: 2px;
}
.loading progress,
.vocal-import input[type='range'] {
  flex: 1;
  min-width: 80px;
  padding: 0;
  accent-color: var(--green);
}
.loading {
  padding: 14px;
  border-radius: 12px;
  background: var(--surface);
}
.lane {
  width: 100%;
  overflow: hidden;
  border-radius: 11px;
  background: var(--surface);
  fill: var(--muted);
  font-size: 11px;
}
.target {
  cursor: pointer;
  fill: var(--accent);
}
.target text {
  fill: var(--panel);
  font-size: 10px;
  font-weight: 650;
  pointer-events: none;
}
.target.chosen,
.target:hover {
  fill: var(--green);
}
.target.chosen rect {
  stroke: #f28b5b;
}
.method,
.note-review {
  flex-wrap: wrap;
  overflow-wrap: anywhere;
}
.method:empty {
  display: none;
}
.note-review {
  min-height: 26px;
  gap: 14px;
}
.note-review span {
  gap: 5px;
  font-size: 12px;
}
.vocal-import .note-review button,
.vocal-import .method button {
  padding: 4px 9px;
  font-size: 12px;
}
.target.uncertain {
  fill: var(--warning-ink);
}
.target.chosen.uncertain rect {
  stroke: var(--ink);
  stroke-width: 1.5;
}
.alert {
  color: var(--warning-ink);
}
.checked {
  color: var(--success);
}
.editor,
.toolbar,
.transport,
.save {
  flex-wrap: wrap;
}
.toolbar b {
  min-width: 105px;
  text-align: center;
}
.editor,
.save {
  justify-content: space-between;
  gap: 10px;
}
.editor input {
  width: 96px;
}
.save {
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.save label:first-child,
.save label:first-child input {
  flex: 1;
  min-width: 100px;
}
.save input[type='number'] {
  width: 74px;
}
.vocal-import [role='alert'] {
  color: var(--warning-ink);
  font-weight: 600;
}
@media (max-height: 760px) {
  .vocal-import {
    gap: 7px;
  }
  .save {
    padding-top: 7px;
  }
}
</style>
