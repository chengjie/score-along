<script lang="ts">
import { shallowReactive } from 'vue'
import { defaultTuning, harmonicaKey, type HarmonicaTuning } from '../learning/harmonicaPractice'

// Like the open document, these choices live only in this window. A new
// score never inherits a custom transposition from the previous one.
const tunings = shallowReactive(new Map<string, HarmonicaTuning>())

// Keep a single open document while visiting other tools in this window.
// Saved scores reload from the shelf. Unsaved imports never go to disk.
type RangeSource = 'cursor' | 'selection' | 'bookmark'
let workspace:
  | {
      mark: Checkpoint
      source: RangeSource
      preview?: Sheet
      instrument: ScoreInstrument
      selection?: { time: number; tools: ToolSelection }
    }
  | undefined
</script>

<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import {
  computed,
  ref,
  shallowRef,
  watch,
  watchPostEffect,
  onBeforeUnmount,
  nextTick,
  defineAsyncComponent,
} from 'vue'
import type { Step } from '../learning/score'
import { label, hasFingering } from '../music'
import { describeRhythm } from '../learning/describeRhythm'
import { heldQuarter, performanceSteps } from '../learning/notation'
import { harmonicaShiftLabel } from '../learning/harmonicaShift'
import HarmonicaKeyPicker from './HarmonicaKeyPicker.vue'
import { barAt, readCheckpoint, type Checkpoint } from '../learning/scoreSession'
import { readCompositionDraft, type Composition, type CompositionStart } from '../learning/composition'
import { editComposition } from '../learning/compositionSource'
import type { ScoreSpan } from '../learning/useScoreSelection'
import {
  ChevronLeft,
  ChevronRight,
  PencilLine,
  Bookmark,
  SlidersHorizontal,
  ArrowLeft,
  X,
  ChevronDown,
  BookOpen,
  AudioLines,
  VolumeX,
  MicVocal,
  Mic,
  ScanLine,
  ListMusic,
  Repeat2,
  Info,
  Star,
  Maximize2,
  Minimize2,
} from '@lucide/vue'
import { phrase } from '../learning/phrasing'
import {
  readScore,
  sheetFromPart,
  suggested,
  type Sheet,
  type Mark,
  type Part,
} from '../learning/scoreFiles'
import { saveGroup, list, putSheetIfCurrent } from '../learning/shelf'
import { usePracticeHistory } from '../learning/usePracticeHistory'
const ScorePaper = defineAsyncComponent(() => import('./ScorePaper.vue'))
const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
const CompositionSource = defineAsyncComponent(() => import('./CompositionSource.vue'))
import { remapRange, type ScoreRevision } from '../learning/scoreRevision'
import PracticeTools, { type DrillRequest, type ToolSelection, type ToolTab } from './PracticeTools.vue'
import PracticeBacking from './PracticeBacking.vue'
import { practicePlan as planDrill } from '../learning/practiceTools'
import ScoreLibrary from './ScoreLibrary.vue'
import MusicSource from './MusicSource.vue'
import { unlinkMusicSheet, type MusicTarget } from '../learning/useMusicIndex'
import { initialFilters } from '../learning/scoreLibrary'
import { resolveTone } from '../tones'
import { prepareDemo, useDemo } from '../learning/demo'
import { useScoreCursor } from '../learning/useScoreCursor'
import {
  ScorePlayer,
  readRhythm,
  rhythmKey,
  clicks,
  defaultClickVolume,
  defaultDemoVolume,
  divisions,
  leadLength,
  type GradingClock,
} from '../learning/scorePlayback'
import ScoreTransport from './ScoreTransport.vue'
import StandPopover from './StandPopover.vue'
import PhrasePractice from './PhrasePractice.vue'
import RecordingControl from './RecordingControl.vue'
import TakeControls from './TakeControls.vue'
import LeaveDialog from './LeaveDialog.vue'
import { usePracticeRecording } from '../learning/usePracticeRecording'
import {
  barRangeLabel,
  noteRangeLabel,
  bookmarkFlags,
  playableShift,
  noteGuide,
  type NoteFeedback,
  type ScoreInstrument,
} from '../learning/scoreGuide'
import MiniPiano from './MiniPiano.vue'
import MiniHarmonica from './MiniHarmonica.vue'
import MiniGuitar from './MiniGuitar.vue'
import {
  readingKey,
  readInstrument,
  storeInstrument,
  readMiniGuides,
  storeMiniGuide,
} from '../learning/reading'
import { practicePhrases, practicePhraseIndex } from '../learning/practicePhrases'
import {
  gradingMode,
  sessionMode,
  playbackMode,
  practiceControls,
  practiceModes,
  loopSummary,
  practicePlan,
  readLoopPrefs,
  type SessionMode,
} from '../learning/scoreModes'
import { practiceTempo } from '../learning/coach'
import { catalog, pitchRange, study, edition, categoryLabel, scoreTitle } from '../learning/repertoire'
import { defaultIntroduction } from '../learning/scoreIntroduction'
import ScoreJudge from './ScoreJudge.vue'
const props = defineProps<{
  topD: boolean
  a4: number
  tolerance: number
  reader?: boolean
  editing?: boolean
  requested?: Sheet
  forInstrument?: ScoreInstrument
  compositionPractice?: Partial<ScoreSpan>
  compositionDraftId?: string
}>()
const emit = defineEmits<{
  reader: [on: boolean]
  clearRequest: []
  compose: [options: CompositionStart]
  editPractice: [options: CompositionStart]
  sing: [sheet: Sheet]
  music: [target: MusicTarget]
  record: [sheet: Sheet | undefined, bpm: number, harmonicaShift: number]
  atlas: [
    midi: number,
    instrument: number,
    tonic: number,
    step: Step,
    tonicOctave: 4 | 5,
    harpShift: number,
  ]
}>()
const preferences = localStorage
const starterKey = 'studio.score.starter.v1'
// A whole-score bookmark is still an explicit range, even at the original tempo.
const rangeSource = ref<RangeSource>('cursor')
type PracticePosition = Omit<Checkpoint, 'id'>
type Guide = {
  stage: 'listen' | 'ready' | 'practice' | 'done'
  starter: boolean
  before: PracticePosition
  source: RangeSource
  drill?: DrillRequest & {
    joined: boolean
    previous?: Guide
    localSettings: ReturnType<typeof selectedRange>
  }
}
const guided = ref<Guide>()
const drill = computed(() => guided.value?.drill)
const tools = shallowRef<{ tab: ToolTab; review: boolean; id: symbol; selection?: ToolSelection }>()
const toolsCollapsed = ref(false)
const toolsView = ref<InstanceType<typeof PracticeTools>>()
const toolPreview = computed(() => {
  const d = drill.value
  return d
    ? {
        left: left.value,
        right: right.value,
        targetLeft: d.target.left,
        targetRight: d.target.right,
        active: true,
      }
    : toolsView.value?.preview
})
const toolsBlocked = computed(
  () =>
    !!drill.value ||
    judging.value ||
    judgeState.value.pending ||
    recording.active ||
    recording.pending ||
    recording.saving,
)
watch(tools, (active) => {
  toolsCollapsed.value = false
  if (!active) stopNote()
})
function openTools(tab: ToolTab = 'focus', review = false, selection?: ToolSelection) {
  if (toolsBlocked.value || !onStand.value) return
  pause()
  take.stopReplay()
  cancelPick()
  closePanel()
  replayHint.value = ''
  tools.value = { tab, review, id: Symbol(), selection }
  void nextTick(() => toolsView.value?.focusStart())
}
function toggleTools() {
  if (!tools.value) return openTools()
  if (!toolsCollapsed.value) return closeTools()
  toolsCollapsed.value = false
  void nextTick(() => toolsView.value?.focusStart())
}
function closeTools() {
  closePanel()
  void nextTick(() => toolsButton.value?.focus({ preventScroll: true }))
}
function paperRange(l: number, r: number) {
  if (tools.value) return toolsView.value?.point(l, r)
  if (!drill.value) retry(l, r)
}
const rhythm = ref(readRhythm(preferences.getItem(rhythmKey)))
const preview = ref(false),
  loadingAudio = ref(false),
  playerError = ref('')
const judge = ref<InstanceType<typeof ScoreJudge>>()
const instruments = computed(() => ({
  harmonica: tr('common.harmonica'),
  piano: tr('compositionFiles.pianoSingleNotes'),
  guitar: tr('compositionFiles.guitarSingleNotes'),
  voice: tr('common.voice'),
}))
const instrument = ref<ScoreInstrument>(
  props.forInstrument ??
    (props.reader && !props.requested ? workspace?.instrument : undefined) ??
    readInstrument(preferences.getItem(readingKey)),
)
const miniGuides = ref(readMiniGuides(preferences.getItem(readingKey)))
const showMini = computed({
  get: () => (instrument.value === 'voice' ? undefined : miniGuides.value[instrument.value]),
  set(visible) {
    const kind = instrument.value
    if (kind === 'voice' || visible === undefined) return
    miniGuides.value[kind] = visible
    try {
      preferences.setItem(readingKey, storeMiniGuide(preferences.getItem(readingKey), kind, visible))
    } catch {
      notice.value = tr('scorePractice.couldnTSaveMiniInstrumentDisplay')
    }
  },
})
const mode = ref<SessionMode>(sessionMode(rhythm.value.mode))
const scoreEnabled = ref(false)
const headphones = ref(false)
const controls = computed(() => practiceControls(mode.value, scoreEnabled.value))
const canMix = computed(() => !guided.value && controls.value.canMix)
const useJudge = computed(() => !guided.value && controls.value.useJudge)
const take = usePracticeRecording()
const recording = take.state
// The recording choice belongs to this sheet. A normal pass consumes it,
// while scoring can reuse it for consecutive attempts.
const recordArmed = ref(false)
const pendingDiscard = shallowRef<() => void>()
const free = computed(() => !guided.value && mode.value === 'free')
const judgeState = ref({ pending: false, running: false, ready: true })
const shift = ref(0),
  freeOctave = ref(false)
const feedback = shallowRef<Record<number, NoteFeedback>>({})
const repeatCount = ref(0),
  restSeconds = ref(0)
let pausedRest = 0
type Panel = 'selection' | 'restore' | 'continue'
const rangePanel = ref<Panel>()
const panelTitles = computed<Record<Panel, string>>(() => ({
  selection: tr('scorePractice.selectionBookmarks'),
  restore: tr('scorePractice.resumeFromBookmark'),
  continue: tr('scorePractice.chooseABookmarkForSlowPractice'),
}))
const choosingPractice = computed(() => rangePanel.value === 'continue')
const tray = ref<HTMLDialogElement>()
const songInfo = ref<HTMLDialogElement>()
const viewingInfo = ref(false)
const titleButton = ref<HTMLButtonElement>()
const toolsButton = ref<HTMLButtonElement>()
const { play: playNote, stop: stopNote, active: hearing, error: noteError } = useDemo()
function listenToDrill(range: DrillRequest['local'], speed: number) {
  if (toolsBlocked.value) return
  toolsView.value?.stopHistory()
  take.stopReplay()
  void playNote(
    sounding.value,
    range.left,
    range.right,
    speed,
    props.a4,
    resolveTone(rhythm.value.voice, instrument.value),
    undefined,
    undefined,
    recommended.value,
  )
}
function hearNote() {
  if (hearing.value) return stopNote()
  const i = current.value
  if (active.value.midi === null || judging.value) return
  void playNote(
    [{ ...sounding.value[i], chord: undefined }],
    0,
    0,
    bpm.value,
    props.a4,
    resolveTone(rhythm.value.voice, instrument.value),
    undefined,
    undefined,
    [recommended.value[i]],
  )
}
function atlas(index = current.value) {
  const s = steps.value[index]
  if (s?.midi == null) return
  closePanel()
  const view = instrument.value === 'harmonica' ? 0 : instrument.value === 'guitar' ? 2 : 1
  emit(
    'atlas',
    s.midi,
    view,
    (120 + 7 * (s.fifths ?? 0)) % 12,
    s,
    tonicOctave.value,
    harpKey.value.shift,
  )
}
async function showSongInfo() {
  pause()
  // WebKit may not focus a clicked button. Give the dialog a return target.
  titleButton.value?.focus({ preventScroll: true })
  viewingInfo.value = true
  await nextTick()
  songInfo.value?.showModal()
}
function onSongInfoClose() {
  // A queued close event can arrive after the title has reopened the dialog.
  if (!songInfo.value?.open) viewingInfo.value = false
}
function sing() {
  if (!sheet.value) return
  pause()
  closePanel()
  emit('sing', sheet.value)
}
function record() {
  closePanel()
  emit('record', saved.value ? sheet.value : undefined, bpm.value, harmonicaShift.value)
}

const composeSource = shallowRef<{ sheet: Sheet; selection?: ScoreSpan; editError?: string }>()
function resumeEditor(current: Sheet) {
  const resumeId = props.compositionDraftId ?? current.id
  const original = props.requested
  const options: CompositionStart = { fresh: false, resumeId }
  if (original && original.time !== current.time) {
    // Carry a library rename or category change back to a published draft only.
    // Keep its cursor and instrument, and never rebase a pending edit or changed score.
    const draft = readCompositionDraft(resumeId)
    const music = (s: Sheet) => JSON.stringify([s.steps, s.parts, s.bpm, s.tonicOctave])
    if (
      draft?.clean &&
      !draft.raw &&
      (draft.sheetId ?? draft.id) === current.id &&
      draft.savedAt === original.time &&
      draft.category === original.category &&
      music(original) === music(current)
    ) {
      options.source = {
        ...draft,
        name: current.name,
        category: current.category,
        savedAt: current.time,
      }
    }
  }
  emit('compose', options)
}
function editInCreator(data: Sheet) {
  const original = sheets.value.find((s) => s.id === data.id)
  if (!original) return previewCopy(data)
  let source: Composition
  try {
    source = editComposition(original)
  } catch (error) {
    composeSource.value = {
      sheet: original,
      editError: error instanceof Error ? error.message : tr('scorePractice.thisScoreCanTBeEdited'),
    }
    return
  }
  emit('compose', { fresh: false, source })
}
function previewCopy(data?: Sheet, selection?: ScoreSpan) {
  if (!data) return emit('compose', { fresh: true })
  pause()
  stopNote()
  toolsView.value?.stopHistory()
  composeSource.value = { sheet: data, selection }
}
function editSource() {
  const original = composeSource.value?.sheet
  composeSource.value = undefined
  if (!original) return
  if (!onStand.value) chooseEdition(original)
  editCurrent()
}
let copySelection: ToolSelection | undefined
function createComposition(fresh: boolean, source?: Composition) {
  composeSource.value = undefined
  copySelection = undefined
  if (source && onStand.value) {
    source = { ...source, instrument: instrument.value === 'voice' ? 'piano' : instrument.value }
    copySelection = toolsView.value?.compositionSelection()
  }
  emit('compose', { fresh, source })
}

