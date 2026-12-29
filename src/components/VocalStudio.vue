<script setup lang="ts">
import { scoreTitle } from '../learning/repertoire'
import { tr, locale, uiLabel } from '../i18n'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import {
  ChartNoAxesColumn,
  ListMusic,
  Volume2,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Headphones,
  Square,
  X,
  Save,
  Trash2,
  FileText,
  ChevronsRight,
} from '@lucide/vue'
import FilePicker from './FilePicker.vue'
import { Metronome, PracticeNotes, ScoreBooks, VoiceMic } from './musicIcons'
import { vocalCapabilities } from '../learning/vocalNative'
import { selectedInput } from '../audio'
import { label } from '../music'
import { atBeat } from '../learning/score'
import { catalog, edition } from '../learning/repertoire'
import { partLabel, readScore, type Sheet, type Part } from '../learning/scoreFiles'
import { put, list } from '../learning/shelf'
import { encodeAudio, type Tape, rate } from '../learning/tape'
import { delayKey, latency } from '../learning/studio'
import { parseLyrics, vocalPhrases, gradePhrase, type VocalFrame } from '../learning/vocal'
import { registers, vocalShift, pitchDistance } from '../learning/vocalShift'
import {
  type Guide,
  type SongSetup,
  type LineGrade,
  setupFor,
  validSongSetup,
  guideNames,
  lastVocalSong,
  shiftedSteps,
  registerFits,
  vocalRange,
  totalGrade,
  fmtTime,
} from '../learning/vocalSession'
import { VocalTransport, type VoicePhase, type VocalAction } from '../learning/vocalTransport'
import VocalLane from './VocalLane.vue'
import LeaveDialog from './LeaveDialog.vue'
const VocalImport = defineAsyncComponent(() => import('./VocalImport.vue'))
const props = defineProps<{ a4: number; tolerance: number; requested?: Sheet }>()
defineEmits<{ score: [song: Sheet] }>()
const starter = catalog.find((c) => c.id === 'mozart')!
const stock = [starter, ...catalog.filter((c) => c !== starter)].map(edition)
const songs = shallowRef<Sheet[]>(stock)
const song = shallowRef<Sheet>(stock[0])
const settings = ref<SongSetup>(setupFor(song.value))
const configs = new Map<string, SongSetup>()
const guide = ref<Guide>('lane')
const ready = ref(false),
  saving = ref(false),
  notice = ref(''),
  warning = ref('')
const parts = shallowRef<Part[]>([])
const devices = ref<MediaDeviceInfo[]>([])
const tinyAvailable = ref(false)
const autoPitch = ref(localStorage.getItem('studio.vocal.live') !== 'lite')
const activeDetector = ref<'tiny' | 'pitchy'>('pitchy')
watch(autoPitch, (enabled) => {
  try {
    localStorage.setItem('studio.vocal.live', enabled ? 'auto' : 'lite')
  } catch {
    warning.value = tr('vocalStudio.couldnTSavePitchDetectionSettings')
  }
})
const register = computed(() => settings.value.register)
const shift = computed(() => vocalShift(register.value, settings.value.transpose))
const bpm = computed(() => settings.value.bpm)
const period = computed(() => 60 / bpm.value)
const steps = computed(() => shiftedSteps(song.value.steps, shift.value))
const duration = computed(() => {
  const s = steps.value.at(-1)!
  return (s.start + s.length) * period.value
})
function timed(raw: string, offset: number, tempo = bpm.value) {
  const scale = song.value.bpm / tempo
  const lyrics = raw.trim()
    ? parseLyrics(raw).map((l) => ({
        ...l,
        start: l.start * scale,
        words: l.words?.map((w) => ({ ...w, start: w.start * scale })),
      }))
    : []
  return vocalPhrases(song.value.steps, tempo, lyrics, offset * scale)
}
const phrases = computed(() => {
  try {
    return timed(settings.value.lrc, settings.value.offset)
  } catch {
    return timed('', 0)
  }
})
// Match the stored voice preference range without consulting previous performances.
const rangeNotes = Array.from({ length: 63 }, (_, i) => 36 + i)
function voiceBound(key: string, fallback: number) {
  const n = Number(localStorage.getItem('voice.' + key))
  return rangeNotes.includes(n) ? n : fallback
}
const high = ref(voiceBound('high', 72))
const low = ref(Math.min(high.value, voiceBound('low', 48)))
const fit = computed(() => vocalRange(song.value.steps, low.value, high.value))
const lag = ref(latency(selectedInput.value))
watch(selectedInput, (id) => (lag.value = latency(id)))
function setDelay(e: Event) {
  const field = e.target as HTMLInputElement
  const value = field.valueAsNumber
  if (Number.isFinite(value)) {
    try {
      const next = Math.max(0, Math.min(500, Math.round(value)))
      localStorage.setItem(delayKey(selectedInput.value), String(next))
      lag.value = next
    } catch {
      panelError.value = tr('vocalStudio.couldnTSaveDeviceLatencyThe')
    }
  }
  field.value = String(lag.value)
}
watch([low, high], () => {
  try {
    localStorage.setItem('voice.low', String(low.value))
    localStorage.setItem('voice.high', String(high.value))
  } catch {
    panelError.value = tr('vocalStudio.couldnTSaveYourComfortableRange')
  }
})
const selected = ref(0),
  all = ref(false),
  clock = ref(0)
const index = computed(() => atBeat(steps.value, clock.value / period.value))
const active = computed(() => steps.value[index.value])
const phrase = computed(() => phrases.value[selected.value])
const nextLine = computed(() => phrases.value[selected.value + 1])
const frameList = shallowRef<VocalFrame[]>([]),
  latest = shallowRef<VocalFrame>()
const phase = ref<VoicePhase>(),
  countdown = ref(0),
  db = ref(-100),
  record = ref(false)
// Feedback and the active audio take live only in this component. Saving a recording
// writes its audio to the tape library without attaching scores or pitch traces.
const grades = shallowRef(new Map<number, LineGrade>())
const currentGrade = computed(() => grades.value.get(selected.value))
const songGrade = ref<number | null>(null)
const take = shallowRef<{ data: Int16Array; start: number; saved: boolean }>()
const pendingDiscard = shallowRef<() => void>()
const hasDraft = computed(() => !!take.value && !take.value.saved)
const locked = computed(() => !!phase.value || saving.value || !ready.value)
const live = computed(() => phase.value === 'sing' || phase.value === 'prepare')
const progress = computed(() => Math.max(0, Math.min(100, (clock.value / duration.value) * 100)))
const diff = computed(() => {
  const target = active.value?.midi,
    actual = latest.value?.midi
  if (actual == null || target == null) return null
  return Math.round(pitchDistance(actual, target, register.value === 'free') * 100)
})
const lineBox = ref<HTMLElement>()
const modal = ref<HTMLDialogElement>()
const panel = ref<'lyrics' | 'import' | 'parts' | 'settings'>()
const scratch = ref(''),
  offset = ref(0),
  panelError = ref('')
const metrics = computed(
  () =>
    [
      ['pitch', tr('scoreJudge.pitch'), tr('vocalStudio.howCloselyYourPitchMatchesThe')],
      ['rhythm', tr('vocalStudio.rhythm'), tr('vocalStudio.howCloselyYouStartEachNote')],
      ['coverage', tr('vocalStudio.coverage'), tr('vocalStudio.howMuchOfTheExpectedSinging')],
      ['duration', tr('practiceHistory.duration'), tr('vocalStudio.howWellYouSustainEachNote')],
      ['stability', tr('vocalStudio.stability'), tr('vocalStudio.howSteadyYourPitchIsWithin')],
    ] as const,
)
let engine: VocalTransport | undefined,
  ticket = 0,
  dead = false