function openPanel(panel: Panel, bookmarks = false) {
  if (judging.value || drill.value) return
  if (tools.value) closePanel()
  pause()
  cancelPick()
  rangePanel.value = panel
  void nextTick(() => {
    const box = tray.value
    if (!box || !rangePanel.value) return
    if (!box.open) box.showModal()
    box.scrollTop = 0
    if (panel === 'restore' || panel === 'continue') {
      box.querySelector<HTMLElement>('.jump-mark')?.focus({ preventScroll: true })
    } else if (bookmarks) {
      markInput.value?.focus({ preventScroll: true })
      markInput.value?.scrollIntoView({ block: 'center' })
    }
  })
}
function closePanel() {
  copySelection = undefined
  tools.value = undefined
  stopNote()
  noteError.value = ''
  tray.value?.close()
  rangePanel.value = undefined
}
function dismissPanel() {
  if (choosingPractice.value) void browseLibrary()
  else closePanel()
}
let player: ScorePlayer | undefined
const lap = ref(0)
let firstBar = 0
const resumePlay = ref(false)
const work = computed(() => catalog.find((c) => 'edition-' + c.id === sheet.value?.id))
const introduction = computed(
  () => sheet.value && (sheet.value.introduction || defaultIntroduction(sheet.value)),
)
function chooseEdition(s: Sheet) {
  if (s.id === sheet.value?.id) return returnToScore()
  show(s, true)
  if (resumeMark.value?.data.id === s.id) {
    restorePractice(resumeMark.value.mark, workspace?.source ?? 'cursor')
    // A draft may have been tried on the stand in between. Restore a
    // manually chosen preview separately, leaving the underlying loop intact.
    const preview = workspace?.selection
    if (props.reader && !props.requested && preview?.time === s.time)
      openTools(preview.tools.tab, false, preview.tools)
  }
  resumeMark.value = undefined
}
function openBookmarks(s: Sheet) {
  chooseEdition(s)
  openPanel('restore')
}
const onStand = computed(() => !!sheet.value && !drawer.value)
function rangeLabel(start: number, end: number, score = steps.value, compact = false) {
  if (start === 0 && end === score.length - 1) return tr('common.entirePiece')
  const first = score[start]?.bar
  const last = score[end]?.bar
  return barRangeLabel(first, last, compact)
}
const rangeTitle = computed(() => rangeLabel(left.value, right.value))
const compactRange = computed(() => rangeLabel(left.value, right.value, steps.value, true))
function bookmarkSummary(m: Mark) {
  const bars = rangeLabel(m.left, m.right)
  const notes = noteRangeLabel(m.left, m.right)
  return [m.name.endsWith(bars) ? '' : bars, notes, m.bpm + ' BPM', loopSummary(m)]
    .filter(Boolean)
    .join(' · ')
}
// Only a new attack can be a breath point. Ignore old marks inside a tie
// while keeping the saved annotation available for explicit removal.
function continues(i: number) {
  const s = steps.value[i]
  const prev = steps.value[i - 1]
  return s?.midi != null && prev?.midi === s.midi && (s.tieIn || prev.tieOut)
}
const breaths = computed(() => (sheet.value?.breaths ?? []).filter((i) => !continues(i)))
const sections = computed(() => practicePhrases(steps.value, breaths.value))
const sectionIndex = computed(() => practicePhraseIndex(sections.value, current.value))
// Navigate from the edges of the selection, independent of the playback cursor.
const startSection = computed(() => practicePhraseIndex(sections.value, left.value))
const endSection = computed(() => practicePhraseIndex(sections.value, right.value))
const phraseNumber = computed(() => {
  const part = sections.value[endSection.value]
  if (part && part.left === left.value && part.right === right.value) return endSection.value + 1
})
function choosePhrase(delta = 0) {
  const part = sections.value[sectionIndex.value + delta]
  if (part) retry(part.left, part.right)
}
const tied = computed(() => {
  let start = current.value,
    end = current.value
  while (continues(start)) start--
  while (continues(end + 1)) end++
  return { start, end }
})
const following = computed(() => {
  const last = instrument.value === 'harmonica' ? tied.value.end : current.value
  if (last < right.value) return last + 1
  if (
    loop.value &&
    !preview.value &&
    guided.value?.stage !== 'done' &&
    !useJudge.value &&
    (!repeatCount.value || lap.value + 1 < repeatCount.value)
  )
    return left.value
  return undefined
})
const holdLength = computed(() => {
  if (instrument.value !== 'harmonica') return Number(active.value.length.toFixed(3))
  const first = steps.value[Math.max(left.value, tied.value.start)]
  const last = steps.value[Math.min(right.value, tied.value.end)]
  return Number((last.start + last.length - first.start).toFixed(3))
})
function guide(i: number) {
  return noteGuide(steps.value[i], instrument.value, shift.value, freeOctave.value)
}
const rangeWarning = computed(() => {
  if (
    instrument.value !== 'harmonica' ||
    active.value?.midi == null ||
    recommended.value[current.value]
  )
    return ''
  return active.value.midi + harmonicaShift.value < 60
    ? tr('scorePractice.belowHarmonicaRange')
    : tr('scorePractice.aboveHarmonicaRange')
})
function shortName(i: number) {
  const s = sounding.value[i]
  if (s.midi === null) return tr('common.rest')
  return instrument.value === 'voice' ? label(s.midi + shift.value, !freeOctave.value) : s.name
}
function upcoming(i: number) {
  if (continues(i) && i !== left.value) return tr('scorePractice.tie')
  return shortName(i)
}
const holdText = computed(() => {
  const a = active.value
  return continues(current.value) && current.value !== left.value
    ? tr('scorePractice.holdNote')
    : current.value < right.value && continues(current.value + 1)
      ? tr('scorePractice.startTie')
      : a.midi !== null && current.value > left.value && a.midi === steps.value[current.value - 1]?.midi
        ? tr('scorePractice.rearticulate')
        : a.slur
})
const judging = ref(false),
  issues = ref<Record<number, string>>({})
function retry(l: number, r: number, source: RangeSource = 'selection') {
  if (judging.value) return
  const settings = guided.value?.before ?? selectedRange()
  restorePractice({ ...settings, left: l, right: r, position: l, loop: true }, source)
}
function setJudging(on: boolean) {
  if (on) {
    take.beginScoreAttempt()
    preparePlayer()
    pause()
    lap.value = 0
    resumePlay.value = false
    playerError.value = ''
  }
  if (on === judging.value) return
  if (!on) {
    if (recording.active && recording.scored) take.finish()
    pause()
  }
  judging.value = on
}
const steps = shallowRef<Step[]>([]),
  problem = ref(''),
  name = ref(''),
  bpm = ref(80),
  loop = ref(true),
  playing = ref(false)
const left = ref(0),
  right = ref(0)
const {
  beat,
  timing,
  from,
  to,
  current,
  active,
  meter,
  pulse,
  clockReady,
  silent,
  resting,
  starting,
  beforeFirstTick,
  pulseLit,
} = useScoreCursor(steps, left, right, () => playing.value || preview.value)

// Only the progress bar and expanded backing tracks need sub-beat updates.
// Reading the raw frame in this template would patch the entire workspace.
const progress = ref<HTMLProgressElement>()
const readBeat = () => beat.value
watchPostEffect(() => {
  const bar = progress.value
  if (bar) bar.value = beat.value - from.value
})
const noteValue = computed(() => {
  const s = active.value
  const { items } = describeRhythm(s)
  return (
    items.slice(1, 4).join(' · ') +
    ' · ' +
    Number(((60 * s.length) / bpm.value).toFixed(3)) +
    tr('captureStudio.s')
  )
})
const countIn = computed(() => leadLength(meter.value, 0, rhythm.value.lead))
const meterLabel = computed(
  () =>
    uiLabel(clicks[rhythm.value.click]) +
    ' · ' +
    uiLabel(divisions[rhythm.value.division - 1]) +
    ' · ' +
    rhythm.value.volume +
    '%',
)
const challenge = computed(
  () => !guided.value && rhythm.value.mode === 'challenge' && !useJudge.value && !preview.value,
)
const countdown = computed(() => {
  if (!onStand.value || beforeFirstTick.value) return
  // Keep the cue in sync with the judge, including wait mode without a playback clock.
  if (judging.value) return judge.value?.countdown
  if (!starting.value) return
  return { remaining: starting.value, total: starting.value + pulse.value.beat - 1 }
})
// Keep the next note in view, but reserve its filled highlight for the actual entrance.
const awaitingEntry = computed(() => beforeFirstTick.value || !!countdown.value || !!resting.value)
const holdBeat = computed(() =>
  awaitingEntry.value || !active.value ? undefined : heldQuarter(active.value, beat.value),
)
const rangeAdvice = computed(() => {
  const current = harpKey.value.transpose
  const n = playableShift(sounding.value, (midi) => hasFingering(midi, props.topD), current)
  if (n === undefined) return tr('scorePractice.noShiftWithin24SemitonesFits')
  if (!n) return ''
  const amount = Math.abs(n)
  const distance =
    amount === 12
      ? tr('scorePractice.oneOctave')
      : amount === 24
        ? tr('scorePractice.twoOctaves')
        : amount + tr('scorePractice.semitones')
  return tr('scorePractice.shiftAdvice', {
    v0: (n > 0 ? tr('scorePractice.up') : tr('scorePractice.down')).trim(),
    v1: distance,
    v2: current + n,
  })
})
let load = 0
const newId = () => crypto.randomUUID()
const backing = ref<HTMLAudioElement>(),
  offsetSeconds = ref(0),
  trackTempo = ref(80),
  trackName = ref('')
const backingEnabled = ref(false)
let localAudio = ''
function toggleBacking() {
  if (!canMix.value) return
  if (!trackName.value) return openTools('backing')
  backingEnabled.value = !backingEnabled.value
  sync()
}
function detachTrack() {
  backingEnabled.value = false
  backing.value?.pause()
  backing.value?.removeAttribute('src')
  if (localAudio) URL.revokeObjectURL(localAudio)
  localAudio = trackName.value = ''
}
function attachTrack(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0]
  if (!f || !backing.value) return
  pause()
  detachTrack()
  backing.value.src = localAudio = URL.createObjectURL(f)
  trackName.value = f.name
  backingEnabled.value = true
  trackTempo.value = bpm.value
  offsetSeconds.value = 0
}
const songTime = (pos: number) => offsetSeconds.value + (pos * 60) / trackTempo.value
function sync() {
  const a = backing.value
  if (!a || !localAudio) return
  if (
    !backingEnabled.value ||
    !canMix.value ||
    timing.value?.restRemaining ||
    !playing.value ||
    beforeFirstTick.value ||
    starting.value
  ) {
    if (!a.paused) a.pause()
    return
  }
  const time = songTime(beat.value)
  if (
    !Number.isFinite(time) ||
    trackTempo.value < 20 ||
    trackTempo.value > 300 ||
    time < 0 ||
    time >= a.duration
  ) {
    a.pause()
    return
  }
  const speed = bpm.value / trackTempo.value
  if (speed < 0.25 || speed > 4) {
    a.pause()
    problem.value = tr('scorePractice.syncTempoOutOfRange')
    return
  }
  if (a.playbackRate !== speed) a.playbackRate = speed
  // Rejoin at the exact beat. The drift tolerance only applies to continuous playback.
  if (a.paused || Math.abs(a.currentTime - time) > 0.13) a.currentTime = time
  if (a.paused) {
    const source = localAudio
    void a.play().catch((error) => {
      // Muting, pausing, or changing the file can cancel a pending play().
      if (
        error?.name === 'AbortError' ||
        source !== localAudio ||
        !playing.value ||
        !backingEnabled.value
      )
        return
      backingEnabled.value = false
      problem.value = tr('scorePractice.backingOutOfSyncPracticeContinues')
    })
  }
}
function pause() {
  take.stopReplay()
  backing.value?.pause()
  if (recording.joining) {
    player?.pauseRecording()
    take.hold()
  }
  // Reconnecting after a pause has no new timing frame yet.
  if (playing.value && !recording.pending) {
    resumePlay.value = !!timing.value && !starting.value
    pausedRest = timing.value?.restRemaining ?? 0
  }
  player?.stop()
  player = undefined
  timing.value = undefined
  loadingAudio.value = false
  preview.value = false
  playing.value = false
  if (recording.pending) {
    recording.pending = false
    if (!resumePlay.value) {
      take.clear()
      recording.enabled = false
      if (guided.value) guided.value.stage = 'listen'
    }
  }
}
function reset() {
  if (recording.active && !guided.value) endTake()
  pause()
  lap.value = 0
  resumePlay.value = false
  paper.value?.follow()
  beat.value = from.value
}
const sheets = shallowRef<Sheet[]>([]),
  parts = shallowRef<Part[]>([]),
  part = ref(0),
  filename = ref('')
const sheet = shallowRef<Sheet>(),
  filters = ref(initialFilters()),
  libraryReady = ref(false),
  graded = ref(true),
  drawer = ref(true),
  notice = ref('')
const flags = computed(() => bookmarkFlags(sheet.value?.marks ?? []))
const markName = ref('')
const memo = ref('')
const difficult = ref(false)
const editingMark = ref<number>()
const savingMark = ref(false)
const markInput = ref<HTMLInputElement>()
const edited = computed(() =>
  editingMark.value === undefined ? undefined : sheet.value?.marks[editingMark.value],
)
const draftChanged = computed(
  () =>
    markName.value.trim() !== (edited.value?.name ?? '') ||
    memo.value.trim() !== (edited.value?.memo ?? '') ||
    difficult.value !== !!edited.value?.difficult,
)
function editMark(index?: number) {
  if (index !== undefined && rangePanel.value === 'restore') rangePanel.value = 'selection'
  editingMark.value = index
  markName.value = edited.value?.name ?? ''
  memo.value = edited.value?.memo ?? ''
  difficult.value = edited.value?.difficult ?? false
  if (index !== undefined) void nextTick(() => markInput.value?.focus())
}
const habits = ref<Record<number, string>>({})
watch(
  () => props.topD,
  (top) => {
    try {
      const v = JSON.parse(preferences.getItem('studio.routes.' + top) || '{}')
      habits.value = v && typeof v === 'object' && !Array.isArray(v) ? v : {}
    } catch {
      habits.value = {}
    }
  },
  { immediate: true },
)
// Keep the printed pitch intact. The tab, demo and breath advice share
// the same whole-score route at the instrument's sounding pitch.
const tonicOctave = computed(() => sheet.value?.tonicOctave ?? 4)
const tuning = computed({
  get: () => (sheet.value && tunings.get(sheet.value.id)) ?? defaultTuning,
  set(value: HarmonicaTuning) {
    if (!sheet.value || toolsBlocked.value) return
    pause()
    stopNote()
    toolsView.value?.stopHistory()
    tunings.set(sheet.value.id, value)
  },
})
const harpKey = computed(() =>
  harmonicaKey({ steps: steps.value, tonicOctave: tonicOctave.value }, tuning.value),
)
const harmonicaShift = computed(() => (instrument.value === 'harmonica' ? harpKey.value.shift : 0))
const sounding = computed(() => performanceSteps(steps.value, harmonicaShift.value))
function practiceRoutes(actual: Step[], locks?: Sheet['locks']) {
  return suggested(actual, props.topD, locks, habits.value, tuning.value.mode === 'c')
}
const recommended = computed(() => practiceRoutes(sounding.value, sheet.value?.locks))
function backingRoutes(part: Part) {
  return practiceRoutes(performanceSteps(part.steps, harmonicaShift.value))
}
const span = ref(4)
const currentAdvice = computed(() =>
  phrase(steps.value, recommended.value, bpm.value, breaths.value, span.value, {
    left: left.value,
    right: right.value,
  }),
)
const advice = computed(() => currentAdvice.value[current.value - left.value])
function breath(i: number) {
  const set = new Set(sheet.value?.breaths ?? [])
  if (set.has(i)) set.delete(i)
  else {
    if (continues(i) || steps.value[i]?.midi == null) return
    set.add(i)
  }
  void save({ breaths: [...set] }, tr('scorePractice.breathMarksSaved'))
}
async function refresh() {
  try {
    sheets.value = await list<Sheet>('sheet')
  } catch {
    problem.value = tr('scorePractice.myScoresIsUnavailableYouCan')
  }
}
const saved = computed(() => sheets.value.some((s) => s.id === sheet.value?.id))
const book = usePracticeHistory(
  sheet,
  computed(() => saved.value || !!work.value),
  take,
)
const reviewPlaying = ref(false)
function reviewPlayback(active: boolean) {
  reviewPlaying.value = active
  if (active) {
    stopNote()
    take.stopReplay()
  }
}
function discardEdits() {
  take.clear()
  recording.enabled = false
  editMark()
}
const root = ref<HTMLElement>()
const paper = ref<InstanceType<typeof ScorePaper>>()
const focused = defineModel<boolean>('focused', { required: true })
const singleLine = ref(false)
function toggleFocus() {
  if (tools.value) closePanel()
  if (judging.value || !steps.value.length) return
  if (!focused.value) {
    drawer.value = false
    singleLine.value = false
  }
  focused.value = !focused.value
  void nextTick(() => {
    if (!focused.value) root.value?.scrollIntoView({ block: 'start' })
    paper.value?.focus()
  })
}
const picking = ref(false)
const scoreSeconds = computed(() =>
  recording.scored && !recording.previousScore ? recording.seconds : 0,
)
const noteClip = computed(() =>
  picking.value || tools.value || drill.value ? undefined : judge.value?.noteClip,
)
const paperMarks = computed(() => {
  if (drill.value) return
  if (toolsView.value?.browsingHistory) return toolsView.value.historyFeedback
  return { feedback: feedback.value, errors: issues.value }
})
const canReplay = (index: number) => !!noteClip.value?.(index)
const first = ref<number>()
const readerProps = computed(() => ({
  steps: steps.value,
  current: current.value,
  left: picking.value ? 0 : left.value,
  right: picking.value ? steps.value.length - 1 : right.value,
  anchor: first.value,
  picking: picking.value,
  judging: judging.value,
  practicePreview: toolPreview.value,
  holdBeat: holdBeat.value,
  countdown: countdown.value,
  instrument: instrument.value,
  routes: instrument.value === 'harmonica' ? recommended.value : undefined,
  tonicOctave: tonicOctave.value,
  shift: shift.value,
  freeOctave: freeOctave.value,
  breaths: breaths.value,
  flags: flags.value,
  feedback: paperMarks.value?.feedback,
  errors: paperMarks.value?.errors,
  canReplay,
  replayingIndex: noteClip.value ? recording.replayIndex : null,
}))
watch(noteClip, take.stopNote)
const replayHint = ref('')
watch([() => judge.value?.reviewing, picking, recordArmed, () => recording.seconds], () => {
  replayHint.value = ''
})
const tempoBase = ref(80)
const full = computed(() => left.value === 0 && right.value === steps.value.length - 1)
const guidedRange = computed(() =>
  full.value || phraseNumber.value
    ? rangeTitle.value
    : rangeTitle.value + ' · ' + noteRangeLabel(left.value, right.value),
)
const guidedPace = computed(() => {
  if (guided.value?.source === 'bookmark') {
    const before = guided.value.before
    const active = currentSettings.value
    if (
      before.bpm === active.bpm &&
      before.loop === active.loop &&
      before.repeatCount === active.repeatCount &&
      before.restSeconds === active.restSeconds
    )
      return tr('scorePractice.useBookmarkSettings')
  }
  const target = Math.round(tempoBase.value * 0.75)
  return bpm.value === target ? tr('scorePractice.label75OfOriginalTempo') : ''
})
const bar = computed(() => barAt(steps.value, current.value))
const starter = catalog.find((c) => c.id === 'mozart')!
const leaveWarning = computed(() => {
  const warning = take.warning()
  if (warning) return warning
  if (sheet.value && draftChanged.value) return tr('scorePractice.thisScoreHasUnsavedBookmarksOr')
  return ''
})
function cancelPick() {
  picking.value = false
  first.value = undefined
}
function prepareLeave() {
  toolsView.value?.stopHistory()
  stopNote()
  if (judging.value) judge.value?.stop()
  take.stopReplay()
  if (recording.active) endTake()
}
function protectTake(action: () => void, keepSwitch = false) {
  if (recording.saving) return
  prepareLeave()
  const proceed = () => {
    take.clear()
    if (!keepSwitch) recording.enabled = false
    action()
  }
  if (take.warning()) pendingDiscard.value = proceed
  else proceed()
}
function discardTake() {
  const action = pendingDiscard.value
  pendingDiscard.value = undefined
  action?.()
}
function dismissTake() {
  const interrupted = recording.partial
  protectTake(() => {
    if (interrupted && guided.value) guided.value.stage = 'listen'
  }, true)
}
function selectRange() {
  closePanel()
  if (picking.value) return cancelPick()
  if (recording.active) endTake()
  guided.value = undefined
  pause()
  picking.value = true
}
function point(i: number) {
  if (tools.value) return toolsView.value?.point(i)
  if (judging.value) return
  if (drill.value) return seek(i)
  if (!picking.value) {
    // Only a direct activation on the main score should produce sound.
    // Keyboard navigation, bookmarks and moving the cursor still just seek.
    seek(i)
    const clip = noteClip.value?.(i)
    replayHint.value = ''
    if (clip) take.cueNote(clip)
    else if (judge.value?.reviewing && !scoreSeconds.value) {
      replayHint.value = recordArmed.value
        ? tr('scorePractice.noAudioFromThisTakeRecording')
        : tr('scorePractice.noAudioFromThisTakeTurn')
    } else if (noteClip.value) replayHint.value = tr('scorePractice.thisNoteFallsOutsideTheRecorded')
    return
  }
  if (first.value === undefined) {
    first.value = i
    return
  }
  retry(Math.min(i, first.value), Math.max(i, first.value))
}
function chooseBar(delta: -1 | 0 | 1) {
  const target = barAt(steps.value, current.value, delta)
  if (target) retry(target.left, target.right)
}
function revealTransport() {
  void nextTick(() => paper.value?.focus())
}
function preparePlayer() {
  tools.value = undefined
  cancelPick()
  drawer.value = false
  revealTransport()
}
// Keep one snapshot across repeated saves. Each revision maps the original
// practice position, even if a duration change split a note at a barline.
let editOrigin:
  | { position: PracticePosition; source: RangeSource; guide?: Guide; size: number }
  | undefined
function editCurrent() {
  if (!sheet.value || judging.value || savingMark.value || props.editing || drill.value) return
  protectTake(() => {
    const original = sheet.value
    if (!original) return
    closePanel()
    pause()
    cancelPick()
    try {
      const source = editComposition(original, saved.value, current.value)
      source.instrument = instrument.value === 'voice' ? 'piano' : instrument.value
      source.practice = instrument.value
      editOrigin = {
        position: practicePosition(),
        source: rangeSource.value,
        guide: guided.value,
        size: original.steps.length,
      }
      emit('editPractice', { fresh: false, source })
    } catch (e) {
      problem.value = e instanceof Error ? e.message : tr('scorePractice.couldnTOpenTheEditorThe')
    }
  })
}
function acceptEdit(revised: Sheet, revision?: ScoreRevision) {
  if (!editOrigin || !props.editing) return
  const { position, source, guide, size } = editOrigin
  const end = revised.steps.length - 1
  const map = (m: PracticePosition) => {
    const r = revision ? remapRange(m, revision) : { ...m }
    r.left = Math.min(end, r.left ?? 0)
    r.right =
      m.left === 0 && m.right === size - 1 ? end : Math.max(r.left, Math.min(end, r.right ?? end))
    r.position = Math.max(r.left, Math.min(r.right, r.position ?? r.left))
    return r
  }
  const copy = sheet.value?.id !== revised.id
  sheets.value = [revised, ...sheets.value.filter((s) => s.id !== revised.id)]
  sheet.value = revised
  steps.value = revised.steps
  name.value = revised.name
  tempoBase.value = revised.bpm
  parts.value = []
  feedback.value = {}
  issues.value = {}
  problem.value = ''
  restorePractice(map(position), source)
  if (guide) guided.value = { ...guide, stage: 'listen', before: map(guide.before) }
  notice.value = copy
    ? tr('scorePractice.savedACopyWithYourPractice')
    : tr('scorePractice.scoreUpdatedPracticeSettingsKept')
}
watch(
  () => props.editing,
  (editing) => {
    if (!editing && editOrigin) {
      editOrigin = undefined
      revealTransport()
      void nextTick(() => paper.value?.focus())
    }
  },
)
async function browseLibrary(catalog = graded.value) {
  if (drill.value) returnDrill()
  if (judging.value) judge.value?.stop()
  closePanel()
  focused.value = false
  pause()
  cancelPick()
  if (!catalog && (!sheets.value.some((s) => s.star) || (sheet.value && !sheet.value.star)))
    catalog = true
  if (catalog !== graded.value) filters.value = initialFilters()
  graded.value = catalog
  drawer.value = true
  await nextTick()
  root.value?.closest('main')?.scrollTo(0, 0)
  const selector = catalog ? '.score-library .search input' : '.my-scores'
  root.value?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
}
// Explicit command search opens the whole catalog, even when favorites exist.
async function openLibrary() {
  await ready
  filters.value = initialFilters()
  return browseLibrary(true)
}
function returnToScore() {
  if (!sheet.value) return
  drawer.value = false
  revealTransport()
}
const resumeMark = shallowRef<ReturnType<typeof readCheckpoint>>()
const pick = computed(() => sheets.value.find((s) => s.star) ?? sheets.value[0])
const featuredSheet = computed(() => sheet.value ?? resumeMark.value?.data ?? pick.value)
const featured = computed(() => {
  const target = featuredSheet.value
  if (target?.marks.length) {
    const count = target.marks.length
    const mark = target.marks[0]
    const bars = rangeLabel(mark.left, mark.right, target.steps)
    const customName = count === 1 && mark.name && !mark.name.endsWith(bars)
    return {
      label: customName ? mark.name : tr('scorePractice.practiceBookmark'),
      title: scoreTitle(target),
      detail:
        count === 1
          ? [customName ? bars : mark.name || bars, mark.bpm + ' BPM', practicePlan(mark)].join(' · ')
          : count + tr('scorePractice.bookmarksChooseAPassageToContinue'),
      action: tr('scorePractice.resumeSlowPractice'),
      markCount: count,
    }
  }
  const activeSheet = sheet.value ?? resumeMark.value?.data
  if (activeSheet) {
    const position = sheet.value ? current.value : resumeMark.value!.mark.position
    const tempo = sheet.value ? bpm.value : resumeMark.value!.mark.bpm
    return {
      label: sheets.value.some((s) => s.id === activeSheet.id)
        ? tr('scorePractice.practicing')
        : tr('scorePractice.previewing'),
      title: scoreTitle(activeSheet),
      detail: tr('scorePractice.resumeAt', {
        v0: activeSheet.steps[position].bar,
        v1: position + 1,
        v2: tempo,
      }),
      action: tr('scorePractice.backToScore'),
    }
  }
  const s = pick.value
  if (s)
    return {
      label: s.star ? tr('scorePractice.favoriteScore') : tr('navigation.library'),
      title: scoreTitle(s),
      detail: [categoryLabel(s.category), pitchRange(s), s.bpm + ' BPM'].filter(Boolean).join(' · '),
      action: tr('common.openScore'),
    }
  return {
    label: tr('scorePractice.starterExample'),
    title: uiLabel(starter.name),
    detail: tr('scorePractice.listenToTheGuideThenPractice'),
    action: tr('scorePractice.openStarterExample'),
  }
})
function openFeatured() {
  const target = featuredSheet.value
  if (!target?.marks.length) return openReader(true)
  chooseEdition(target)
  if (target.marks.length === 1) applyMark(target.marks[0], true)
  else openPanel('continue')
}
function openFullScore() {
  const target = featuredSheet.value
  if (!target) return
  chooseEdition(target)
  // Even an already open score may still be positioned at a previous bookmark.
  restorePractice(
    {
      left: 0,
      right: target.steps.length - 1,
      position: 0,
      bpm: practiceTempo(target.bpm),
      loop: true,
    },
    'cursor',
  )
  notice.value = ''
}
function restoreLoop(mark?: PracticePosition) {
  const prefs = readLoopPrefs(mark)
  repeatCount.value = prefs.repeatCount
  restSeconds.value = prefs.restSeconds
}
function practicePosition(): PracticePosition {
  return { ...selectedRange(), position: current.value }
}
// A temporary test of a draft must not replace the original practice
// checkpoint when the user explicitly goes back to the composer.
let returningToComposer = false
function leaveDesk() {
  if (returningToComposer) return
  if (!sheet.value) return
  workspace = {
    instrument: instrument.value,
    selection: copySelection && { time: sheet.value.time, tools: copySelection },
    preview: saved.value ? undefined : sheet.value,
    mark: { id: sheet.value.id, ...(drill.value ? guided.value!.before : practicePosition()) },
    source: drill.value ? guided.value!.source : rangeSource.value,
  }
}
const ready = refresh().then(() => {
  graded.value = !sheets.value.some((s) => s.star)
  libraryReady.value = true
  if (load || !workspace) return
  resumeMark.value = readCheckpoint(
    workspace.mark,
    workspace.preview ? [...sheets.value, workspace.preview] : sheets.value,
  )
  if (!resumeMark.value) workspace = undefined
})
let opening = 0
async function openReader(fromFeatured = false) {
  const ticket = ++opening
  const startLoad = load
  await ready
  if (ticket !== opening || startLoad !== load || onStand.value) return
  if (sheet.value) return returnToScore()
  const requested = props.requested
  const target = requested
    ? (sheets.value.find((s) => s.id === requested.id) ?? requested)
    : featuredSheet.value
  if (target && requested && props.compositionPractice) {
    // Explicitly practicing a draft takes priority over an older checkpoint
    // for this same library ID, which may describe a different revision.
    show(target, true)
    resumeMark.value = undefined
    const { left: l, right: r } = props.compositionPractice
    if (l !== undefined && r !== undefined && l <= r && target.steps[l] && target.steps[r]) retry(l, r)
  } else chooseEdition(target ?? edition(starter))
  // Only the first visit from the starter card opens the guide automatically.
  if (fromFeatured && !target) {
    try {
      if (preferences.getItem(starterKey)) return
      preferences.setItem(starterKey, 'seen')
    } catch {
      // The first exercise still works when preferences cannot be written.
    }
    beginPractice(true)
  }
}
watch(onStand, (reading) => {
  if (!reading) {
    // Returning to the same open document can bypass show().
    recording.enabled = false
    recordArmed.value = false
    headphones.value = false
  }
  if (reading !== props.reader) emit('reader', reading)
})
watch(
  () => props.reader,
  (reading) => {
    if (reading) void openReader()
    else {
      opening++
      if (onStand.value) void browseLibrary()
    }
  },
  { immediate: true },
)
defineExpose({
  audioBusy: computed(
    () =>
      playing.value ||
      preview.value ||
      loadingAudio.value ||
      hearing.value ||
      reviewPlaying.value ||
      judging.value ||
      judgeState.value.pending ||
      judgeState.value.running ||
      recording.pending ||
      recording.active ||
      recording.replaying,
  ),
  prepareLeave,
  acceptEdit,
  returnToComposer() {
    returningToComposer = true
  },
  openLibrary,
  openReader,
  browseLibrary,
  leaveWarning,
  discardEdits,
})
function show(data: Sheet, saved = false) {
  recordArmed.value = false
  headphones.value = false
  take.clear()
  recording.enabled = false
  guided.value = undefined
  closePanel()
  cancelPick()
  if (sheet.value && sheet.value.id !== data.id) {
    scoreEnabled.value = false
    if (useJudge.value) mode.value = 'beat'
  }
  restoreLoop()
  feedback.value = {}
  shift.value = 0
  freeOctave.value = false
  editMark()
  tempoBase.value = catalog.find((c) => 'edition-' + c.id === data.id)?.bpm ?? data.bpm
  playerError.value = ''
  issues.value = {}
  pause()
  detachTrack()
  name.value = data.name
  steps.value = data.steps
  bpm.value = practiceTempo(data.bpm)
  left.value = 0
  right.value = data.steps.length - 1
  rangeSource.value = 'cursor'
  loop.value = true
  sheet.value = data
  drawer.value = false
  problem.value = notice.value = ''
  if (saved) {
    parts.value = []
    load++
  }
  reset()
  void nextTick(() => {
    root.value?.scrollIntoView({ block: 'start' })
    if (onStand.value) paper.value?.focus()
  })
}
// Promoting a parallel part creates a fresh preview ID, but it is still
// the same arrangement. Keep its performance key when changing voices.
function showPart(next: Sheet) {
  if (tuning.value !== defaultTuning) tunings.set(next.id, tuning.value)
  show(next)
}
function switchTrack(n: number) {
  part.value = n
  showPart(sheetFromPart(filename.value, parts.value, n))
}

async function save(
  change: Partial<Sheet> = {},
  msg = tr('scorePractice.scoreSavedBookmarkTheSelectionTempo'),
) {
  if (!sheet.value) return
  problem.value = ''
  const data = { ...sheet.value, ...change }
  try {
    const previous = sheets.value.find((s) => s.id === data.id)
    if (previous) data.introduction = previous.introduction
    if (!(await putSheetIfCurrent(data, previous))) {
      problem.value = tr('scorePractice.scoreChangedReopenItAndTry')
      return
    }
    await refresh()
    if (sheet.value?.id === data.id) {
      sheet.value = data
      notice.value = msg
    }
    return sheet.value?.id === data.id
  } catch {
    if (sheet.value?.id === data.id) problem.value = tr('scorePractice.couldnTSaveCheckAvailableSpace')
  }
}
function selectedRange() {
  return {
    repeatCount: repeatCount.value,
    restSeconds: restSeconds.value,
    left: left.value,
    right: right.value,
    bpm: bpm.value,
    loop: loop.value,
  }
}
const currentSettings = computed(selectedRange)
const markSettings = computed(() => edited.value ?? currentSettings.value)
const currentBookmark = computed(() => {
  const settings = currentSettings.value
  return sheet.value?.marks.find((m) => {
    const { repeatCount, restSeconds } = readLoopPrefs(m)
    return (
      m.left === settings.left &&
      m.right === settings.right &&
      m.bpm === settings.bpm &&
      m.loop === settings.loop &&
      repeatCount === settings.repeatCount &&
      restSeconds === settings.restSeconds
    )
  })
})
const pieceTitle = computed(() => (sheet.value ? scoreTitle(sheet.value) : name.value))
const displayName = computed(
  () => pieceTitle.value.replace(/\.(musicxml|mxl|xml|midi?)$/i, '') || pieceTitle.value,
)
async function storeBookmark(mark: Mark, index?: number) {
  if (!sheet.value || savingMark.value) return
  const updated = sheet.value.marks.slice()
  updated[index ?? updated.length] = mark
  savingMark.value = true
  const ok = await save(
    { marks: updated },
    index === undefined
      ? tr('scorePractice.practiceBookmarkedClickTheBookmarkNext')
      : tr('scorePractice.bookmarkUpdatedPracticeSettingsKept'),
  )
  savingMark.value = false
  return ok
}
async function bookmark() {
  if (!sheet.value) return
  const original = edited.value
  const mark: Mark = {
    ...(original ?? selectedRange()),
    name: markName.value.trim() || original?.name || rangeTitle.value,
    memo: memo.value.trim() || undefined,
    difficult: difficult.value || undefined,
  }
  if (await storeBookmark(mark, editingMark.value)) editMark()
}
function savePractice() {
  if (currentBookmark.value || savingMark.value) return
  if (edited.value || draftChanged.value) return openPanel('selection', true)
  const prefix =
    guided.value && phraseNumber.value
      ? tr('practiceTools.phrase', { v0: phraseNumber.value }) + ' · '
      : ''
  void storeBookmark({ ...selectedRange(), name: prefix + rangeTitle.value })
}
async function removeMark(i: number) {
  if (!sheet.value || savingMark.value || edited.value) return
  savingMark.value = true
  await save(
    { marks: sheet.value.marks.filter((_, j) => j !== i) },
    tr('scorePractice.bookmarkDeleted'),
  )
  savingMark.value = false
  if (rangePanel.value === 'restore' && !sheet.value.marks.length) closePanel()
}
function restorePractice(m: PracticePosition, source: RangeSource) {
  guided.value = undefined
  cancelPick()
  left.value = m.left
  right.value = m.right
  rangeSource.value = source
  bpm.value = m.bpm
  loop.value = m.loop
  restoreLoop(m)
  playerError.value = ''
  seek(m.position)
  revealTransport()
}
function applyMark(m: Mark, slow = false) {
  restorePractice({ ...m, position: m.left }, 'bookmark')
  if (slow) return beginPractice()
  notice.value =
    tr('scorePractice.restoredTheSelectionTempoAndLoop') + m.name + tr('scorePractice.symbol')
}
function seek(i: number) {
  closePanel()
  if (recording.active) endTake()
  pause()
  if (guided.value?.stage === 'practice') guided.value.stage = 'ready'
  lap.value = 0
  resumePlay.value = false
  paper.value?.follow()
  beat.value = steps.value[Math.max(left.value, Math.min(i, right.value))].start
}
const otherScores = computed(() => sheet.value?.parts ?? [])
function switchPart(index: number) {
  const current = sheet.value
  const next = otherScores.value[index]
  if (!current || !next) return
  const track = parts.value.findIndex((p) => p.steps === next.steps)
  if (track >= 0) return protectTake(() => switchTrack(track))
  protectTake(() =>
    showPart({
      ...current,
      id: newId(),
      name: next.name,
      steps: next.steps,
      bpm: next.bpm,
      parts: [
        { name: current.name, steps: steps.value, bpm: current.bpm },
        ...otherScores.value.filter((_, i) => i !== index),
      ],
      marks: [],
      locks: {},
      breaths: [],
    }),
  )
}
async function deleteFromLibrary(target: Sheet) {
  if (!(await book.eraseLibrarySheet(target))) throw Error(tr('scorePractice.couldnTRemoveScore'))
  tunings.delete(target.id)
  // The library shares the reader's instance. Don't reopen a deleted search result as a preview.
  if (props.requested?.id === target.id) emit('clearRequest')
  if (workspace?.mark.id === target.id) workspace = undefined
  if (resumeMark.value?.data.id === target.id) resumeMark.value = undefined
  if (sheet.value?.id === target.id) {
    detachTrack()
    sheet.value = undefined
    steps.value = []
    parts.value = []
    name.value = ''
    notice.value = ''
  }
  try {
    await unlinkMusicSheet(target.id)
  } catch {
    // The score deletion has already committed in the separate score store.
    problem.value = tr('musicNav.unlinkFailure')
  }
  await refresh()
}
async function updateLibrary(changes: Sheet[], previous?: Sheet | null) {
  // A null snapshot expects an unsaved edition. Never overwrite a concurrent save.
  if (previous !== undefined) {
    if (changes.length !== 1 || !(await putSheetIfCurrent(changes[0], previous ?? undefined)))
      throw Error(tr('scorePractice.scoreChangedReopenItAndTry'))
  } else await saveGroup(changes, sheets.value)
  // Merge metadata only. A preview can have unsaved breath marks and an active loop.
  const active = changes.find((s) => s.id === sheet.value?.id)
  if (sheet.value && active) {
    sheet.value = {
      ...sheet.value,
      category: active.category,
      introduction: active.introduction,
      star: active.star,
      tags: active.tags,
      name: active.name,
      time: active.time,
    }
    name.value = active.name
  }
  await refresh()
  if (resumeMark.value) {
    const updated = sheets.value.find((s) => s.id === resumeMark.value?.data.id)
    if (updated) resumeMark.value = { data: updated, mark: resumeMark.value.mark }
  }
}
async function read(e: Event) {
  const el = e.target as HTMLInputElement
  const file = el.files?.[0]
  if (!file) return
  const ticket = ++load
  pause()
  problem.value = ''
  el.value = ''
  try {
    const parsed = await readScore(file)
    if (ticket !== load || judging.value) return
    filename.value = file.name
    parts.value = parsed
    filters.value = initialFilters()
    graded.value = true
    part.value = 0
    show(sheetFromPart(filename.value, parsed, 0))
  } catch (e) {
    if (ticket === load) {
      closePanel()
      problem.value = (e as Error).message
    }
  }
}