function open(which: NonNullable<typeof panel.value>) {
  if (locked.value) return
  if (which === 'settings') void inputs()
  if (which === 'lyrics') {
    scratch.value = settings.value.lrc
    offset.value = settings.value.offset
  }
  panelError.value = ''
  panel.value = which
  void nextTick(() => {
    if (panel.value && !modal.value?.open) modal.value?.showModal()
  })
}
function close() {
  panel.value = undefined
  modal.value?.close()
}
function resetResult() {
  frameList.value = []
  grades.value = new Map()
  songGrade.value = null
  take.value = undefined
  latest.value = undefined
}
function clearMessage() {
  notice.value = warning.value = ''
}
function stop() {
  ticket++
  engine?.stop()
  engine = undefined
  phase.value = undefined
  countdown.value = 0
  latest.value = undefined
  db.value = -100
}
function cancel() {
  const unfinished = live.value || phase.value === 'opening'
  stop()
  if (unfinished) notice.value = tr('vocalStudio.roundCanceledNoScore')
}
function protect(action: () => void) {
  if (hasDraft.value) pendingDiscard.value = action
  else action()
}
function discard() {
  take.value = undefined
  const action = pendingDiscard.value
  pendingDiscard.value = undefined
  action?.()
}
function songConfig(s: Sheet) {
  const config = { ...(configs.get(s.id) ?? setupFor(s)) }
  if (!registerFits(s.steps, vocalShift(config.register, config.transpose)))
    Object.assign(config, { register: 'original', transpose: 0 })
  return config
}
function selectSong(s: Sheet) {
  stop()
  clearMessage()
  resetResult()
  song.value = s
  settings.value = songConfig(s)
  all.value = false
  selected.value = clock.value = 0
  if (!phrases.value.length) {
    settings.value.lrc = ''
    settings.value.offset = 0
  }
  clock.value = phrases.value[0]?.start ?? 0
  try {
    localStorage.setItem(lastVocalSong, s.id)
  } catch {
    /* temporary session */
  }
}
function changeSong(e: Event) {
  const el = e.target as HTMLSelectElement
  const s = songs.value.find((s) => s.id === el.value)
  el.value = song.value.id
  if (s) protect(() => selectSong(s))
}
async function storeSong(s: Sheet) {
  if (saving.value) return
  if (!s.steps.some((s) => s.midi !== null)) {
    panelError.value = warning.value = tr('vocalStudio.thisPartContainsOnlyRestsChoose')
    return
  }
  saving.value = true
  try {
    await put(s)
    if (dead) return
    songs.value = [s, ...songs.value.filter((x) => x.id !== s.id)]
    close()
    selectSong(s)
    notice.value = tr('vocalStudio.savedToMyScores')
  } catch {
    panelError.value = warning.value = tr('vocalStudio.couldnTSaveCheckAvailableSpace')
  } finally {
    saving.value = false
  }
}
function usePart(p: Part) {
  const name = p.name
  void storeSong({
    id: crypto.randomUUID(),
    name,
    kind: 'sheet',
    time: Date.now(),
    category: '歌唱',
    marks: [],
    star: false,
    bpm: p.bpm,
    steps: p.steps,
  })
}
async function readFile(e: Event, kind: 'score' | 'lyrics') {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0]
  el.value = ''
  if (!file) return
  clearMessage()
  panelError.value = ''
  const id = ++ticket
  try {
    if (kind === 'lyrics') {
      if (file.size > 200000) throw Error(tr('vocalStudio.lyricsFilesCanBeUpTo'))
      const text = await file.text()
      if (ticket === id) {
        parseLyrics(text)
        scratch.value = text
      }
      return
    }
    const results = await readScore(file)
    if (ticket !== id) return
    protect(() => {
      if (results.length === 1) usePart(results[0])
      else {
        parts.value = results
        open('parts')
      }
    })
  } catch (e) {
    if (ticket === id) {
      const error = (e as Error).message
      if (panel.value) panelError.value = error
      else warning.value = error
    }
  }
}
function saveConfig() {
  const config = { ...settings.value, time: Date.now() }
  configs.set(config.sheet, config)
  void put(config).catch(() => {
    warning.value = tr('vocalStudio.couldnTSaveSongSettingsCheck')
  })
}
function applyLyrics() {
  try {
    if (!Number.isFinite(offset.value) || Math.abs(offset.value) > 60)
      throw Error(tr('vocalStudio.offsetMustBeWithin60Seconds'))
    if (scratch.value.length > 200000) throw Error(tr('vocalStudio.lyricsFileTooLarge'))
    const test = timed(scratch.value, offset.value)
    if (!test.length || test.length > 5000) throw Error(tr('vocalStudio.checkTheTimingOfTheLyrics'))
    Object.assign(settings.value, { lrc: scratch.value, offset: offset.value })
    resetResult()
    selectLine(0)
    saveConfig()
    close()
    notice.value = scratch.value.trim()
      ? tr('vocalStudio.lyricsSynced')
      : tr('vocalStudio.originalLyricsAndAutomaticPhrasingRestored')
  } catch (e) {
    panelError.value = (e as Error).message
  }
}
function retune() {
  clearMessage()
  if (!registerFits(song.value.steps, shift.value)) {
    const previous = songConfig(song.value)
    Object.assign(settings.value, { register: previous.register, transpose: previous.transpose })
    warning.value = tr('vocalStudio.transpositionOutsideRangePreviousSettingsKept')
    return
  }
  resetResult()
  selectLine(Math.min(selected.value, phrases.value.length - 1))
  saveConfig()
}
function recommend() {
  const n = fit.value?.best ?? 0
  settings.value.register = n === 12 ? 'higher' : n === -12 ? 'lower' : 'original'
  settings.value.transpose = n % 12
  retune()
}
function setTempo(e: Event) {
  const el = e.target as HTMLInputElement
  const v = el.valueAsNumber
  settings.value.bpm = Number.isFinite(v) ? Math.min(200, Math.max(30, Math.round(v))) : song.value.bpm
  el.value = String(bpm.value)
  retune()
}
function selectLine(i: number) {
  if (phase.value || !phrases.value[i]) return
  all.value = false
  selected.value = i
  clock.value = phrases.value[i].start
  latest.value = undefined
}
function seek(t: number) {
  if (phase.value) return
  clock.value = Math.max(0, Math.min(duration.value, t))
  selected.value = phraseIndex(t)
  latest.value = undefined
}
function phraseIndex(t: number) {
  let l = 0,
    r = phrases.value.length
  while (l + 1 < r) {
    const mid = (l + r) >> 1
    if (phrases.value[mid].start <= t) l = mid
    else r = mid
  }
  return l
}
watch(selected, () => {
  void nextTick(() => {
    const root = lineBox.value,
      node = root?.querySelector<HTMLElement>('[aria-current=true]')
    if (
      root &&
      node &&
      (node.offsetTop < root.scrollTop ||
        node.offsetTop + node.offsetHeight > root.scrollTop + root.clientHeight)
    )
      root.scrollTop = node.offsetTop - root.clientHeight / 3
  })
})
const leaveWarning = computed(() =>
  hasDraft.value
    ? tr('vocalStudio.yourVocalRecordingHasnTBeen')
    : phase.value && record.value
      ? tr('vocalStudio.practiceInProgressLeavingStopsCapture')
      : saving.value
        ? tr('vocalStudio.stillSavingTheScoreOrRecording')
        : '',
)
function prepareLeave() {
  if (!record.value || phase.value === 'replay' || phase.value === 'listen') cancel()
}
defineExpose({ leaveWarning, prepareLeave, audioBusy: computed(() => !!phase.value) })
function play(action: VocalAction) {
  if (locked.value || !phrase.value) return
  if (action === 'preview') return run(action)
  protect(() => run(action))
}
function run(
  action: VocalAction,
  clip?: { data: Int16Array; start: number },
  bounds?: { start: number; end: number },
) {
  if (!registerFits(song.value.steps, shift.value)) {
    warning.value = tr('vocalStudio.targetOutsideTheVisibleRangeReduce')
    return
  }
  const whole = action !== 'echo' && all.value
  const slice = bounds ?? (whole ? { start: 0, end: duration.value } : phrase.value)
  const { start, end } = slice
  const left = atBeat(steps.value, start / period.value + 1e-9),
    right = atBeat(steps.value, end / period.value - 1e-9)
  if (!steps.value.slice(left, right + 1).some((s) => s.midi !== null)) {
    warning.value = tr('vocalStudio.noSingableNotesInThisSection')
    return
  }
  clearMessage()
  stop()
  const id = ticket
  const input = action === 'sing' || action === 'echo'
  const recording = record.value && input
  const first = selected.value
  const frames: VocalFrame[] = []
  if (input) {
    resetResult()
    frameList.value = frames
  }
  let frameAt = 0
  clock.value = start
  phase.value = 'opening'
  const options = {
    action,
    steps: steps.value,
    start,
    end,
    left,
    right,
    bpm: bpm.value,
    a4: props.a4,
    device: selectedInput.value,
    neural: autoPitch.value && tinyAvailable.value,
    record: recording,
    take: clip,
  }
  engine = new VocalTransport(options, {
    detector(name) {
      if (ticket === id) activeDetector.value = name
    },
    move(status, t, n) {
      if (ticket !== id) return
      phase.value = status
      countdown.value = n
      clock.value = Math.min(t, end - 0.000001)
      selected.value = whole || bounds ? phraseIndex(clock.value) : first
      if (action === 'replay') {
        while (frameAt < frameList.value.length && frameList.value[frameAt].time <= t)
          latest.value = frameList.value[frameAt++]
      }
    },
    frame(frame, level) {
      if (ticket !== id) return
      frames.push(frame)
      latest.value = frame
      db.value = level
    },
    finish(audio) {
      if (ticket !== id) return
      stop()
      clock.value = Math.max(start, end - 0.000001)
      if (!input) return
      const chosen = whole ? phrases.value : [phrases.value[first]]
      const lines: LineGrade[] = chosen
        .map((p, i) => ({
          index: whole ? i : first,
          start: p.start,
          end: p.end,
          ...gradePhrase(
            song.value.steps,
            options.bpm,
            p,
            frames,
            shift.value,
            register.value === 'free',
          ),
        }))
        .filter((line) => {
          const p = phrases.value[line.index]
          return steps.value.slice(p.left, p.right + 1).some((s) => s.midi !== null)
        })
      const grade = totalGrade(lines)
      grades.value = new Map(lines.map((line) => [line.index, line]))
      songGrade.value = whole ? grade : null
      if (audio) take.value = { data: audio, start, saved: false }
      const focus =
        whole && lines.length
          ? lines.reduce((a, b) => ((a.score ?? -1) <= (b.score ?? -1) ? a : b)).index
          : first
      selectLine(focus)
      all.value = whole
      if (grade === null) warning.value = tr('vocalStudio.notEnoughSingingDetectedCheckThe')
    },
    failure(reason) {
      if (id === ticket) {
        stop()
        warning.value = reason
      }
    },
  })
  void engine.start()
}
async function saveRecording() {
  const item = take.value
  if (!item || item.saved || locked.value) return
  saving.value = true
  try {
    const tape: Tape = {
      kind: 'tape',
      id: 'voice-' + crypto.randomUUID(),
      title: song.value.name + tr('vocalStudio.vocals') + new Date().toLocaleString(locale.value),
      time: Date.now(),
      audio: encodeAudio(item.data),
      star: false,
      note: tr('navigation.vocal'),
      bpm: bpm.value,
      start: 0,
      expires: 0,
    }
    await put(tape)
    take.value = { ...item, saved: true }
    notice.value = tr('vocalStudio.vocalTakeSavedListenInPlayback')
  } catch {
    warning.value = tr('vocalStudio.couldnTSaveYouCanStill')
  } finally {
    saving.value = false
  }
}
function replay(onlyLine = false) {
  const clip = take.value
  if (locked.value || !clip) return
  const start = onlyLine ? Math.max(clip.start, phrase.value.start) : clip.start
  const end = Math.min(
    clip.start + clip.data.length / rate,
    onlyLine ? phrase.value.end : duration.value,
  )
  if (end <= start) {
    warning.value = tr('vocalStudio.thisPhraseWasnTRecordedThis')
    return
  }
  run('replay', clip, { start, end })
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return
  if (e.key === 'Escape' && phase.value) cancel()
}
function hidden() {
  if (document.hidden && phase.value) {
    cancel()
    notice.value = tr('vocalStudio.windowHiddenPlaybackAndMicrophoneCapture')
  }
}
async function inputs() {
  try {
    devices.value = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput' && d.deviceId,
    )
  } catch {
    /* Use system default. */
  }
}
onMounted(async () => {
  void vocalCapabilities().then((c) => {
    if (!dead) tinyAvailable.value = c.tiny
  })
  window.addEventListener('keydown', key)
  document.addEventListener('visibilitychange', hidden)
  navigator.mediaDevices?.addEventListener?.('devicechange', inputs)
  try {
    const [local, profiles] = await Promise.all([list<Sheet>('sheet'), list<SongSetup>('vocalSetup')])
    if (dead) return
    const playable = local.filter((s) => s.steps.some((n) => n.midi !== null))
    songs.value = [...playable, ...stock.filter((s) => !playable.some((x) => x.id === s.id))]
    for (const p of profiles) if (validSongSetup(p)) configs.set(p.sheet, p)
  } catch {
    warning.value = tr('vocalStudio.couldnTOpenMyScoresBuilt')
  }
  if (dead) return
  const message = warning.value
  const requested = props.requested
  if (requested?.steps.some((n) => n.midi !== null)) {
    // Use the exact part chosen on the score page, even when it has not been saved.
    songs.value = [requested, ...songs.value.filter((s) => s.id !== requested.id)]
    selectSong(requested)
    warning.value = message
  } else {
    const preferred = localStorage.getItem(lastVocalSong) ?? stock[0].id
    selectSong(songs.value.find((s) => s.id === preferred) ?? songs.value[0])
    warning.value = requested ? tr('vocalStudio.noSingableNotesInThisPart') : message
  }
  ready.value = true
})
onBeforeUnmount(() => {
  dead = true
  stop()
  window.removeEventListener('keydown', key)
  document.removeEventListener('visibilitychange', hidden)
  navigator.mediaDevices?.removeEventListener?.('devicechange', inputs)
})
</script>