watch(instrument, (i) => {
  pause()
  stopNote()
  shift.value = 0
  freeOctave.value = false
  try {
    preferences.setItem(readingKey, storeInstrument(preferences.getItem(readingKey), i))
  } catch {
    notice.value = tr('scorePractice.couldnTSaveTheSelectedInstrument')
  }
})
watch(
  [mode, scoreEnabled],
  ([m]) => {
    if (recording.active && !guided.value) endTake()
    pause()
    playerError.value = ''
    lap.value = 0
    resumePlay.value = false
    rhythm.value.mode = playbackMode(m, rhythm.value.mode === 'challenge')
  },
  { flush: 'sync', immediate: true },
)
function standard() {
  mode.value = 'beat'
  scoreEnabled.value = true
}
function withoutMic() {
  recordArmed.value = false
  scoreEnabled.value = false
  mode.value = 'beat'
  revealTransport()
}
const scoreHint = computed(() => {
  if (drill.value || preparingDrill.value) return tr('scorePractice.drillsArenTScored')
  if (guided.value) return tr('scorePractice.switchToPlayAlongForScoring')
  if (mode.value === 'wait') return tr('scorePractice.noteByNoteChecksPitchWithout')
  if (mode.value === 'free') return tr('scorePractice.selectPlayAlongToEnableScoring')
  if (mode.value === 'ramp') return tr('scorePractice.speedTrainingAdjustsTempoAfterEach')
  if (useJudge.value) return tr('scorePractice.turnOffScoringAndRestorePlay')
  return tr('scorePractice.turnOnScoringAndTemporarilyMute')
})
function toggleScoring() {
  tools.value = undefined
  if (useJudge.value) {
    scoreEnabled.value = false
    return
  }
  // Keep the displayed phrase and tempo. Exiting
  // via freeReading() would restore the selection from before slow practice.
  if (guided.value) recordArmed.value = recording.enabled
  if (recording.active) endTake()
  guided.value = undefined
  standard()
  seek(left.value)
}
function gradingClock(clock: GradingClock) {
  if (judging.value) startClock('grading', clock)
}
const recordingSource = computed(() => ({
  id: sheet.value?.id ?? '',
  ...(harmonicaShift.value ? { harmonicaShift: harmonicaShift.value } : {}),
  title: name.value,
  range: guided.value ? guidedRange.value : rangeTitle.value,
  bpm: bpm.value,
  guided: !!guided.value,
}))
function startScoreTake(originMs: number, durationMs: number) {
  return take.startScore(recordingSource.value, originMs, durationMs)
}
function saveTake() {
  void take.save(saved.value ? sheet.value?.id : undefined)
}
const showInput = computed(
  () =>
    !drill.value &&
    !useJudge.value &&
    !preview.value &&
    !recording.seconds &&
    (guided.value
      ? guided.value.stage === 'practice'
      : (playing.value && !!timing.value) || recording.active),
)
function toggleInput() {
  if (guided.value && guided.value.stage !== 'practice') {
    recording.enabled = !recording.enabled
    return
  }
  if (!sheet.value || recording.pending || judging.value) return
  if (!showInput.value) {
    recordArmed.value = !recordArmed.value
    return
  }
  if (!playing.value) {
    if (recording.active) recording.paused = !recording.paused
    else recording.enabled = !recording.enabled
    return
  }
  if (player && timing.value) void take.toggleInput(player, recordingSource.value)
}
// Apply the same overrides when starting and when changing a live setting.
// A preview never plays clicks, and guided practice always counts in one bar.
function playbackSettings(demoOnly: boolean) {
  const settings = { ...rhythm.value }
  if (guided.value) {
    settings.mode = 'beat'
    settings.lead = 'bar'
  }
  settings.demoEnabled = demoOnly || (canMix.value && settings.demoEnabled)
  if (demoOnly) settings.audible = false
  return settings
}
function startClock(kind: 'follow' | 'preview' | 'grading', grading?: GradingClock) {
  take.stopReplay()
  const score = meter.value
  const position = kind === 'follow' ? Math.max(0, beat.value - score.start) : 0
  const settings = playbackSettings(kind === 'preview')
  const canPlayDemo = kind === 'preview' || (kind === 'follow' && canMix.value)
  if (kind === 'follow' && !resumePlay.value) firstBar = score.at(position, lap.value).bar
  const wantsMic = drill.value
    ? false
    : recording.active
      ? !recording.paused
      : guided.value
        ? recording.enabled
        : recordArmed.value
  const recordPass = kind === 'follow' && !!sheet.value && !recording.seconds && wantsMic
  if (recordPass && !guided.value) recordArmed.value = false
  if (grading) {
    settings.audible = !!grading.output
    settings.mode = 'beat'
  }
  playerError.value = ''
  preview.value = kind === 'preview'
  playing.value = kind === 'follow'
  loadingAudio.value = !!settings.demoEnabled
  const session = new ScorePlayer(
    {
      meter: score,
      rhythm: settings,
      bpm: bpm.value,
      loop: kind === 'follow' && loop.value,
      repeatCount: kind === 'follow' ? repeatCount.value : 0,
      restSeconds: kind === 'follow' ? restSeconds.value : 0,
      restRemaining: kind === 'follow' && resumePlay.value ? pausedRest : 0,
      position,
      lap: kind === 'follow' ? lap.value : 0,
      firstBar,
      originMs: grading?.origin,
      sharedOutput: grading?.output,
      recorder: recordPass ? take.start(recordingSource.value) : undefined,
      lead:
        kind === 'preview' || (kind === 'follow' && resumePlay.value)
          ? 0
          : leadLength(score, position, settings.lead),
      load: canPlayDemo
        ? (c, alive, voice) =>
            prepareDemo(
              c,
              sounding.value,
              left.value,
              right.value,
              props.a4,
              resolveTone(voice, instrument.value),
              recommended.value,
              alive,
            )
        : undefined,
    },
    {
      demoError:
        kind === 'follow'
          ? () => {
              rhythm.value.demoEnabled = false
              loadingAudio.value = false
              playerError.value = tr('scorePractice.guideFailedToLoadPracticeContinues')
            }
          : undefined,
      move(state) {
        loadingAudio.value = false
        timing.value = state
        if (grading) return
        recording.pending = false
        if (recording.active) take.progress()
        lap.value = state.lap
        beat.value = score.start + state.position
        sync()
      },
      finish() {
        // A grading clock only drives the metronome. The microphone can
        // still be delivering the last notes after playback has stopped.
        if (!grading && recording.active) take.finish()
        pause()
        resumePlay.value = false
        lap.value = 0
        if (!grading && (!guided.value || drill.value || !recording.partial))
          beat.value = kind === 'preview' ? score.start : score.start + score.length
        if (guided.value) guided.value.stage = kind === 'preview' ? 'ready' : 'done'
      },
      error(message) {
        if (!grading && recording.active) {
          take.finish(true)
          recording.error = ''
          recording.enabled = false
          if (guided.value) guided.value.stage = recording.seconds ? 'done' : 'listen'
        }
        pause()
        playerError.value =
          message ||
          (grading
            ? tr('scorePractice.headphoneClickInterruptedScoringContinues')
            : tr('scorePractice.playbackInterruptedCheckTheOutputDevice'))
      },
    },
  )
  player = session
  void session.start()
}
function demonstrate() {
  if (preview.value) return pause()
  if (recording.active) endTake()
  preparePlayer()
  reset()
  // An explicit audition should be audible even if the last guide was faded out.
  if (!rhythm.value.demoVolume) rhythm.value.demoVolume = defaultDemoVolume
  startClock('preview')
}
// A drill borrows the score player without replacing the take or starting a microphone.
function startDrill(request: DrillRequest) {
  if (toolsBlocked.value) return
  const previous = guided.value
  const before = practicePosition()
  const source = rangeSource.value
  playDrill(request, { before, source, stage: 'ready', starter: false }, previous)
}
function playDrill(request: DrillRequest, session: Guide, previous?: Guide) {
  const settings = request.settings
  const localSettings = {
    left: request.local.left,
    right: request.local.right,
    bpm: request.bpm,
    loop: settings.loop,
    ...readLoopPrefs(settings),
  }
  restorePractice({ ...localSettings, position: localSettings.left }, 'selection')
  notice.value = ''
  guided.value = {
    ...session,
    stage: 'ready',
    drill: { ...request, joined: false, previous, localSettings },
  }
  followPhrase()
}
// The original selection may be only a couple of notes. Confirm before
// extending a temporary practice beyond it, including during a series.
const extension = shallowRef<{ label: string; run: () => void }>()
watch([drill, playing, preview], () => {
  extension.value = undefined
})
function confirmRange(range: DrillRequest['local'], run: () => void) {
  const session = guided.value
  if (!session?.drill) return
  if (range.left < session.before.left || range.right > session.before.right) {
    extension.value = { label: rangeLabel(range.left, range.right), run }
  } else run()
}
function joinDrill(useOriginal = false) {
  const session = guided.value
  const d = session?.drill
  if (!session || !d) return
  const localSettings = d.joined ? d.localSettings : selectedRange()
  const range = d.joined
    ? localSettings
    : {
        ...d.whole,
        bpm: useOriginal ? session.before.bpm : bpm.value,
        loop: false,
        repeatCount: 0,
        restSeconds: 0,
      }
  const begin = () => {
    restorePractice({ ...range, position: range.left }, 'selection')
    guided.value = { ...session, stage: 'ready', drill: { ...d, localSettings, joined: !d.joined } }
    followPhrase()
  }
  if (d.joined) begin()
  else confirmRange(range, begin)
}
function nextDrill() {
  const session = guided.value
  const d = session?.drill,
    next = d?.next?.[0]
  if (!session || !d || !next) return
  const plan = planDrill(
    steps.value,
    next,
    { left: 0, right: steps.value.length - 1 },
    sections.value,
    false,
  )
  if (!plan) return
  const settings = 'name' in next ? next : undefined
  const index = practicePhraseIndex(sections.value, next.left)
  const title =
    settings?.name ?? (d.cumulative ? d.title : tr('practiceTools.phrase', { v0: index + 1 }))
  confirmRange(plan.local, () =>
    playDrill(
      {
        title,
        local: plan.local,
        target: plan.target,
        whole: plan.whole,
        bpm: settings?.bpm ?? bpm.value,
        settings: settings ?? (d.joined ? d.localSettings : selectedRange()),
        cumulative: d.cumulative,
        next: d.next?.slice(1),
      },
      session,
      d.previous,
    ),
  )
}
function returnDrill() {
  const session = guided.value
  if (!session?.drill) return
  take.stopReplay()
  pause()
  restorePractice(session.before, session.source)
  guided.value = session.drill.previous
  notice.value = ''
}
const savedDrill = computed(() => {
  const target = drill.value?.target
  return (
    target &&
    sheet.value?.marks.some((m) => m.difficult && m.left === target.left && m.right === target.right)
  )
})
function saveDrill() {
  const d = drill.value
  if (!d || savedDrill.value || savingMark.value) return
  const settings = d.joined ? d.localSettings : selectedRange()
  void storeBookmark({
    ...settings,
    left: d.target.left,
    right: d.target.right,
    name: d.title + ' · ' + rangeLabel(d.target.left, d.target.right),
    difficult: true,
  })
}
function beginPractice(starter = false) {
  if (!sheet.value || judging.value || picking.value) return
  const before = practicePosition()
  const source = rangeSource.value
  const part = source === 'cursor' ? sections.value[sectionIndex.value] : before
  if (!part || !steps.value.slice(part.left, part.right + 1).some((s) => s.midi !== null)) {
    playerError.value = tr('scorePractice.thisPassageHasOnlyRestsChoose')
    return
  }
  const settings =
    source === 'bookmark'
      ? before
      : {
          bpm: Math.min(before.bpm, practiceTempo(tempoBase.value * 0.75)),
          loop: true,
          repeatCount: 2,
          restSeconds: 0,
        }
  restorePractice(
    { ...settings, left: part.left, right: part.right, position: part.left },
    source === 'bookmark' ? 'bookmark' : 'selection',
  )
  notice.value = ''
  guided.value = { stage: 'listen', starter, before, source }
}
function movePhrase(direction: -1 | 1) {
  const session = guided.value
  const edge = direction < 0 ? startSection.value : endSection.value
  const part = sections.value[edge + direction]
  if (!session || preview.value || session.stage === 'practice' || edge < 0 || !part) return
  // Only change the current range. Keep the original bookmark and exit position intact.
  restorePractice({ ...selectedRange(), ...part, position: part.left }, 'selection')
  notice.value = ''
  guided.value = { ...session, stage: 'listen' }
}
function freeReading() {
  if (guided.value) restorePractice(guided.value.before, guided.value.source)
}
function endTake() {
  pause()
  if (recording.active) take.finish(true)
  if (guided.value?.stage === 'practice') guided.value.stage = recording.seconds ? 'done' : 'ready'
}
watch(guided, (session) => {
  if (!session) {
    prepareLeave()
    recording.enabled = false
  }
})
function followPhrase() {
  if (!guided.value) return
  recording.error = ''
  if (guided.value.stage !== 'practice') reset()
  guided.value.stage = 'practice'
  startClock('follow')
}
function toggle() {
  tools.value = undefined
  if (guided.value) {
    if (preview.value || playing.value) return pause()
    if (guided.value.stage === 'listen' && guided.value.starter) return demonstrate()
    if (!drill.value && guided.value.stage === 'done') return protectTake(followPhrase, true)
    return followPhrase()
  }
  if (useJudge.value) {
    if (judging.value || judgeState.value.pending) return judge.value?.stop()
    if (recording.saving) return
    pause()
    // Only scoring takes are replaceable. Ordinary recordings still need confirmation.
    if (recording.scored) return judge.value?.toggle()
    protectTake(() => judge.value?.toggle())
    return
  }
  if (playing.value) return pause()
  if (preview.value) pause()
  preparePlayer()
  if (free.value) {
    seek(current.value === right.value && loop.value ? left.value : current.value + 1)
    paper.value?.focus()
    return
  }
  if (beat.value >= to.value) reset()
  startClock('follow')
}
watch(
  () => rhythm.value.mode,
  (mode) => {
    pause()
    lap.value = 0
    resumePlay.value = false
    playerError.value = ''
    if (!document.activeElement?.closest('.beat-settings')) paper.value?.focus()
    if (mode === 'challenge') {
      rhythm.value.audible = true
      if (!rhythm.value.volume) rhythm.value.volume = defaultClickVolume
    }
  },
)
watch(
  [bpm, loop, rhythm, repeatCount, restSeconds],
  () => {
    if (playing.value || preview.value) {
      player?.update(
        bpm.value,
        playing.value && loop.value,
        playbackSettings(preview.value),
        repeatCount.value,
        restSeconds.value,
      )
    }
  },
  { deep: true },
)
watch(
  rhythm,
  (settings) => {
    try {
      preferences.setItem(rhythmKey, JSON.stringify(settings))
    } catch {
      notice.value = tr('scorePractice.couldnTSaveTheClickSettings')
    }
  },
  { deep: true },
)
watch(
  [left, right],
  () => {
    guided.value = undefined
    rangeSource.value = 'selection'
    reset()
  },
  { flush: 'sync' },
)
watch([loop, repeatCount, restSeconds], () => {
  if (!playing.value) {
    lap.value = 0
    pausedRest = 0
  }
})
// Transport and range controls keep their places when a different player takes over.
const preparingDrill = computed(
  () => !!tools.value && !!toolsView.value?.preparing && !!toolsView.value.practice,
)
watch(preparingDrill, (active) => {
  if (!active) toolsCollapsed.value = false
})
const transportSpeed = computed({
  get: () => (preparingDrill.value && toolsView.value ? toolsView.value.speed : bpm.value),
  set: (value: number) => {
    if (preparingDrill.value && toolsView.value) toolsView.value.speed = value
    else bpm.value = value
  },
})
const rangeLocked = computed(
  () =>
    !!tools.value ||
    !!drill.value ||
    playing.value ||
    preview.value ||
    judging.value ||
    recording.pending ||
    recording.saving ||
    judgeState.value.pending ||
    picking.value,
)
const phraseLocked = computed(() => rangeLocked.value || guided.value?.stage === 'practice')
function stepPhrase(direction: -1 | 1) {
  if (phraseLocked.value) return
  if (guided.value) protectTake(() => movePhrase(direction), guided.value.stage !== 'done')
  else choosePhrase(direction)
}
const startDisabled = computed(
  () =>
    recording.saving ||
    (!preparingDrill.value && (toolsView.value?.preparing || toolsView.value?.browsingHistory)) ||
    (!preparingDrill.value &&
      useJudge.value &&
      !judgeState.value.ready &&
      !judging.value &&
      !judgeState.value.pending),
)
function activateTransport() {
  if (picking.value || startDisabled.value) return
  if (preparingDrill.value) toolsView.value?.start()
  else toggle()
}
const actionLabel = computed(() => {
  if (preparingDrill.value) return tr('scorePractice.startDrill')
  const g = guided.value
  if (!g)
    return resumePlay.value && !playing.value && !useJudge.value && !preview.value && !recording.pending
      ? tr('scorePractice.resume')
      : undefined
  if (recording.pending) return tr('app.cancelConnection')
  if (preview.value) return tr('scorePractice.stopGuide')
  if (playing.value) return g.drill ? tr('scorePractice.pause') : tr('scorePractice.pause2')
  if (g.stage === 'done') return tr('scorePractice.tryAgain')
  if (g.drill) return g.stage === 'practice' ? tr('scorePractice.resume') : tr('scorePractice.start')
  if (g.stage === 'practice') return tr('scorePractice.resumeSlowPractice')
  if (g.stage === 'ready') return tr('scorePractice.startSlow')
  if (!g.starter) return tr('scorePractice.playAlong')
  return phraseNumber.value === 1
    ? tr('scorePractice.hearFirstPhrase')
    : phraseNumber.value
      ? tr('scorePractice.hearPhrase')
      : tr('scorePractice.hearSelection')
})
const demoLabel = computed(() => {
  if (preparingDrill.value)
    return hearing.value ? tr('composer.stopPreview') : tr('scorePractice.previewClip')
  if (!guided.value) return undefined
  if (drill.value) return tr('scorePractice.hearGuide')
  if (guided.value.stage === 'ready') return tr('earTraining.listenAgain')
  if (guided.value.starter || guided.value.stage !== 'listen')
    return tr('scorePractice.previewSelectionWithGuide')
  return phraseNumber.value ? tr('scorePractice.hearPhrase') : tr('scorePractice.hearSelection')
})
function finishRound() {
  if (judging.value || judgeState.value.pending) return judge.value?.stop()
  if (recording.active || guided.value) endTake()
  reset()
}
const mutedOutput = computed(() => {
  if (picking.value || tools.value || recording.error || replayHint.value) return
  if (preview.value) return rhythm.value.demoVolume === 0 ? 'demo' : undefined
  if (free.value || useJudge.value || drill.value) return
  if (canMix.value && rhythm.value.demoEnabled)
    return rhythm.value.demoVolume === 0 ? 'demo' : undefined
  if (canMix.value && backingEnabled.value) return
  if (!rhythm.value.audible || !rhythm.value.volume) return 'beat'
})
function restoreSound() {
  if (mutedOutput.value === 'demo') rhythm.value.demoVolume = defaultDemoVolume
  else {
    if (!rhythm.value.volume) rhythm.value.volume = defaultClickVolume
    rhythm.value.audible = true
  }
  revealTransport()
}
const resultText = computed(() => {
  if (recording.replaying) return tr('scorePractice.playing')
  if (recording.seconds) return recording.seconds.toFixed(1) + tr('captureStudio.s')
  return tr('practiceHistory.current2')
})
function hidden() {
  if (document.hidden) {
    stopNote()
    if (judging.value) judge.value?.stop()
    pause()
  }
}
function readerKeys(e: KeyboardEvent) {
  if (props.editing || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]'))
    return
  if (e.key === 'Escape') {
    if (tools.value) closeTools()
    else if (picking.value) cancelPick()
    else if (take.stopReplay()) return
    else if (playing.value || preview.value) pause()
    else if (judging.value) return
    else if (drill.value && !e.repeat) returnDrill()
    else if (focused.value && !e.repeat) toggleFocus()
    return
  }
  if (drawer.value) {
    if (e.key !== 'ArrowDown' || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.keyCode === 229)
      return
    const from = e.target as HTMLElement
    if (
      from !== document.body &&
      !from.matches?.('main h1, .collections button, .repertoire .search input, .view-mode button')
    )
      return
    const first = root.value?.querySelector<HTMLButtonElement>('[data-score-entry]:enabled')
    if (first) {
      e.preventDefault()
      first.focus()
    }
    return
  }
  if (!onStand.value || e.metaKey || e.altKey || e.ctrlKey) return
  const target = e.target as HTMLElement
  if (
    target.isContentEditable ||
    target.closest?.('input,select,textarea,[role=textbox],[role=slider]')
  )
    return
  if (!focused.value && target !== document.body && !target.closest?.('.session,.score-head,.reader'))
    return
  if (
    e.code === 'Space' &&
    !target.closest?.('button,summary,a,.choices,.controls-pop,.beat-settings')
  ) {
    e.preventDefault()
    if (!e.repeat) {
      if (recording.replaying) take.stopReplay()
      else activateTransport()
    }
    return
  }
  if (judging.value || judgeState.value.pending) return
  if (e.key === 'PageDown' || e.key === 'PageUp') paper.value?.turn(e.key === 'PageDown' ? 1 : -1)
  else if (e.key.toLowerCase() === 'r' && !e.shiftKey && showInput.value && playing.value) {
    if (!e.repeat && !recording.pending) toggleInput()
  } else if (e.key.toLowerCase() === 'f' && !e.repeat) toggleFocus()
  else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')
    paper.value?.changeZoom(e.key === '0' ? 0 : e.key === '-' ? -1 : 1)
  else if (picking.value || tools.value) return
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    seek(current.value + (e.key === 'ArrowRight' ? 1 : -1))
  else return
  e.preventDefault()
}
window.addEventListener('keydown', readerKeys)
document.addEventListener('visibilitychange', hidden)
onBeforeUnmount(() => {
  load++
  leaveDesk()
  window.removeEventListener('keydown', readerKeys)
  detachTrack()
  pause()
  take.clear()
  document.removeEventListener('visibilitychange', hidden)
})
</script>
<template>
  <section
    ref="root"
    class="score"
    :class="{ panel: !drawer, lesson: !drawer, browsing: drawer, focused, 'on-stand': onStand }"
  >
    <div
      v-if="!drawer"
      :inert="judging"
      class="score-head"
      :class="{ loaded: onStand }"
      :data-tauri-drag-region="onStand ? 'deep' : undefined"
    >
      <slot v-if="onStand && !focused" name="navigation" />
      <button
        v-if="onStand"
        class="back-library"
        :aria-label="tr('scorePractice.myScores')"
        :title="tr('scorePractice.backToMyScores')"
        @click="protectTake(() => browseLibrary())"
      >
        <ArrowLeft :size="16" /><span>{{ tr('scorePractice.myScores') }}</span>
      </button>
      <button
        v-if="onStand && compositionPractice && sheet && requested?.id === sheet.id"
        class="tool-button back-to-compose"
        :aria-label="tr('scorePractice.backToEditing')"
        :title="tr('scorePractice.backToEditor')"
        :disabled="toolsBlocked"
        @click="resumeEditor(sheet)"
      >
        <ArrowLeft :size="15" /><span>{{ tr('scorePractice.backToEditing') }}</span>
      </button>
      <div class="score-title">
        <h2 :title="pieceTitle" :aria-label="displayName">
          <button
            ref="titleButton"
            :aria-label="tr('scorePractice.viewPieceDetails') + displayName"
            aria-haspopup="dialog"
            :disabled="toolsBlocked"
            @click="showSongInfo"
          >
            <span>{{ displayName }}</span><Info :size="15" />
          </button>
        </h2>
        <small
          v-if="onStand && !saved"
          class="preview-notice"
          :title="tr('scorePractice.temporaryPreviewClosingDiscardsItSave')"
          >{{ tr('scorePractice.temporaryPreview') }}</small
        >
        <small v-else-if="notice && !judging && !rangePanel" :title="notice" role="status">{{
          notice
        }}</small>
      </div>
      <template v-if="onStand">
        <select
          :disabled="!!drill"
          v-model="instrument"
          class="object-picker"
          :aria-label="tr('scorePractice.instrument')"
          :title="tr('scorePractice.theInstrumentSetsTheScoreHints')"
        >
          <option v-for="(title, id) in instruments" :key="id" :value="id">{{ title }}</option>
        </select>
        <HarmonicaKeyPicker
          v-if="instrument === 'harmonica'"
          v-model="tuning"
          :disabled="toolsBlocked"
          :tonic="harpKey"
        />
        <div class="practice-mode" :inert="judgeState.pending || picking">
          <span v-if="guided" class="mode-name"
            ><Repeat2 :size="15" />{{
              drill ? tr('practiceTools.targetedPractice') : tr('scorePractice.slowPhrases')
            }}</span
          >
          <select v-else :aria-label="tr('scorePractice.practiceMode')" v-model="mode">
            <option v-for="(title, key) in practiceModes" :value="key" :key="key">
              {{ uiLabel(title) }}
            </option>
          </select>
        </div>
        <button
          class="tool-button edit-score"
          :aria-label="tr('scoreLibrary.editScore2')"
          :title="tr('scorePractice.editScoreFromTheCurrentNote')"
          :disabled="!!drill || savingMark || picking || toolsBlocked"
          @click="editCurrent"
        >
          <PencilLine :size="16" />
        </button>
        <button
          v-if="sheet"
          class="tool-button favorite"
          :aria-label="
            sheet.star
              ? tr('scoreLibrary.unfavorite2')
              : saved
                ? tr('scorePractice.favoriteScore')
                : tr('scorePractice.saveFavorite')
          "
          :title="
            sheet.star
              ? tr('scoreLibrary.unfavorite2')
              : saved
                ? tr('scorePractice.favoriteScore')
                : tr('scorePractice.saveToMyScoresAndAdd')
          "
          :aria-pressed="sheet.star"
          :disabled="!!drill || savingMark || picking"
          @click="
            save(
              { star: !sheet.star },
              sheet.star
                ? tr('scorePractice.removedFromFavorites')
                : tr('scorePractice.addedToFavorites'),
            )
          "
        >
          <Star :size="17" :fill="sheet.star ? 'currentColor' : 'none'" />
        </button>
        <div class="bookmark-actions" role="group" :aria-label="tr('scorePractice.scoreBookmarks')">
          <button
            class="store"
            :aria-label="
              !saved
                ? tr('common.saveScore')
                : currentBookmark
                  ? tr('scorePractice.bookmarked')
                  : tr('scorePractice.saveThisPractice')
            "
            :disabled="savingMark || picking || !!drill || (saved && !!currentBookmark)"
            :title="
              !saved
                ? tr('scorePractice.saveOriginalToMyScores')
                : currentBookmark
                  ? tr('scorePractice.bookmarked')
                  : tr('scorePractice.bookmarkSettings', { v0: rangeTitle, v1: bpm })
            "
            @click="saved ? savePractice() : save()"
          >
            <Bookmark :size="15" :fill="currentBookmark ? 'currentColor' : 'none'" />
            <span>{{
              !saved
                ? tr('common.saveScore')
                : currentBookmark
                  ? tr('scorePractice.saved')
                  : tr('scorePractice.bookmark2')
            }}</span>
          </button>
          <StandPopover
            below
            :label="tr('scorePractice.bookmarkMenu')"
            :disabled="!!drill || picking"
            :title="tr('scorePractice.restoreOrManageBookmarks')"
          >
            <template #button><ChevronDown :size="14" /></template>
            <button v-if="!saved" :disabled="savingMark" @click="savePractice">
              {{ tr('scorePractice.saveThisPractice') }}
            </button>
            <button :disabled="!sheet?.marks.length" @click="openPanel('restore')">
              {{ tr('scorePractice.resumeFromBookmark') }}
            </button>
            <button @click="openPanel('selection', true)">
              {{ tr('scorePractice.selectionBookmarks') }}
            </button>
          </StandPopover>
        </div>
        <button
          class="tool-button"
          :title="tr('scorePractice.singWithThisScore')"
          :aria-label="tr('scorePractice.singWithThisScore')"
          :disabled="toolsBlocked"
          @click="sing"
        >
          <MicVocal :size="17" />
        </button>
        <button
          class="tool-button"
          ref="toolsButton"
          :title="tr('scorePractice.practiceToolsDrillsSectionsInstrumentsBacking')"
          :aria-label="tr('practiceTools.practiceTools')"
          :aria-expanded="!!tools && !toolsCollapsed"
          :disabled="toolsBlocked"
          @click="toggleTools"
        >
          <SlidersHorizontal :size="16" /><span>{{ tr('commandCenter.tools') }}</span>
        </button>
      </template>
      <button
        v-if="onStand"
        class="focus-toggle"
        @click="toggleFocus"
        :aria-keyshortcuts="focused ? 'Escape' : singleLine ? undefined : 'F'"
        :title="
          focused ? tr('scorePractice.exitFocusEsc') : tr('scorePractice.hideSidebarAndScoreToolsFor')
        "
      >
        <Minimize2 v-if="focused" :size="16" /><Maximize2 v-else :size="16" />{{
          focused ? tr('scorePractice.exitFocus') : tr('scorePractice.focus')
        }}<kbd aria-hidden="true" v-if="focused || !singleLine">{{ focused ? 'Esc' : 'F' }}</kbd>
      </button>
    </div>

    <LeaveDialog
      v-if="pendingDiscard"
      :warning="take.warning()"
      :discard-label="tr('scorePractice.discardAudioAndContinue')"
      @stay="pendingDiscard = undefined"
      @discard="discardTake"
    />
    <p v-if="problem && !onStand" class="feedback" role="alert">{{ problem }}</p>
    <ScoreLibrary
      v-if="drawer && libraryReady"
      :tunings="tunings"
      :top-d="topD"
      v-model:graded="graded"
      v-model:filters="filters"
      :sheets="sheets"
      :featured="{ ...featured, star: featuredSheet?.star }"
      :save-sheets="updateLibrary"
      :delete-sheet="deleteFromLibrary"
      @resume-draft="emit('compose', { fresh: false, resumeId: $event })"
      @edit="editInCreator"
      @create="emit('compose', { fresh: true, initialMode: $event })"
      @compose="previewCopy"
      @read="read"
      @open="chooseEdition"
      @music="emit('music', $event)"
      @bookmarks="openBookmarks"
      @resume="openFeatured"
      @open-full="openFullScore"
    />
    <CompositionSource
      v-if="composeSource"
      :sheet="composeSource.sheet"
      :selection="composeSource.selection"
      :edit-error="composeSource.editError"
      :practice="onStand"
      @close="composeSource = undefined"
      @edit="editSource"
      @create="createComposition"
    />

    <template v-if="steps.length">
      <div v-show="onStand" class="session">
        <div
          class="stand"
          :class="{ 'paper-mode': !singleLine, 'awaiting-entry': awaitingEntry, 'with-mini': showMini }"
        >
          <div v-if="(playerError || problem) && !rangePanel" class="player-alert" role="alert">
            {{ playerError || problem }}
            <button
              class="link"
              :aria-label="tr('scorePractice.dismissPracticeTips')"
              @click="problem = playerError = ''"
            >
              <X :size="16" />
            </button>
          </div>
          <ScorePaper
            v-if="!singleLine"
            ref="paper"
            :key="sheet?.id"
            v-bind="readerProps"
            v-model:show-mini="showMini"
            :running="playing || preview || judging"
            @range="paperRange"
            @legacy="singleLine = true"
            @seek="point"
          />
          <div v-else class="single-reader">
            <StaffView
              single-reader
              v-bind="readerProps"
              v-model:show-mini="showMini"
              @multi="singleLine = false"
              @range="paperRange"
              @seek="point"
            />
          </div>
          <progress
            ref="progress"
            style="width: 100%"
            :max="to - from"
            :aria-label="tr('scorePractice.practiceProgress')"
          ></progress>
          <template v-if="showMini">
            <MiniPiano v-if="instrument === 'piano'" :step="active" :preparing="awaitingEntry" />
            <MiniHarmonica
              v-else-if="instrument === 'harmonica'"
              :step="sounding[current]"
              :reed="recommended[current]"
              :preparing="awaitingEntry"
            />
            <MiniGuitar v-else-if="instrument === 'guitar'" :step="active" :preparing="awaitingEntry" />
          </template>
        </div>
        <PracticeTools
          v-if="tools && sheet && onStand"
          v-show="!toolsCollapsed"
          @collapse="
            toolsCollapsed = true;
            revealTransport()
          "
          ref="toolsView"
          :key="tools.id"
          :book="book"
          :top-d="topD"
          @store-sheet="save()"
          @compose="previewCopy(sheet, $event)"
          @review-playing="reviewPlayback"
          :initial="tools.tab"
          :selection="tools.selection"
          :review="tools.review"
          :sheet="sheet"
          :original="tempoBase"
          :bpm="bpm"
          :current="current"
          :left="left"
          :right="right"
          :explicit="rangeSource !== 'cursor'"
          :bookmark="rangeSource === 'bookmark' ? currentSettings : undefined"
          :hearing="hearing"
          :audio-error="noteError"
          @listen="listenToDrill"
          @stop="stopNote"
          :instrument="instrument"
          :routes="recommended"
          :sections="sections"
          :breaths="breaths"
          :assessment="judge?.assessment"
          :warning="tr('scorePractice.rangeWarning', { v0: topD ? 'D7' : 'C♯7', v1: rangeAdvice })"
          :shift="instrument === 'harmonica' ? harmonicaShift : shift"
          :free-octave="freeOctave"
          v-model:span="span"
          @close="closeTools"
          @start="startDrill"
          @breath="breath"
          @record="record"
          @atlas="atlas"
        >
          <PracticeBacking
            :tonic-octave="tonicOctave"
            :transposed="instrument === 'harmonica' && harpKey.transpose % 12 !== 0"
            :routes-for="backingRoutes"
            :track-name="trackName"
            v-model:track-tempo="trackTempo"
            v-model:offset-seconds="offsetSeconds"
            :parts="parts"
            :part="part"
            :other-scores="otherScores"
            :steps="steps"
            :read-beat="readBeat"
            :bpm="bpm"
            :instrument="instrument"
            :can-sync="canMix"
            :enabled="backingEnabled"
            @attach="attachTrack"
            @detach="
              pause();
              detachTrack()
            "
            @part="(i) => protectTake(() => switchTrack(i))"
            @switch-part="switchPart"
            @seek="seek"
            @record="record"
          />
        </PracticeTools>
        <section
          class="practice-area"
          :class="{ 'phrase-practice': guided }"
          :aria-label="
            drill
              ? tr('practiceTools.targetedPractice')
              : guided
                ? guided.starter
                  ? tr('scorePractice.gettingStarted')
                  : tr('scorePractice.slowPhrases')
                : tr('scorePractice.playbackControls')
          "
        >
          <div class="feedback-slot">
            <button
              v-if="mutedOutput"
              class="restore-sound"
              @click="restoreSound"
              :title="
                mutedOutput === 'demo'
                  ? tr('scorePractice.guideVolumeIsZeroClickTo')
                  : tr('scorePractice.visualBeatsOnlyClickToEnable')
              "
            >
              <VolumeX :size="15" />{{
                mutedOutput === 'demo'
                  ? tr('scorePractice.unmuteGuide')
                  : tr('scoreMetronome.enableClick')
              }}
            </button>
            <span v-if="recording.error && !judge?.dialogOpen" class="pick-hint" role="alert">
              <span :title="recording.error">{{ recording.error }}</span>
              <button
                class="link"
                :aria-label="tr('scorePractice.dismissRecordingTip')"
                @click="recording.error = ''"
              >
                <X :size="16" />
              </button>
            </span>
            <span v-else-if="replayHint" class="pick-hint" role="status">
              <span :title="replayHint">{{ replayHint }}</span>
              <button
                class="link"
                :aria-label="tr('scorePractice.dismissPlaybackTip')"
                @click="replayHint = ''"
              >
                <X :size="16" />
              </button>
            </span>
            <span role="status" v-else-if="picking" class="pick-hint"
              >{{
                first === undefined
                  ? tr('scorePractice.clickTheStartAndEndOr')
                  : tr('scorePractice.startAtNote') + (first + 1) + tr('scorePractice.chooseTheEnd')
              }}
            </span>
            <span v-else-if="preparingDrill && toolsView?.practice" class="pick-hint" role="status">
              <span>{{
                tr('scorePractice.noMicOneBarCountIn', {
                  v0: rangeLabel(toolsView.practice.left, toolsView.practice.right),
                })
              }}</span>
              <button v-if="toolsCollapsed" class="link" @click="toggleTools">
                {{ tr('scorePractice.showTools') }}
              </button>
            </span>
            <div
              class="cursor"
              :class="{ 'harp-hold': instrument === 'harmonica' && holdText && !challenge }"
              v-else-if="!guided && !useJudge"
            >
              <div>
                <small
                  class="beat-label"
                  :data-phase="
                    beforeFirstTick ? 'ready' : starting ? 'lead' : silent ? 'quiet' : 'normal'
                  "
                >
                  <template v-if="resting">{{
                    tr('scorePractice.restSTake', { v0: resting, v1: lap + 1 })
                  }}</template>
                  <template v-else-if="loadingAudio">{{ tr('scorePractice.preparingGuide') }}</template>
                  <template v-else-if="beforeFirstTick">{{
                    tr('scorePractice.preparingCountIn')
                  }}</template>
                  <template v-else-if="starting">{{
                    tr('scorePractice.countInBeatsLeft', { v0: starting })
                  }}</template>
                  <template v-else>{{
                    tr('scorePractice.barBeat', { v0: active.bar, v1: pulse.beat })
                  }}</template>
                </small>
                <div
                  class="pulses"
                  :aria-label="pulse.beats + '/' + 4 / pulse.unit + tr('composer.beats')"
                  :class="{ quiet: silent }"
                >
                  <template v-if="pulse.beats <= 12">
                    <i
                      v-for="n in pulse.beats"
                      :key="n"
                      :class="{ down: n === 1, lit: n === pulseLit }"
                      :data-accent="n === pulseLit ? pulse.accent : undefined"
                    ></i>
                  </template>
                  <span v-else>{{ pulse.beat }}/{{ pulse.beats }}</span>
                </div>
                <button
                  class="note-detail"
                  :title="drill ? undefined : tr('scorePractice.viewNoteDetails')"
                  :disabled="judging || !!drill"
                  @click="openPanel('selection')"
                >
                  <b>{{ shortName(current) }}</b>
                  <span class="note-length">{{ holdLength }} ♩</span>
                </button>
                <span v-if="holdText" class="hold">{{ holdText }}</span>
              </div>
              <button
                v-if="rangeWarning"
                class="range-warning"
                :title="tr('scorePractice.viewHarmonicaRangeAndTranspositionTips')"
                :disabled="toolsBlocked"
                @click="openTools('instrument')"
              >
                {{ rangeWarning }}
              </button>
              <span v-else-if="guide(current)" class="finger-guide" :title="guide(current)">{{
                guide(current)
              }}</span>
              <span v-if="challenge" class="challenge" :class="{ silent: silent }">{{
                playing && !starting && clockReady
                  ? (!rhythm.audible || rhythm.volume === 0
                      ? tr('scorePractice.muted')
                      : silent
                        ? tr('scorePractice.silent')
                        : tr('scorePractice.on')) +
                    (((pulse.bar - firstBar) % 2) + 1) +
                    '/2'
                  : tr('scorePractice.twoBarsOnTwoBarsOff')
              }}</span>
              <span v-else-if="instrument === 'harmonica' && advice" class="advice" :title="advice">{{
                advice
              }}</span>
              <span v-else-if="instrument === 'voice' && breaths.includes(current)" class="advice">{{
                tr('scorePractice.breathe')
              }}</span>
              <span v-else-if="free && !preview" class="advice">{{ tr('scorePractice.notes') }}</span>
              <span
                v-if="following !== undefined"
                class="up-next"
                :title="guide(following) || undefined"
                >{{ tr('scorePractice.next') }} <b>{{ upcoming(following) }}</b></span
              >
              <span v-else class="up-next">{{ tr('scorePractice.end') }}</span>
            </div>
            <div
              v-show="
                judge?.dialogOpen ||
                (useJudge && !preparingDrill && !picking && !replayHint && !recording.error)
              "
              class="judge-host"
            >
              <ScoreJudge
                ref="judge"
                :book="book"
                @history="openTools('history')"
                @store-sheet="save()"
                :top-d="topD"
                :original-bpm="tempoBase"
                :meter-label="meterLabel"
                :lead-beats="countIn"
                :record="useJudge && controls.scored && recordArmed ? startScoreTake : undefined"
                :recorded-seconds="preview ? 0 : scoreSeconds"
                :playing-index="recording.replayIndex"
                @excerpt="take.replay"
                @close-report="take.stopReplay"
                @clock="gradingClock"
                :enabled="useJudge"
                :drilling="!!drill"
                @practice="openTools('focus', true)"
                :instrument="instrument"
                :harmonica-shift="harmonicaShift"
                :mode="gradingMode(mode)"
                @state="judgeState = $event"
                @shift="shift = $event"
                @free-octave="freeOctave = $event"
                @feedback="feedback = $event"
                @standard="standard"
                @without-mic="withoutMic"
                :headphones="headphones && rhythm.volume > 0"
                :inert="picking"
                :key="sheet.id"
                :current-index="current"
                v-if="sheet"
                :sheet="sheet"
                :a4="a4"
                :bpm="bpm"
                :tolerance="tolerance"
                :left="left"
                :right="right"
                @speed="bpm = $event"
                @active="setJudging"
                @position="beat = $event"
                @retry="retry"
                @errors="issues = $event"
              >
                <template #recording v-if="scoreSeconds">
                  <TakeControls
                    :recording="recording"
                    :disabled="playing || preview"
                    report
                    @replay="take.replay"
                    @save="saveTake"
                  />
                  <p v-if="recording.error" class="feedback" role="alert">{{ recording.error }}</p>
                </template>
              </ScoreJudge>
            </div>
            <template v-if="guided && drill && !recording.error">
              <div class="phrase-context drill-context">
                <b :title="drill.title" :class="{ completed: guided.stage === 'done' }">{{
                  guided.stage === 'done'
                    ? loop
                      ? tr('scorePractice.played') + repeatCount + tr('phrasePractice.passes')
                      : tr('scorePractice.playedOnce')
                    : drill.joined
                      ? tr('scorePractice.rejoinPhrase')
                      : drill.title
                }}</b>
                <span
                  >{{ rangeTitle }} ·
                  {{ drill.joined ? tr('scorePractice.oneTake') : practicePlan(currentSettings) }}</span
                >
                <button class="link" :disabled="savingMark || savedDrill" @click="saveDrill">
                  <Bookmark :size="14" />{{
                    savedDrill ? tr('scorePractice.flagged') : tr('scorePractice.flagSpot')
                  }}
                </button>
              </div>
              <div class="drill-buttons" v-if="extension">
                <span role="alert">{{
                  tr('scorePractice.includesNotesOutsideTheOriginalSelection', { v0: extension.label })
                }}</span>
                <button @click="extension.run()">{{ tr('scorePractice.confirmPractice') }}</button>
                <button @click="extension = undefined">{{ tr('common.cancel') }}</button>
              </div>
              <div class="drill-buttons" v-else>
                <button :disabled="playing || preview" @click="joinDrill()">
                  {{
                    drill.joined
                      ? tr('scorePractice.retryDrill')
                      : tr('scorePractice.rejoinTheFullPhraseOnce')
                  }}
                </button>
                <button
                  v-if="!drill.joined && guided.before.bpm !== bpm && !playing && !preview"
                  :title="
                    tr('scorePractice.rejoinThePhraseOnceAtThe') +
                    guided.before.bpm +
                    tr('scorePractice.bpm')
                  "
                  :aria-label="tr('scorePractice.tryOldTempo')"
                  @click="joinDrill(true)"
                >
                  {{ tr('scorePractice.tryBpm', { v0: guided.before.bpm }) }}
                </button>
                <button v-if="drill.next?.length" :disabled="playing || preview" @click="nextDrill">
                  {{ drill.cumulative ? tr('scorePractice.addPhrase') : tr('scorePractice.nextSection')
                  }}<ChevronRight :size="14" />
                </button>
              </div>
            </template>
            <PhrasePractice
              v-else-if="guided && !preparingDrill && !recording.error"
              :recording="recording"
              :stage="guided.stage"
              :phrase="phraseNumber"
              :first="startSection + 1"
              :last="endSection + 1"
              :total="sections.length"
              :range="guidedRange"
              :bpm="bpm"
              :pace="guidedPace"
              :seconds="Math.ceil(((to - from) * 60) / bpm)"
              :preview="preview"
              :playing="playing"
              :lap="lap"
              :count="loop ? repeatCount : 1"
              :plan="practicePlan(currentSettings)"
            />
          </div>
          <div class="range-row" role="group" :aria-label="tr('scorePractice.practiceRange')">
            <button
              :aria-label="tr('scorePractice.prevPhrase')"
              :title="tr('scorePractice.prevPhrase')"
              :disabled="phraseLocked || (guided ? startSection : sectionIndex) <= 0"
              @click="stepPhrase(-1)"
            >
              <ChevronLeft :size="17" />
            </button>
            <StandPopover
              class="scope"
              :label="rangeTitle"
              :disabled="rangeLocked || !!guided"
              :title="
                rangeTitle +
                ' · ' +
                noteRangeLabel(left, right) +
                tr('scorePractice.selectBarsOrPhrases')
              "
            >
              <template #button><span>{{ compactRange }}</span><ChevronDown :size="13" /></template>
              <button
                :disabled="rangeSource === 'cursor'"
                @click="retry(0, steps.length - 1, 'cursor')"
              >
                {{
                  full && rangeSource !== 'cursor'
                    ? tr('scorePractice.clearSelection')
                    : tr('scorePractice.fullPiece')
                }}
              </button>
              <button :disabled="sectionIndex < 0" @click="choosePhrase()">
                {{ tr('scorePractice.thisPhrase') }}
              </button>
              <button @click="openPanel('selection')">
                {{ tr('scorePractice.chooseBarsOrNotes') }}
              </button>
            </StandPopover>
            <button
              :aria-label="tr('scorePractice.nextPhrase')"
              :title="tr('scorePractice.nextPhrase')"
              :disabled="
                phraseLocked ||
                (guided ? endSection : sectionIndex) < 0 ||
                (guided ? endSection : sectionIndex) >= sections.length - 1
              "
              @click="stepPhrase(1)"
            >
              <ChevronRight :size="17" />
            </button>
            <button
              :aria-label="
                picking ? tr('scorePractice.clearSelection') : tr('scorePractice.selectOnScore')
              "
              :title="
                picking
                  ? tr('scorePractice.clearSelectionEsc')
                  : tr('scorePractice.clickTheStartAndEndOr2')
              "
              :disabled="!picking && (rangeLocked || !!guided)"
              :aria-pressed="picking"
              @click="selectRange"
            >
              <X v-if="picking" :size="15" /><ScanLine v-else :size="15" /><span>{{
                picking ? tr('common.cancel') : tr('composer.selection')
              }}</span>
            </button>
            <button
              v-if="drill"
              @click="returnDrill"
              :aria-label="tr('scorePractice.goBack')"
              :title="tr('scorePractice.exitDrillAndReturnToThe')"
            >
              {{ tr('scorePractice.goBack') }}
            </button>
            <button v-else-if="guided" :disabled="recording.saving" @click="protectTake(freeReading)">
              {{ guided.starter ? tr('scorePractice.freeReading') : tr('earHistory.freePractice') }}
            </button>
            <StandPopover v-else :label="tr('scorePractice.methods')" :disabled="rangeLocked">
              <template #button>{{ tr('scorePractice.methods') }}<ChevronDown :size="13" /></template>
              <button
                class="slow-practice"
                :title="
                  rangeSource === 'bookmark'
                    ? tr('scorePractice.practiceWithTheCurrentBookmarkS')
                    : tr('scorePractice.practiceTwiceAt75OfThe')
                "
                @click="protectTake(() => beginPractice())"
              >
                <Repeat2 :size="15" />{{ tr('scorePractice.slowPhrases') }}
              </button>
              <button :disabled="toolsBlocked" @click="openTools()">
                <ScanLine :size="15" />{{ tr('scorePractice.practiceHere') }}
              </button>
              <button :disabled="toolsBlocked" @click="openTools('sections')">
                <ListMusic :size="15" />{{ tr('practiceTools.sectionPractice') }}
              </button>
            </StandPopover>
            <div class="results" :class="{ ready: recording.seconds || judge?.reportLabel }">
              <button
                v-if="judge?.reportLabel"
                :aria-label="tr('performanceComment.performanceFeedback')"
                :title="tr('scorePractice.viewPerformanceFeedback')"
                :disabled="judging || preparingDrill || picking || playing || preview"
                @click="
                  replayHint = '';
                  recording.error = '';
                  judge.openReport()
                "
              >
                {{ judge.reportLabel }}
              </button>
              <StandPopover
                :label="tr('scorePractice.thisSession')"
                :disabled="judging || playing || preview || judgeState.pending || preparingDrill"
                persistent
                :title="
                  recording.seconds
                    ? tr('scorePractice.thisRecording') +
                      (recording.saved
                        ? tr('scorePractice.saved2')
                        : tr('scorePractice.temporaryRecordingClickToPlayOr'))
                    : tr('scorePractice.thisSessionAndPracticeReview')
                "
              >
                <template #button
                  ><span v-if="!judge?.reportLabel">{{ resultText }}</span><ChevronDown :size="13"
                /></template>
                <div class="take-popover" :class="{ recorded: recording.seconds }">
                  <TakeControls
                    v-if="recording.seconds"
                    :note-replay="!!noteClip"
                    :recording="recording"
                    :disabled="judging || playing || preview"
                    @replay="recording.replaying ? take.stopReplay() : take.replay()"
                    @save="saveTake"
                    @dismiss="dismissTake"
                  />
                  <span v-else>{{ tr('scorePractice.noRecordingThisTime') }}</span>
                  <button class="link" :disabled="toolsBlocked" @click="openTools('history')">
                    {{ tr('scorePractice.practiceReview') }}
                  </button>
                </div>
              </StandPopover>
            </div>
          </div>
          <ScoreTransport
            :mode="mode"
            :guided="!!guided"
            :drill="!!drill"
            :previewing-drill="preparingDrill"
            :action-label="actionLabel"
            :demo-label="demoLabel"
            :demo-locked="guided?.stage === 'practice' && !preparingDrill"
            :can-finish="
              !preparingDrill &&
              (playing ||
                preview ||
                judging ||
                recording.active ||
                judgeState.pending ||
                guided?.stage === 'practice' ||
                resumePlay ||
                clockReady)
            "
            :settings-locked="!!guided && !preparingDrill && (playing || preview || !!drill?.joined)"
            :start-disabled="startDisabled"
            v-model:bpm="transportSpeed"
            :recording="recording.active && !useJudge"
            v-model:loop="loop"
            v-model:count="repeatCount"
            v-model:rest="restSeconds"
            v-model:rhythm="rhythm"
            :base="tempoBase"
            :pulse="pulse"
            :lap="lap"
            :playing="playing"
            :locked="picking"
            :preview="preview"
            :loading="loadingAudio"
            :silent="silent"
            :scoring="useJudge && !preparingDrill"
            v-model:headphones="headphones"
            :can-mix="canMix && !preparingDrill"
            :track="trackName"
            :backing="backingEnabled"
            :can-attach="!toolsBlocked"
            @toggle-backing="toggleBacking"
            :pending="judgeState.pending || recording.pending"
            :busy="judging"
            @toggle="activateTransport"
            @preview="preparingDrill ? toolsView?.listen() : demonstrate()"
            @reset="guided ? finishRound() : reset()"
            @finish="finishRound"
          >
            <template #repeats>
              <select
                v-if="preparingDrill && toolsView"
                class="drill-count"
                :title="practicePlan(toolsView.settings)"
                :aria-label="tr('scorePractice.drillRepeats')"
                v-model="toolsView.repeats"
              >
                <option v-if="toolsView.savedRepeat" value="saved">
                  {{ tr('scorePractice.bookmark3', { v0: practicePlan(toolsView.savedRepeat) }) }}
                </option>
                <option value="once">{{ tr('scorePractice.once') }}</option>
                <option value="twice">{{ tr('scorePractice.twice2SBreak') }}</option>
              </select>
            </template>
            <div class="input-actions">
              <RecordingControl
                v-if="
                  !drill &&
                  !preparingDrill &&
                  (guided || (controls.canRecord && (useJudge || !recording.seconds)))
                "
                :recording="recording"
                :playing="playing"
                :scoring="useJudge"
                :judging="judging"
                :counting-in="useJudge ? !recording.elapsed : !!starting"
                :armed="guided ? recording.enabled : recordArmed"
                :idle="!showInput"
                :disabled="preview || loadingAudio || recording.saving"
                :label="
                  guided?.stage === 'done'
                    ? tr('scorePractice.recordOnRetry')
                    : tr('recordingControl.recordThisSession')
                "
                @toggle="toggleInput"
              />
              <button
                v-else
                disabled
                class="no-record"
                :title="
                  recording.seconds
                    ? tr('scorePractice.manageAudioRecordedDuringThisSession')
                    : tr('scorePractice.noRecordingInThisMode')
                "
              >
                {{ tr('scoreTransport.record') }}
              </button>
              <button
                class="mic-choice"
                :aria-label="
                  guided ? tr('scorePractice.phraseScore') : tr('scorePractice.scoreWithMic')
                "
                :aria-pressed="!guided && !preparingDrill && controls.scored"
                :disabled="
                  !!drill ||
                  preparingDrill ||
                  (!guided && !controls.canScore) ||
                  recording.saving ||
                  recording.pending ||
                  judging ||
                  judgeState.pending ||
                  playing ||
                  preview
                "
                :title="scoreHint"
                @click="toggleScoring"
              >
                <Mic :size="15" />{{ tr('common.score') }}
              </button>
            </div>
          </ScoreTransport>
        </section>
      </div>
      <dialog
        v-if="viewingInfo && onStand && sheet"
        ref="songInfo"
        @close="onSongInfoClose"
        :aria-label="tr('scorePractice.pieceDetails')"
        class="song-info"
        @click.self="songInfo?.close()"
      >
        <div>
          <div class="info-heading">
            <h2>{{ displayName }}</h2>
            <button :aria-label="tr('scorePractice.closePieceDetails')" @click="songInfo?.close()">
              <X :size="18" />
            </button>
          </div>
          <MusicSource
            v-if="saved"
            :sheet-id="sheet.id"
            @music="
              songInfo?.close();
              emit('music', $event)
            "
          />
          <p class="info-stats">
            {{
              tr('scorePractice.writtenRangeOriginalTempoBpm', { v0: pitchRange(sheet), v1: tempoBase })
            }}
          </p>
          <p v-if="instrument === 'harmonica'">
            {{
              tr('scorePractice.middle1WrittenHarmonica', { v0: harpKey.written, v1: harpKey.sounding })
            }}
          </p>
          <p v-if="work">
            {{ uiLabel(work.author) }} · {{ uiLabel(work.source) }} · {{ uiLabel(work.form) }}
          </p>
          <section>
            <h3>{{ tr('introductionField.scoreDescription') }}</h3>
            <p class="score-introduction">{{ introduction }}</p>
          </section>
          <p v-if="work && instrument === 'harmonica'">
            <b>{{ tr('scorePractice.trickySpotsBreathing') }}</b>{{ uiLabel(study[work.id][2]) }}
          </p>
        </div>
      </dialog>
      <dialog
        ref="tray"
        class="score-tray"
        aria-labelledby="tray-title"
        @cancel.prevent="dismissPanel"
        @click.self="dismissPanel"
      >
        <div v-if="rangePanel" class="tray-content">
          <div class="tray-title">
            <div>
              <h2 id="tray-title">{{ panelTitles[rangePanel] }}</h2>
              <p
                v-if="problem || (notice && rangePanel !== 'restore' && !choosingPractice)"
                role="status"
              >
                {{ problem || notice }}
              </p>
            </div>
            <button
              class="link"
              :aria-label="
                choosingPractice
                  ? tr('scorePractice.backToMyScores')
                  : tr('practiceTools.backToPlayAlongControls')
              "
              @click="dismissPanel"
            >
              <X :size="20" />
            </button>
          </div>
          <template v-if="rangePanel === 'selection'">
            <div class="inspected">
              <strong>{{
                tr('scorePractice.barNote', {
                  v0: active.bar,
                  v1: current + 1,
                  v2: uiLabel(active.name),
                  v3: Number(active.length.toFixed(3)),
                })
              }}</strong>
              <span v-if="rangeWarning || guide(current) || holdText"
                >{{ rangeWarning || guide(current) }} {{ holdText }}</span
              >
              <small v-if="instrument === 'harmonica' && active.midi !== null">{{
                tr('practiceTools.harmonicaPitch', {
                  v0: shortName(current),
                  v1: harmonicaShiftLabel(harmonicaShift),
                })
              }}</small>
              <small>{{ noteValue }}</small>
              <small v-if="flags[current]" class="annotation">{{ flags[current].text }}</small>
              <small v-if="issues[current]">{{ issues[current] }}</small>
              <div v-if="active.midi !== null" class="note-actions">
                <button class="link" @click="editCurrent">
                  <PencilLine :size="15" />{{ tr('scorePractice.editNote') }}
                </button>
                <button class="link" @click="hearNote">
                  <AudioLines :size="15" />{{
                    hearing ? tr('composer.stopPreview') : tr('revisionEditor.previewNote')
                  }}
                </button>
                <button class="link" @click="atlas()">
                  <BookOpen :size="15" />{{ tr('practiceTools.lookUpThisNote') }}
                </button>
              </div>
              <small v-if="noteError" role="alert">{{ noteError }}</small>
            </div>
            <div class="selection-heading">
              <b>{{
                tr('practiceHistory.notes3', {
                  v0: full ? tr('common.entirePiece') : tr('composer.selection'),
                  v1: left + 1,
                  v2: right + 1,
                })
              }}</b>
              <small>{{
                tr('scorePractice.sTake', { v0: Math.ceil(((to - from) * 60) / bpm) })
              }}</small>
              <button class="link" @click="selectRange">{{ tr('scorePractice.selectOnScore') }}</button>
            </div>
            <div :inert="picking">
              <div class="tools">
                <button :disabled="!bar?.left" @click="chooseBar(-1)">
                  {{ tr('scorePractice.prevBar') }}
                </button>
                <button @click="chooseBar(0)">{{ tr('scorePractice.thisBar') }}</button>
                <button :disabled="!bar || bar.right >= steps.length - 1" @click="chooseBar(1)">
                  {{ tr('scorePractice.nextBar') }}
                </button>
                <button
                  :disabled="rangeSource === 'cursor'"
                  @click="retry(0, steps.length - 1, 'cursor')"
                >
                  {{ tr('scorePractice.fullPiece') }}
                </button>
              </div>
              <small>{{ tr('scorePractice.dragAcrossTheScoreToSelect') }}</small>
              <div class="tools phrase-list">
                <button
                  v-for="(p, i) in sections"
                  :key="p.left"
                  :aria-pressed="p.left === left && p.right === right"
                  @click="retry(p.left, p.right)"
                >
                  {{
                    tr('scorePractice.phraseBars', {
                      v0: i + 1,
                      v1: steps[p.left].bar,
                      v2: steps[p.right].bar,
                    })
                  }}
                </button>
              </div>
              <div class="bounds" :inert="judging" v-memo="[steps, left, right, judging]">
                <label
                  >{{ tr('scorePractice.from')
                  }}<select v-model="left" :aria-label="tr('scorePractice.selectionStart')">
                    <option v-for="(s, i) in steps" :key="i" :value="i" :disabled="i > right">
                      {{ tr('scorePractice.bar', { v0: s.bar, v1: i + 1, v2: uiLabel(s.name) }) }}
                    </option>
                  </select></label
                >
                <label
                  >{{ tr('scorePractice.to')
                  }}<select v-model="right" :aria-label="tr('scorePractice.selectionEnd')">
                    <option v-for="(s, i) in steps" :key="i" :value="i" :disabled="i < left">
                      {{ tr('scorePractice.bar', { v0: s.bar, v1: i + 1, v2: uiLabel(s.name) }) }}
                    </option>
                  </select></label
                >
              </div>
            </div>
          </template>
          <section
            v-if="sheet"
            class="bookmarks"
            :class="{ restoring: rangePanel === 'restore' || choosingPractice }"
            :inert="judging || savingMark"
            :aria-label="tr('scorePractice.selectionBookmarks2')"
          >
            <template v-if="rangePanel === 'selection'">
              <div class="mark-summary">
                <b>{{
                  edited ? tr('scorePractice.editBookmark') : tr('scorePractice.saveBookmark')
                }}</b>
                <span
                  >{{ rangeLabel(markSettings.left, markSettings.right) }} · {{ markSettings.bpm }} BPM
                  · {{ loopSummary(markSettings) }}</span
                >
              </div>
              <small v-if="edited">{{ tr('scorePractice.onlyTheNameFlagAndNotes') }}</small>
              <small v-else>{{
                tr('scorePractice.nextTimeClickTheBookmarkBy', {
                  v0: saved ? '' : tr('scorePractice.theScoreWillAlsoBeSaved'),
                })
              }}</small>
              <div class="mark-editor">
                <input
                  ref="markInput"
                  v-model="markName"
                  maxlength="36"
                  :aria-label="tr('scorePractice.bookmarkName')"
                  :placeholder="tr('scorePractice.bookmarkNameOptional')"
                />
                <label
                  ><input type="checkbox" v-model="difficult" />{{
                    tr('scorePractice.flagTrickySpot')
                  }}</label
                >
                <button v-if="edited || draftChanged" @click="editMark()" class="cancel-mark">
                  {{ tr('common.cancel') }}
                </button>
                <button class="primary" @click="bookmark">
                  {{
                    edited ? tr('scorePractice.updateBookmark') : tr('scorePractice.saveThisPractice')
                  }}
                </button>
              </div>
              <textarea
                v-model="memo"
                :aria-label="tr('scorePractice.selectionNote')"
                maxlength="180"
                rows="2"
                :placeholder="tr('scorePractice.noteOptional')"
              />
              <b v-if="sheet.marks.length" class="restore-title">{{
                tr('scorePractice.clickABookmarkToResume')
              }}</b>
            </template>
            <template v-else>
              <b>{{ pieceTitle }}</b>
              <small v-if="choosingPractice">{{ tr('scorePractice.useTheBookmarkSTempoAnd') }}</small>
              <small v-else>{{ tr('scorePractice.chooseABookmarkToReturnTo') }}</small>
            </template>
            <div class="bookmark-row" v-for="(m, i) in sheet.marks" :key="i">
              <button
                class="jump-mark"
                :aria-label="m.name + ' · ' + m.bpm"
                :aria-describedby="'mark-settings-' + i"
                @click="applyMark(m, choosingPractice)"
              >
                <span
                  ><Bookmark :size="14" :class="{ difficult: m.difficult }" />{{
                    m.difficult ? tr('scorePractice.trickySpot') : ''
                  }}{{ m.name }}</span
                >
                <small :id="'mark-settings-' + i">{{ bookmarkSummary(m) }}</small>
                <small v-if="m.memo">{{ m.memo }}</small>
              </button>
              <button
                v-if="!choosingPractice"
                :disabled="draftChanged"
                :aria-label="tr('scorePractice.editBookmark2') + m.name"
                :title="tr('scorePractice.editNameAndNotes')"
                @click="editMark(i)"
              >
                <PencilLine :size="15" />
              </button>
              <button
                v-if="!choosingPractice"
                :disabled="!!edited"
                :aria-label="tr('scorePractice.deleteBookmark') + m.name"
                :title="tr('scorePractice.deleteBookmark2')"
                @click="removeMark(i)"
              >
                <X :size="16" />
              </button>
            </div>
          </section>
        </div>
      </dialog>
      <audio ref="backing" preload="metadata"></audio>
    </template>
  </section>
</template>
<style scoped>
[inert]:not(.sheet-view) {
  opacity: 0.65;
}
.score {
  margin-top: 0;
  padding: 16px 20px;
}
.score.browsing {
  padding: 0;
}
.score h2 {
  max-width: 55%;
  overflow-wrap: anywhere;
}
.score label,
.score :deep(.notation label) {
  display: inline-flex;
  align-items: center;
  margin: 0;
  border: none;
  min-height: 0;
}
.score .bounds select {
  max-width: 205px;
  margin-left: 8px;
}
.score .tools {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 13px;
}
.score .tools {
  margin: 12px 0;
}
.score input:not([type]) {
  width: 150px;
  border-radius: 9px;
  padding: 8px;
  border: 1px solid var(--line);
  font: inherit;
}
@media (max-width: 1050px) {
  .score .bounds select {
    max-width: 165px;
  }
}

.pulses {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.pulses i {
  height: 7px;
  width: 7px;
  border-radius: 50%;
  background: #ffffff40;
}
.pulses i.down {
  height: 10px;
  width: 10px;
  box-shadow: inset 0 0 0 1px #ffffff70;
}
.pulses i.lit {
  background: var(--lime);
  box-shadow: 0 0 8px #dbf58c50;
}
.pulses.quiet i.lit {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--lime);
}
.beat-label {
  font-variant-numeric: tabular-nums;
}
.challenge {
  font-size: 12px;
  font-weight: 600;
  color: var(--lime);
  white-space: nowrap;
}
.challenge.silent {
  color: white;
  letter-spacing: 1px;
}
.ramp-toggle {
  white-space: nowrap;
}
.bounds {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
  margin: 16px 0;
  flex-wrap: wrap;
}
.score-head,
.selection-heading,
.cursor > div {
  display: flex;
  align-items: center;
  gap: 10px;
}
.selection-heading,
.score-head {
  flex-wrap: wrap;
}
.score-head {
  margin-bottom: 8px;
}
.score-title {
  margin-right: auto;
  min-width: 110px;
  flex: 1;
}
.score-head h2 {
  max-width: none;
}
.score-head h2 button {
  max-width: 100%;
  height: var(--control-height);
  font: inherit;
  gap: 6px;
  border-radius: var(--control-radius);
}
.score-head h2 span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.score-head h2 svg {
  color: var(--muted);
}
.score .score-head .favorite[aria-pressed='true'] {
  color: var(--green);
}
.song-info {
  width: min(460px, 90vw);
  max-height: 85vh;
  overflow-wrap: anywhere;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 16px 60px #0003;
}
.song-info::backdrop {
  background: #08091366;
}
.song-info > div {
  display: grid;
  gap: 12px;
  padding: 18px 20px 20px;
}
.info-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.song-info .info-heading h2 {
  max-width: none;
}
.song-info h3 {
  font-size: 14px;
  margin: 0 0 5px;
}
.song-info .score-introduction {
  white-space: pre-wrap;
  font-size: 14px;
}
.info-heading button {
  flex: none;
  padding: 6px;
  border-radius: 50%;
  background: var(--surface);
}
.song-info p {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--muted);
}
.song-info .info-stats {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.score .feedback {
  font-size: 12px;
  line-height: 1.55;
  margin: 6px 0 10px;
  color: var(--muted);
}
.score .feedback {
  display: block;
}
.score .feedback[role='alert'] {
  font-weight: 650;
  color: var(--green);
}
.focus-toggle kbd {
  color: inherit;
  border: 1px solid color-mix(in srgb, currentColor 50%, transparent);
  background: transparent;
  box-shadow: none;
  line-height: 1;
  font-weight: 600;
  min-width: 18px;
  padding: 2px 4px;
}
.score-title small {
  display: block;
  color: var(--muted);
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.score.on-stand {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
  min-height: 0;
  width: 100%;
  max-width: none;
  padding: 8px 0 12px;
  margin: 0;
  border: none;
  box-shadow: none;
  background: transparent;
  container: stand / inline-size;
}
.score-head.loaded {
  height: 44px;
  gap: 8px;
  flex-wrap: nowrap;
  margin: 0 0 5px;
  flex: none;
}
.score-head.loaded .score-title {
  min-width: 0;
}
.score-title small {
  font-size: 12px;
  margin-top: 2px;
}
.score .score-head .back-library,
.score .tool-button,
.score .practice-mode select,
.score .score-head .focus-toggle,
.score .object-picker {
  font: inherit;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 6px 10px;
  font-weight: 540;
  font-size: 13px;
  height: var(--control-height);
  gap: 5px;
  white-space: nowrap;
  margin: 0;
  cursor: pointer;
}
.score .score-head .back-library {
  color: var(--muted);
  border: none;
  background: transparent;
  padding-left: 0;
}

.score-head .practice-mode {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 12px;
  margin-right: 4px;
  border-right: 1px solid var(--line);
}
.mode-name {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding-right: 5px;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 640;
  color: var(--green);
  justify-content: center;
  background: var(--sea);
  height: var(--control-height);
  border-radius: var(--control-radius);
}
.score .score-head .tool-button,
.score .score-head .focus-toggle {
  background: transparent;
  border-color: transparent;
}
.score .score-head button:enabled:hover {
  color: var(--green);
  background: var(--sea);
}
.score .score-head .focus-toggle {
  background: var(--surface);
  border-color: var(--line);
  gap: 6px;
}
.score .score-head .focus-toggle[aria-keyshortcuts='Escape'] {
  background: var(--sea);
  color: var(--green);
}
.score-title {
  display: flex;
  align-items: center;
  gap: 6px;
}
.score-head.loaded h2 {
  font-size: 16px;
  margin: 0;
  min-width: 0;
  flex-shrink: 1;
}
.score-head.loaded .score-title small {
  margin: 0;
  min-width: 0;
  flex: 0 3 auto;
  max-width: 55%;
}
.score-head.loaded .score-title .preview-notice {
  flex: none;
}
.score .object-picker {
  width: 94px;
}
.practice-mode > * {
  width: 106px;
}
.bookmark-actions {
  flex: none;
  display: grid;
  grid-template-columns: 86px 29px;
  height: 33px;
  color: var(--green);
  background: var(--sea);
  border-radius: 9px;
}
.bookmark-actions .store {
  background: transparent;
  color: inherit;
  border-radius: 8px 0 0 8px;
  padding: 0;
  font-size: 13px;
  gap: 4px;
}
.bookmark-actions .anchor {
  border-left: 1px solid color-mix(in srgb, var(--green) 18%, transparent);
}
.bookmark-actions .store:hover:enabled {
  background: color-mix(in srgb, var(--green) 12%, transparent);
}
.session {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto auto 102px;
}
.score .score-head .tool-button[aria-expanded='true'] {
  background: var(--sea);
  color: var(--green);
}
.stand {
  display: contents;
}
.stand.awaiting-entry :deep(.paper button[data-note][aria-current='true']) {
  background: transparent;
  box-shadow: none;
  outline: 2px dashed #7451d7;
  outline-offset: -2px;
}
.practice-area {
  grid-row: 4;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: 42px 58px;
  align-items: center;
  height: 102px;
  min-width: 0;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-sm);
  padding: 0 10px;
}
.practice-area :deep(.transport) {
  grid-column: 1/-1;
}
.feedback-slot {
  min-width: 0;
  display: flex;
  gap: 8px;
  align-items: center;
  margin-right: 10px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.restore-sound {
  flex: none;
  color: var(--green);
  background: var(--sea);
  border-radius: 7px;
  gap: 5px;
  font-size: 12px;
  height: 30px;
  padding: 0 8px;
  white-space: nowrap;
}
.restore-sound:enabled:hover {
  box-shadow: inset 0 0 0 1px currentColor;
}
.judge-host {
  width: 100%;
  min-width: 0;
}
.drill-context,
.drill-buttons {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  min-width: 0;
}
.drill-buttons {
  flex: none;
}
.drill-context b,
.drill-context span,
.pick-hint span {
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
}
.drill-context span {
  color: var(--muted);
}
.drill-context button,
.drill-buttons button,
.take-popover > button {
  font-size: 13px;
  flex: none;
  padding: 5px 8px;
  color: var(--green);
  background: var(--sea);
  border-radius: 7px;
}
.drill-count {
  width: 100%;
  height: 40px;
  font-size: 13px;
  padding: 0 6px;
}
.input-actions {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, 74px);
  gap: 6px;
  margin-left: auto;
}
.input-actions > button {
  font-size: 13px;
  padding: 0;
  gap: 5px;
  height: 40px;
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
}
.input-actions .mic-choice:is(:hover:enabled, [aria-pressed='true']) {
  background: var(--sea);
  color: var(--green);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 24%, transparent);
}
.range-row {
  display: grid;
  grid-template-columns: 32px 120px 32px 64px 72px 88px;
  grid-template-rows: 32px;
  gap: 3px;
  align-items: stretch;
  white-space: nowrap;
}
.range-row > button,
.results > button {
  font-size: 13px;
  padding: 0;
  gap: 4px;
  background: transparent;
  border-radius: 7px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.range-row > button:is(:hover:enabled, [aria-pressed='true']),
.results.ready,
.results > button {
  color: var(--green);
  background: var(--sea);
}
.range-row .scope {
  color: var(--green);
}
.range-row .scope span,
.results .anchor span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.results {
  display: flex;
  margin-left: 2px;
  border-radius: 8px;
  background: var(--surface);
}
.results .anchor {
  flex: 1;
}
.results > button {
  flex: 1 0 auto;
  padding-left: 6px;
}
.results > button + .anchor {
  flex: 0 0 24px;
}
.results > button:hover:enabled {
  text-decoration: underline;
}
.take-popover {
  display: grid;
  gap: 10px;
  padding: 8px;
  color: var(--muted);
}
.take-popover.recorded {
  width: 444px;
}
.take-popover > button {
  justify-self: end;
}
.stand > .reader {
  min-height: 0;
  overflow: visible;
}
.stand > progress {
  margin: 5px 0 7px;
  height: 3px;
  display: block;
  accent-color: var(--green);
  border: 0;
}
@media (max-height: 710px) {
  .stand.with-mini > progress {
    margin-block: 3px;
  }
  .stand.with-mini :deep(.paper-system) {
    padding-block: 1px;
  }
}
.stand > progress::-webkit-progress-bar {
  background: var(--surface);
  border-radius: 4px;
}
.stand > progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 4px;
}
.single-reader {
  container: single-reader / size;
  min-width: 0;
  overflow: auto;
  position: relative;
}
.player-alert {
  position: absolute;
  z-index: 10;
  top: 44px;
  left: 10px;
  right: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--panel);
  border: 1px solid var(--line);
  box-shadow: 0 5px 18px #27204224;
}