<template>
  <section class="vocals" :aria-label="tr('vocalStudio.singingWorkspace')">
    <div class="songbar">
      <div class="picker">
        <ScoreBooks :size="20" /><select
          :aria-label="tr('vocalStudio.song')"
          :value="song.id"
          :disabled="locked"
          @change="changeSong"
        >
          <option v-for="s in songs" :key="s.id" :value="s.id">{{ scoreTitle(s) }}</option>
        </select>
      </div>
      <label class="tool file" :class="{ disabled: locked }"
        ><FileUp :size="15" />{{ tr('compositionActions.importScore')
        }}<input
          :aria-label="tr('vocalStudio.importVocalScore')"
          type="file"
          accept=".musicxml,.mxl,.xml,.mid,.midi"
          :disabled="locked"
          @change="(e) => readFile(e, 'score')"
      /></label>
      <button class="tool" :disabled="locked" @click="protect(() => open('import'))">
        <AudioLines :size="16" />{{ tr('vocalStudio.analyzeAudio') }}
      </button>
      <button class="tool" :disabled="locked || hasDraft" @click="open('lyrics')">
        <FileText :size="15" />{{ tr('vocalStudio.syncLyrics') }}
      </button>
      <button class="tool" :disabled="locked" @click="$emit('score', song)">
        <PracticeNotes :size="16" />{{ tr('vocalStudio.openPractice') }}
      </button>
    </div>
    <div class="vstage">
      <div class="options">
        <select v-model="guide" :aria-label="tr('vocalStudio.singingTips')" :disabled="locked">
          <option v-for="(name, id) in guideNames" :key="id" :value="id">{{ uiLabel(name) }}</option>
        </select>
        <select
          v-model="settings.register"
          :aria-label="tr('scoreJudge.vocalOctave2')"
          :disabled="locked || hasDraft"
          @change="retune"
        >
          <option v-for="(name, id) in registers" :key="id" :value="id">{{ uiLabel(name) }}</option>
        </select>
        <select
          :aria-label="tr('vocalStudio.vocalTranspose')"
          v-model.number="settings.transpose"
          :disabled="locked || hasDraft"
          @change="retune"
        >
          <option v-for="n in 25" :key="n" :value="n - 13">
            {{
              n === 13
                ? tr('scoreJudge.noShift')
                : (n > 13 ? '+' : '') + (n - 13) + tr('scoreJudge.semitones')
            }}
          </option>
        </select>
        <label class="tempo"
          ><Metronome :size="16" /><input
            type="number"
            min="30"
            max="200"
            :aria-label="tr('vocalStudio.vocalTempo')"
            :value="bpm"
            @change="setTempo"
            :disabled="locked || hasDraft"
          />
          BPM</label
        >
        <button class="fit" :disabled="locked || hasDraft" @click="open('settings')">
          <VoiceMic :size="16" />{{
            fit ? tr('vocalStudio.rangeMatch') + fit.fit(shift) + '%' : tr('vocalStudio.rangeInput')
          }}
        </button>
      </div>
      <div class="lane-info">
        <div v-if="phase === 'prepare'" class="count">
          {{ tr('vocalStudio.ready', { v0: countdown }) }}
        </div>
        <div v-else-if="guide !== 'lyrics'" class="legend">
          <i></i>{{ tr('practiceTools.target') }}
          <b>{{ active?.midi != null ? active.name : tr('common.rest') }}</b>
          <i class="self"></i>{{ tr('scoreJudge.sungPitch') }}
          <b>{{ latest?.midi != null ? label(Math.round(latest.midi)) : '—' }}</b>
          <span
            v-if="diff !== null"
            :class="Math.abs(diff) <= tolerance ? 'accurate' : diff > 0 ? 'sharp' : 'flat'"
            >{{ diff > 0 ? '+' : '' }}{{ diff }} ¢</span
          >
        </div>
        <span v-else>{{ tr('vocalStudio.lyricPractice') }}</span>
        <span class="status" v-if="phase === 'opening'">{{ tr('vocalStudio.preparing') }}</span>
        <span class="status" v-else-if="phase === 'listen'">{{ tr('vocalStudio.playingGuide') }}</span>
        <span class="status" v-else-if="phase === 'replay'">{{ tr('vocalStudio.playVocalTake') }}</span>
        <span class="status" v-else-if="live"
          ><meter min="-80" max="0" :value="db" :aria-label="tr('vocalStudio.vocalInputLevel')"></meter
          >{{ db < -48 ? tr('vocalStudio.waitingForVocals') : tr('vocalStudio.singing2') }} ·
          {{ activeDetector === 'tiny' ? 'Tiny + Pitchy' : 'Pitchy' }}</span
        >
        <span v-else-if="guide === 'lane'" class="legend minor"
          ><i class="sharp"></i>{{ tr('scoreJudge.sharp') }} <i class="flat"></i
          >{{ tr('scoreJudge.flat') }}</span
        >
        <span>{{ fmtTime(clock) }} / {{ fmtTime(duration) }}</span>
      </div>
      <VocalLane
        v-if="guide !== 'lyrics' && steps.length"
        :tonic-octave="song.tonicOctave"
        :steps="steps"
        :bpm="bpm"
        :guide="guide"
        :time="clock"
        :frames="frameList"
        :free="register === 'free'"
        :tolerance="tolerance"
        :locked="locked"
        @seek="(i) => seek(steps[i].start * period)"
      />
      <div class="lyric-band" :class="{ big: guide === 'lyrics' }">
        <button
          :aria-label="tr('vocalStudio.prevPhrase')"
          :disabled="locked || selected === 0"
          @click="selectLine(selected - 1)"
        >
          <ChevronLeft />
        </button>
        <div v-if="phrase">
          <strong v-if="phrase.words?.length" :aria-label="tr('vocalStudio.currentLyrics')"
            ><span
              v-for="(w, i) in phrase.words"
              :key="i"
              :class="{
                sung: w.start <= clock,
                current:
                  w.start <= clock && (!phrase.words[i + 1] || phrase.words[i + 1].start > clock),
              }"
              >{{ w.text }}</span
            ></strong
          >
          <strong v-else :aria-label="tr('vocalStudio.currentLyrics')">{{ phrase.text }}</strong>
          <small
            >{{ nextLine ? tr('vocalStudio.next') + nextLine.text : tr('vocalStudio.lastPhrase') }}
          </small>
        </div>
        <strong v-else>{{ tr('vocalStudio.noSingableNotesInThisScore') }}</strong>
        <button
          :aria-label="tr('vocalStudio.nextPhrase')"
          :disabled="locked || !nextLine"
          @click="selectLine(selected + 1)"
        >
          <ChevronRight />
        </button>
      </div>
      <div class="progress"><span :style="{ width: progress + '%' }"></span></div>
      <div class="controls">
        <button class="sing" v-if="phase" @click="cancel">
          <Square :size="15" />{{ tr('common.stop') }}
        </button>
        <button class="sing" v-else :disabled="locked || !phrase" @click="play('sing')">
          <VoiceMic :size="17" />{{ tr('vocalStudio.startSinging') }}
        </button>
        <button
          :disabled="locked || !phrase"
          @click="play('echo')"
          :title="tr('vocalStudio.turnOnTheMicHearThis')"
        >
          <ChevronsRight :size="17" />{{ tr('vocalStudio.listenSing') }}
        </button>
        <button
          :disabled="locked || !phrase"
          @click="play('preview')"
          :title="tr('vocalStudio.onlyPreviewScoresYouHavePermission')"
        >
          <Volume2 :size="16" />{{ tr('scorePractice.hearGuide') }}
        </button>
        <div class="scope" role="group" :aria-label="tr('vocalStudio.singingRange')">
          <button :disabled="locked" :aria-pressed="!all" @click="all = false">
            {{ tr('vocalStudio.onePhrase') }}
          </button>
          <button :disabled="locked" :aria-pressed="all" @click="all = true">
            {{ tr('common.entirePiece') }}
          </button>
        </div>
        <label class="record"
          ><input type="checkbox" :disabled="locked" v-model="record" />{{
            tr('vocalStudio.recordVocals')
          }}</label
        >
      </div>
    </div>
    <div class="feedback" v-if="warning || notice" :role="warning ? 'alert' : 'status'">
      {{ warning || notice
      }}<button :aria-label="tr('vocalStudio.dismiss')" @click="clearMessage"><X :size="15" /></button>
    </div>
    <div v-if="take && hasDraft" class="draft">
      <span>{{ tr('vocalStudio.temporaryRecording', { v0: fmtTime(take.data.length / rate) }) }}</span>
      <button :disabled="locked" @click="replay()">
        <Headphones :size="15" />{{ tr('captureStudio.playRecording') }}
      </button>
      <button :disabled="locked" @click="saveRecording">
        <Save :size="15" />{{ tr('vocalStudio.saveVocals') }}
      </button>
      <button :disabled="locked" @click="protect(() => clearMessage())">
        <Trash2 :size="15" />{{ tr('recorder.discardTake') }}
      </button>
    </div>
    <div class="under">
      <section class="vcard">
        <div class="card-head">
          <h2>
            <ListMusic :size="18" />{{ tr('vocalStudio.phrase') }} <small>{{ phrases.length }}</small>
          </h2>
        </div>
        <div class="lines" ref="lineBox">
          <button
            v-for="(p, i) in phrases"
            :key="i"
            :aria-current="selected === i"
            :disabled="locked"
            @click="selectLine(i)"
          >
            <small>{{ String(i + 1).padStart(2, '0') }}</small><span>{{ p.text }}</span>
            <small>{{ fmtTime(p.start) }}</small>
            <b v-if="grades.has(i)">{{ grades.get(i)?.score ?? '—' }}</b>
          </button>
        </div>
      </section>
      <section class="vcard">
        <div class="card-head">
          <h2><ChartNoAxesColumn :size="18" />{{ tr('vocalStudio.thisTake') }}</h2>
          <b v-if="songGrade !== null">{{ tr('vocalStudio.fullSongPoints', { v0: songGrade }) }}</b>
        </div>
        <template v-if="currentGrade">
          <div class="phrase-summary">
            <b>{{
              tr('vocalStudio.phrase2', {
                v0: selected + 1,
                v1:
                  currentGrade.score == null
                    ? tr('vocalStudio.notScored')
                    : currentGrade.score + tr('practiceHistory.pts2'),
              })
            }}</b>
            <span
              v-if="currentGrade.score !== null"
              :title="tr('vocalStudio.pitchInCentsNegativeMeansFlat')"
              >{{
                tr('vocalStudio.averageDeviation', {
                  v0: currentGrade.bias > 0 ? '+' : '',
                  v1: currentGrade.bias,
                })
              }}</span
            >
          </div>
          <div class="metrics" v-if="currentGrade.score !== null">
            <div v-for="[k, name, explanation] in metrics" :key="k" :title="explanation">
              <b>{{ currentGrade[k] }}</b><small>{{ name }}</small>
            </div>
          </div>
          <small
            v-if="currentGrade.vibratoHz || currentGrade.slideCents || currentGrade.earlyMs"
            class="tech"
          >
            {{
              currentGrade.vibratoHz
                ? tr('vocalStudio.vibrato') + currentGrade.vibratoHz + ' Hz　'
                : ''
            }}{{
              currentGrade.slideCents ? tr('vocalStudio.slide') + currentGrade.slideCents + ' ¢　' : ''
            }}{{
              currentGrade.earlyMs ? tr('vocalStudio.earlyRelease') + currentGrade.earlyMs + ' ms' : ''
            }}
          </small>
          <p v-for="tip in currentGrade.tips" :key="tip">{{ tip }}</p>
          <div class="review-tools">
            <button :disabled="locked" @click="play('echo')">
              {{ tr('vocalStudio.retryPhrase') }}
            </button>
            <button v-if="take" :disabled="locked" @click="replay(true)">
              {{ tr('vocalStudio.playPhrase') }}
            </button>
          </div>
        </template>
        <template v-else>
          <p class="guidance">
            <Headphones :size="16" />{{ tr('vocalStudio.listenToAPhraseThenSing') }}
          </p>
          <p class="guidance">
            <AudioLines :size="16" />
            {{
              record
                ? tr('vocalStudio.listenBackAfterSingingOnlySaved')
                : tr('vocalStudio.pitchAndRhythmFeedbackAppliesTo')
            }}
          </p>
        </template>
      </section>
    </div>
    <dialog
      ref="modal"
      class="voice-dialog"
      :class="{ compact: panel !== 'import' }"
      @cancel.prevent="close"
      :aria-label="tr('vocalStudio.singingTools')"
    >
      <p role="alert" class="feedback" v-if="panelError">{{ panelError }}</p>
      <VocalImport v-if="panel === 'import'" :a4="a4" @close="close" @save="storeSong" />
      <div v-else-if="panel" class="vform">
        <div class="card-head">
          <h2>
            <VoiceMic v-if="panel === 'settings'" :size="18" />
            <FileText v-else-if="panel === 'lyrics'" :size="18" />
            <ListMusic v-else :size="18" />
            {{
              {
                settings: tr('vocalStudio.rangeInput'),
                parts: tr('vocalStudio.chooseVocalPart'),
                lyrics: tr('vocalStudio.syncLyrics'),
              }[panel]
            }}
          </h2>
          <button :aria-label="tr('vocalStudio.closeSingingTools')" @click="close">
            <X :size="17" />
          </button>
        </div>
        <template v-if="panel === 'settings'">
          <div class="input-settings">
            <div class="vocal-bounds">
              <span>{{ tr('vocalStudio.comfortableRange') }}</span>
              <select v-model="low" :aria-label="tr('vocalStudio.lowestComfortableNote')">
                <option v-for="n in rangeNotes.filter((n) => n <= high)" :key="n" :value="n">
                  {{ label(n) }}
                </option>
              </select>
              {{ tr('vocalStudio.to') }}
              <select v-model="high" :aria-label="tr('vocalStudio.highestComfortableNote')">
                <option v-for="n in rangeNotes.filter((n) => n >= low)" :key="n" :value="n">
                  {{ label(n) }}
                </option>
              </select>
            </div>
            <p v-if="fit">
              {{
                tr('vocalStudio.originalRangeCurrentSettingsCoverOf', {
                  v0: label(fit.min),
                  v1: label(fit.max),
                  v2: fit.fit(shift),
                })
              }}
            </p>
            <div v-if="fit" class="review-tools">
              <button
                @click="
                  recommend();
                  close()
                "
              >
                {{
                  tr('vocalStudio.useSuggestion', {
                    v0:
                      fit.best === 0
                        ? tr('vocalStudio.writtenOctave')
                        : fit.best === 12
                          ? tr('compositionPiano.octaveUp')
                          : fit.best === -12
                            ? tr('compositionPiano.octaveDown')
                            : (fit.best > 0 ? '+' : '') + fit.best + tr('scoreJudge.semitones'),
                  })
                }}
              </button>
            </div>
          </div>
          <div class="input-settings">
            <label
              ><span>{{ tr('inputDevice.microphone') }}</span
              ><select v-model="selectedInput" :aria-label="tr('vocalStudio.vocalInputDevice')">
                <option value="">{{ tr('inputDevice.systemDefault') }}</option>
                <option v-for="(d, i) in devices" :value="d.deviceId" :key="d.deviceId">
                  {{ d.label || tr('inputDevice.input') + (i + 1) }}
                </option>
              </select></label
            >
            <label v-if="tinyAvailable"
              ><span>{{ tr('vocalStudio.livePitch') }}</span>
              <select v-model="autoPitch" :aria-label="tr('vocalStudio.vocalPitchDetection')">
                <option :value="true">{{ tr('vocalStudio.autoCrepeTinyPitchy') }}</option>
                <option :value="false">{{ tr('vocalStudio.basicPitchy') }}</option>
              </select>
            </label>
            <p v-else>{{ tr('vocalStudio.pitchyDetectsLivePitchLocally') }}</p>
            <label
              ><span>{{ tr('recorder.latencyCompensation') }}</span>
              <input
                type="number"
                :aria-label="tr('vocalStudio.vocalLatencyCompensation')"
                min="0"
                max="500"
                :value="lag"
                @change="setDelay"
              />
              ms
            </label>
            <p>{{ tr('vocalStudio.measureDeviceLatencyInPlaybackFree') }}</p>
          </div>
        </template>
        <template v-else-if="panel === 'lyrics'">
          <p>{{ tr('vocalStudio.importOrPasteLrcLyricsYou') }}</p>
          <FilePicker
            :label="tr('vocalStudio.importLrc')"
            accept=".lrc,.txt"
            :aria-label="tr('vocalStudio.importLyricsFile')"
            @change="(e) => readFile(e, 'lyrics')"
          />
          <textarea
            :aria-label="tr('vocalStudio.syncLyrics2')"
            maxlength="200000"
            rows="9"
            v-model="scratch"
            :placeholder="tr('vocalStudio.label000000EnterTheFirst')"
          ></textarea>
          <label
            >{{ tr('vocalStudio.delayAllS')
            }}<input
              type="number"
              min="-60"
              max="60"
              step="0.1"
              v-model.number="offset"
              :aria-label="tr('vocalStudio.lyricsOffset')"
          /></label>
          <div class="review-tools">
            <button class="primary" @click="applyLyrics">{{ tr('vocalStudio.applyLyrics') }}</button
            ><button
              @click="
                scratch = '';
                offset = 0;
                applyLyrics()
              "
            >
              {{ tr('vocalStudio.restoreScoreLyrics') }}
            </button>
          </div>
        </template>
        <template v-else-if="panel === 'parts'">
          <button v-for="(p, i) in parts" :key="i" @click="usePart(p)">
            {{ tr('scoreLibrary.notes', { v0: partLabel(p), v1: p.steps.length }) }}
          </button>
        </template>
      </div>
    </dialog>
    <LeaveDialog
      v-if="pendingDiscard"
      :warning="tr('vocalStudio.yourCurrentVocalTakeHasnT')"
      :discard-label="tr('scorePractice.discardAudioAndContinue')"
      @discard="discard"
      @stay="pendingDiscard = undefined"
    />
  </section>
</template>

<style scoped>
.vocals {
  width: 100%;
  min-width: 0;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.songbar,
.picker,
.options,
.controls,
.legend,
.lane-info,
.phrase-summary,
.scope,
.card-head,
.review-tools,
.feedback,
.draft,
.vocal-bounds,
.vform label,
.status,
.controls .record,
.options .tempo {
  display: flex;
  align-items: center;
  gap: 9px;
}
.songbar {
  margin-bottom: 12px;
}
.picker {
  flex: 1;
  min-width: 0;
  gap: 3px;
}
.picker > svg {
  color: var(--green);
}
.vocals .picker select {
  min-width: 0;
  max-width: 100%;
  font-size: 18px;
  font-weight: 660;
  padding: 6px;
  line-height: 1.35;
  border: 0;
  border-radius: var(--control-radius);
  text-overflow: ellipsis;
  background: transparent;
}
.vocals .picker select:enabled:hover {
  background: var(--surface);
}
.tool,
.controls button,
.vcard button,
.vform button,
.draft button,
.fit {
  font-size: 13px;
  font-weight: 550;
  white-space: nowrap;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 8px 11px;
  min-height: var(--control-height);
  border-radius: var(--control-radius);
  color: var(--ink);
  background: var(--surface);
}
.songbar .tool {
  border: 1px solid var(--line);
  background: var(--panel);
  box-shadow: var(--shadow-sm);
}
.file {
  position: relative;
  cursor: pointer;
  overflow: hidden;
}
.file input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
  max-width: 100%;
}
.file:focus-within {
  outline: var(--focus);
  outline-offset: 2px;
}
.disabled {
  opacity: 0.55;
}
.vocals .tool:hover:not(:disabled, .disabled),
.vcard button:hover:enabled,
.vform button:hover:enabled,
.draft button:hover:enabled,
.controls button:hover:enabled,
.fit:hover:enabled {
  background: var(--sea);
  color: var(--green);
}
.vstage,
.vcard,
.draft {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-sm);
  overflow: hidden;
  min-width: 0;
}
.options,
.controls {
  padding: 12px 16px;
  flex-wrap: wrap;
}
.options select,
.options .tempo,
.vform select,
.vform input[type='number'] {
  font-size: 13px;
  height: var(--control-height);
  padding: 5px 8px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  background: var(--field);
  color: var(--ink);
}
.options .tempo {
  color: var(--muted);
  gap: 4px;
  font-size: 12px;
}
.options .tempo input {
  font: inherit;
  font-size: 13px;
  width: 50px;
  background: transparent;
  color: var(--ink);
  border: none;
}
.fit {
  margin-left: auto;
  color: var(--green);
  background: var(--sea);
}
.lane-info,
.lyric-band {
  background: #191924;
  color: #e8e7f7;
}
.lane-info {
  padding: 12px 18px 10px;
  min-height: 42px;
  border-bottom: 1px solid #ffffff0a;
  font-size: 13px;
  gap: 18px;
  color: #bcb9cc;
}
.lane-info > :first-child {
  margin-right: auto;
}
.legend i {
  width: 13px;
  height: 6px;
  border-radius: 3px;
  background: #ae93ff;
}
.legend i.self {
  background: #5cebc8;
}
.legend b {
  min-width: 36px;
  color: #fff;
}
.legend .accurate,
.status,
.count {
  color: #89fae2;
}
.legend .flat {
  color: #ffba70;
}
.legend .sharp {
  color: #ff809d;
}
.legend i.flat,
.legend i.sharp {
  width: 7px;
  height: 7px;
  background: currentColor;
}
.lane-info meter {
  width: 65px;
}
.lyric-band {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 20px 16px;
  border-top: 1px solid #ffffff10;
  gap: 14px;
  text-align: center;
}
.lyric-band button {
  padding: 6px;
  color: #aaa6bf;
  border-radius: var(--control-radius);
}
.lyric-band button:enabled:hover {
  background: #ffffff14;
  color: white;
}
.lyric-band strong {
  display: block;
  font-size: clamp(21px, 2vw, 29px);
  line-height: 1.4;
  letter-spacing: 0.03em;
  overflow-wrap: anywhere;
}
.lyric-band > div {
  min-width: 0;
  max-height: 150px;
  overflow: auto;
}
.lyric-band small {
  display: block;
  margin-top: 4px;
  color: #a6a3bc;
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.lyric-band span.sung {
  color: #b9a3ff;
}
.lyric-band span.current {
  color: #89fae2;
}
.lyric-band.big {
  min-height: clamp(270px, 39vh, 410px);
}
.lyric-band.big strong {
  font-size: 32px;
}
.progress {
  height: 3px;
  background: #433b60;
}
.progress span {
  display: block;
  height: 100%;
  background: #8df6da;
}
.controls {
  gap: 10px;
}
.controls button {
  min-height: 35px;
  padding: 9px 14px;
}
.controls .sing {
  background: var(--green);
  color: var(--on-primary);
  min-width: 108px;
}
.controls button.sing:hover:enabled {
  background: var(--accent);
  color: var(--on-primary);
}
.scope {
  gap: 2px;
  background: var(--surface);
  border-radius: var(--control-radius);
  padding: 3px;
}
.controls .scope button {
  background: none;
  padding: 6px 12px;
  border-radius: 6px;
  min-height: 28px;
}
.controls .scope button[aria-pressed='true'],
.vcard button[aria-pressed='true'] {
  color: var(--green);
  background: var(--panel);
  box-shadow: var(--shadow-sm);
}
.controls .record {
  margin-left: auto;
  gap: 5px;
  font-size: 13px;
  cursor: pointer;
}
.record input {
  accent-color: var(--green);
}
.under {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  gap: 14px;
  margin-top: 14px;
}
.vcard {
  padding: 14px 17px;
}
.card-head {
  margin-bottom: 9px;
  justify-content: space-between;
}
.card-head h2 {
  font-size: 16px;
}
.card-head h2 small {
  padding: 2px 7px;
  border-radius: 12px;
  background: var(--surface);
  font-size: 12px;
  font-weight: 550;
}
.card-head button {
  padding: 5px 8px;
  font-size: 12px;
  color: var(--green);
}
.lines {
  max-height: 255px;
  position: relative;
  overflow: auto;
  scrollbar-width: thin;
}
.lines button {
  width: 100%;
  border-radius: 7px;
  background: none;
  gap: 9px;
  padding: 9px 8px;
}
.lines button small {
  font-size: 12px;
}
.lines button span {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
}
.lines button b {
  min-width: 22px;
  text-align: right;
  color: var(--green);
}
.lines button[aria-current='true'] {
  background: var(--sea);
  color: var(--green);
}
.lines button[aria-current='true'] small {
  color: inherit;
}
.guidance {
  display: flex;
  align-items: flex-start;
  gap: 9px;
}
.guidance svg {
  margin-top: 3px;
}
.vcard p,
.vform p {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.7;
  margin-bottom: 8px;
}
.phrase-summary {
  flex-wrap: wrap;
  gap: 8px;
  margin: 9px 0;
  font-size: 13px;
}
.phrase-summary span {
  font-size: 12px;
  color: var(--muted);
}
.metrics {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  text-align: center;
  background: var(--surface);
  border-radius: 10px;
  gap: 5px;
  padding: 12px 0;
  margin: 9px 0;
}
.metrics b {
  display: block;
  font-size: 19px;
}
.metrics small,
.tech {
  font-size: 13px;
}
.metrics small {
  cursor: help;
  text-decoration: underline dotted;
  text-underline-offset: 3px;
}
.review-tools,
.draft {
  flex-wrap: wrap;
}
.review-tools button:first-child:not(.primary),
.draft button {
  background: var(--sea);
  color: var(--green);
}
.draft {
  margin-top: 10px;
  padding: 10px 16px;
}
.draft span {
  margin-right: auto;
}
.feedback {
  font-size: 13px;
  color: var(--green);
  justify-content: space-between;
  margin: 10px 0;
  padding: 8px 12px;
  background: var(--sea);
  border-radius: 9px;
}
.feedback[role='alert'] {
  color: var(--ink);
  border-left: 3px solid #e28a53;
}
.voice-dialog {
  width: min(840px, 90vw);
  max-height: 86vh;
  overflow: auto;
  margin: auto;
  padding: 24px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--ink);
  border-radius: var(--radius);
  box-shadow: 0 16px 70px #0004;
}
.voice-dialog.compact {
  width: min(540px, 90vw);
}
.voice-dialog::backdrop {
  background: #080913a3;
  backdrop-filter: blur(5px);
}
.vform {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.vform .file-picker {
  justify-self: start;
}
.vform .card-head {
  margin-bottom: 2px;
}
.vform .card-head button {
  color: var(--muted);
  background: transparent;
}
.input-settings {
  display: grid;
  gap: 10px;
}
.input-settings + .input-settings {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
.input-settings span {
  width: 68px;
  flex: none;
  color: var(--muted);
}
.input-settings p {
  font-size: 12px;
  margin: 0;
}
.input-settings select {
  flex: 1;
  min-width: 0;
}
.input-settings input {
  width: 84px;
}
.input-settings .review-tools {
  justify-content: flex-end;
}
.vform .review-tools .primary {
  background: var(--green);
  color: var(--on-primary);
}
.vform textarea {
  padding: 13px;
  border: 1px solid var(--line);
  font: inherit;
  border-radius: var(--control-radius);
  background: var(--field);
  color: inherit;
  resize: vertical;
  width: 100%;
}
.vform label,
.vocal-bounds {
  font-size: 13px;
}
@media (max-width: 1100px) {
  .tool,
  .fit,
  .controls button {
    padding: 7px 8px;
    font-size: 12px;
    gap: 4px;
  }
  .controls .sing {
    min-width: 88px;
  }
  .vocals .picker select {
    font-size: 15px;
  }
  .options,
  .controls {
    gap: 7px;
    padding: 10px;
  }
  .options select {
    font-size: 12px;
    padding: 5px 6px;
  }
  .songbar {
    gap: 6px;
  }
  .vcard {
    padding: 12px;
  }
  .minor {
    display: none;
  }
}
</style>