.score .cursor,
.pick-hint {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 12px;
  min-height: 42px;
  white-space: nowrap;
  color: var(--ink);
  font-size: 13px;
  line-height: 1.3;
}
.score .practice-area .cursor {
  padding-right: 10px;
  background: transparent;
  overflow: hidden;
}
.cursor > div {
  gap: 10px;
  flex: none;
}
.pick-hint > button {
  flex: none;
  font-size: 13px;
}
.pick-hint {
  justify-content: center;
  color: var(--green);
  font-weight: 600;
}
.cursor .beat-label,
.cursor .up-next,
.note-detail .note-length {
  color: var(--muted);
  font-size: 12px;
}
.cursor .note-detail {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--ink);
  font-weight: 520;
  opacity: 1;
}
.note-detail b {
  font:
    680 17px -apple-system,
    sans-serif;
  color: var(--green);
}
.cursor .up-next b {
  color: var(--ink);
  margin-left: 3px;
}
.cursor .up-next {
  flex: none;
}
.cursor .finger-guide,
.cursor .advice,
.cursor .hold,
.cursor .challenge {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 12px;
  color: var(--green);
  font-weight: 570;
}
.cursor .range-warning {
  font-size: 12px;
  white-space: nowrap;
  text-decoration: underline dotted;
  text-underline-offset: 3px;
  color: #9b520e;
}
:root[data-theme='night'] .cursor .range-warning {
  color: #ffbe7a;
}
.cursor .pulses i {
  background: var(--line);
  box-shadow: none;
}
.cursor .pulses i.down {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.cursor .pulses i.lit {
  background: var(--accent);
  box-shadow: 0 0 0 2px var(--sea);
}
.cursor .pulses.quiet i.lit {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px var(--accent);
}
.score-tray {
  margin: 0 0 0 auto;
  background: var(--panel);
  color: var(--ink);
  max-height: none;
  max-width: 100%;
  width: min(525px, 93vw);
  height: 100dvh;
  border: 0;
  border-left: 1px solid var(--line);
  padding: 0;
  box-shadow: -15px 0 64px #10101a26;
  overflow: auto;
  overscroll-behavior: contain;
}
.score-tray::backdrop {
  background: #090a1666;
}
.tray-content {
  padding: 0 22px 32px;
}
.tray-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 64px;
  padding-block: 8px;
  gap: 10px;
  overflow-wrap: anywhere;
  position: sticky;
  top: 0;
  background: var(--panel);
  z-index: 2;
  border-bottom: 1px solid var(--line);
  margin-bottom: 16px;
}
.tray-title h2 {
  font-size: 19px;
  max-width: none;
}
.score .tray-title p {
  margin: 4px 0 0;
}
.tray-title button {
  flex: none;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--surface);
}
.score .tray-content .tools {
  gap: 8px;
  line-height: 1.6;
  margin: 14px 0;
}
.score .tray-content .tools > button,
.selection-heading button {
  height: auto;
  min-height: 32px;
  line-height: 1.45;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  font-weight: 540;
  text-align: left;
}
.score .tray-content .tools > button:is(:hover, [aria-pressed='true']):enabled,
.selection-heading button {
  background: var(--sea);
  color: var(--green);
}
.score .tray-content p,
.score .tray-content small {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.6;
}
.inspected {
  display: grid;
  gap: 6px;
  padding: 15px;
  background: var(--surface);
  border-radius: 12px;
  margin: 14px 0;
}
.note-actions {
  display: flex;
  gap: 16px;
}
.selection-heading {
  margin-top: 14px;
}
.selection-heading .link {
  margin-left: auto;
}
.phrase-list {
  max-height: 170px;
  overflow: auto;
}
.bookmarks {
  margin-top: 16px;
  border-top: 1px solid var(--line);
  padding: 14px 0 0;
  display: grid;
  gap: 10px;
  font-size: 13px;
  grid-template-columns: minmax(0, 1fr);
}
.mark-summary {
  display: flex;
  gap: 6px 12px;
  flex-wrap: wrap;
  align-items: center;
}
.mark-summary span {
  font-size: 12px;
  color: var(--green);
}
.restore-title {
  margin-top: 6px;
}
.mark-editor,
.mark-editor label,
.bookmark-row {
  display: flex;
  gap: 10px;
  align-items: center;
}
.mark-editor label {
  font-size: 13px;
  gap: 5px;
}
.mark-editor .primary {
  margin-left: auto;
  height: 34px;
  border-radius: 8px;
  background: var(--green);
  color: var(--on-primary);
  padding: 8px 10px;
  font-size: 13px;
}
.score .mark-editor input:not([type]) {
  flex: 1;
  min-width: 80px;
}
.mark-editor input[type='checkbox'] {
  accent-color: var(--accent);
}
.mark-editor .cancel-mark {
  color: var(--muted);
}
.bookmarks textarea {
  resize: vertical;
  font: inherit;
  padding: 8px 10px;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 9px;
}
.annotation,
.jump-mark {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.bookmark-row {
  gap: 4px;
  border-top: 1px solid var(--line);
  padding-top: 10px;
}
.bookmark-row button {
  padding: 7px;
  color: var(--muted);
  border-radius: 8px;
}
.bookmark-row button:enabled:hover {
  background: var(--sea);
  color: var(--green);
}
.bookmarks.restoring {
  margin: 0;
  border: 0;
  padding: 0;
  overflow-wrap: anywhere;
}
.restoring > b {
  font-size: 16px;
}
.restoring .jump-mark {
  background: var(--surface);
  padding: 12px;
}
.bookmark-row .jump-mark {
  flex: 1;
  min-width: 0;
  display: grid;
  justify-content: start;
  text-align: left;
  color: var(--ink);
  gap: 4px;
  font-size: 13px;
}
.jump-mark svg {
  color: var(--green);
  vertical-align: text-bottom;
  margin-right: 5px;
  fill: currentColor;
}
.jump-mark .difficult {
  color: #b64e08;
}
:root[data-theme='night'] .jump-mark .difficult {
  color: #ffb173;
}

@container stand (max-width: 1060px) {
  .drill-context span {
    display: none;
  }
  .score-head.loaded {
    gap: 5px;
  }
  .score-head.loaded .tool-button:not(.back-to-compose) span,
  .score-head.loaded .back-library span,
  .score-head.loaded kbd {
    display: none;
  }
  .score .cursor,
  .cursor > div {
    gap: 7px;
  }
  .score .cursor .note-length {
    display: none;
  }
  .range-row {
    grid-template-columns: 32px 110px 32px 58px 66px 86px;
    gap: 2px;
  }
}
@container stand (max-width: 930px) {
  .range-row {
    grid-template-columns: 30px 100px 30px 32px 60px 82px;
  }
  .range-row > button span,
  .cursor .pulses:has(i:nth-child(7)),
  .cursor:has(.finger-guide, .hold, .range-warning, .challenge) .advice {
    display: none;
  }
  .score .score-head .tool-button {
    padding-inline: 6px;
  }
  .score .practice-mode {
    padding-right: 6px;
    margin-right: 0;
  }
  .drill-context b:not(.completed) {
    display: none;
  }
  .drill-buttons button,
  .drill-context button {
    font-size: 12px;
    padding-inline: 5px;
  }
}
@container stand (max-width: 905px) {
  .input-actions {
    grid-template-columns: repeat(2, 62px);
    gap: var(--transport-gap);
  }
}
@container stand (max-width: 850px) {
  .score-head:has(.harp-key) .object-picker {
    width: 61px;
  }
  .score-head:has(.harp-key.custom) .bookmark-actions {
    grid-template-columns: 32px 25px;
  }
  .score-head:has(.harp-key.custom) .store span {
    display: none;
  }
  .score-head:has(.harp-key.custom) .store svg {
    display: inline;
  }
  .practice-area {
    padding-inline: 7px;
  }
  .score-head.loaded .score-title h2 {
    font-size: 14px;
  }
  .score .score-head .practice-mode select,
  .score .score-head .object-picker {
    padding-inline: 5px;
  }
  .score .object-picker {
    width: 82px;
  }
  .practice-mode > * {
    width: 96px;
  }
  .score .cursor,
  .cursor > div {
    gap: 6px;
  }
  .cursor .advice,
  .cursor:has(.range-warning, .challenge) .up-next {
    display: none;
  }
  .cursor .finger-guide,
  .cursor .hold {
    font-size: 12px;
  }
  .cursor:has(.finger-guide, .hold, .range-warning, .challenge) .pulses {
    display: none;
  }
  .score .practice-area .cursor {
    padding: 0;
  }
  .score .score-head .focus-toggle {
    padding-inline: 6px;
  }
}
@container stand (max-width: 770px) {
  .score-head.loaded .back-to-compose span {
    display: none;
  }
  .score .score-head .bookmark-actions {
    grid-template-columns: 67px 25px;
  }
  .bookmark-actions .store svg,
  .cursor:has(.hold) .up-next {
    display: none;
  }
  .score .score-head .tool-button {
    padding-inline: 4px;
  }
  .practice-area .drill-count {
    padding: 0 1px;
    font-size: 12px;
  }
  .drill-context button svg {
    display: none;
  }
  .drill-context button,
  .drill-buttons button {
    padding-inline: 3px;
  }
  .score-head.loaded .score-title small:not(.preview-notice) {
    position: absolute;
    width: 1px;
    height: 1px;
    clip-path: inset(50%);
  }
  .range-row {
    grid-template-columns: 28px 94px 28px 30px 58px 80px;
  }
  .feedback-slot {
    margin-right: 5px;
    gap: 4px;
  }
  .drill-buttons {
    gap: 4px;
  }
}
</style>
