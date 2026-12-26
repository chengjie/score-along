<script lang="ts">
// Keep a single open document while visiting other tools in this window.
// Saved scores reload from the shelf. Unsaved imports never go to disk.
type RangeSource = 'cursor' | 'selection' | 'bookmark'
let workspace: { mark: Checkpoint; source: RangeSource; preview?: Sheet } | undefined
</script>

<script setup lang="ts">
import { computed, ref, shallowRef, watch, onBeforeUnmount, nextTick, defineAsyncComponent } from 'vue'
import { atBeat, type Step } from '../learning/score'
import { label, fingerings } from '../music'
import { describeRhythm } from '../learning/describeRhythm'
import { barAt, readCheckpoint, type Checkpoint } from '../learning/scoreSession'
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
  MicVocal,
  Mic,
  Ellipsis,
  Play,
  Pause,
  ScanLine,
  ListMusic,
  Repeat2,
  FileUp,
  Maximize2,
  Minimize2,
} from '@lucide/vue'
import { phrase } from '../learning/phrasing'
import { readScore, suggested, type Sheet, type Mark, type Part } from '../learning/scoreFiles'
import { saveGroup, list, put } from '../learning/shelf'
import { usePracticeHistory } from '../learning/usePracticeHistory'
const ScorePaper = defineAsyncComponent(() => import('./ScorePaper.vue'))
const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
import ScoreEditor, { type EditorSource } from './ScoreEditor.vue'
import { remapRange, remapSheet, type ScoreRevision } from '../learning/scoreRevision'
const RevisionEditor = defineAsyncComponent(() => import('./RevisionEditor.vue'))
import PracticeTools, { type DrillRequest, type ToolTab } from './PracticeTools.vue'
import PracticeBacking from './PracticeBacking.vue'
import { practicePlan as planDrill } from '../learning/practiceTools'
import ScoreLibrary from './ScoreLibrary.vue'
import { initialFilters } from '../learning/scoreLibrary'
import { resolveTone } from '../tones'
import { prepareDemo, useDemo } from '../learning/demo'
import { scoreMeter } from '../learning/scoreMeter'
import {
  ScorePlayer,
  readRhythm,
  rhythmKey,
  clicks,
  divisions,
  leadLength,
  type PlayerFrame,
} from '../learning/scorePlayback'
import ScoreTransport from './ScoreTransport.vue'
import PracticeSettings from './PracticeSettings.vue'
import PhrasePractice from './PhrasePractice.vue'
import RecordingControl from './RecordingControl.vue'
import TakeControls from './TakeControls.vue'
import LeaveDialog from './LeaveDialog.vue'
import { usePracticeRecording } from '../learning/usePracticeRecording'
import {
  bookmarkFlags,
  playableShift,
  noteGuide,
  type NoteFeedback,
  type ScoreInstrument,
} from '../learning/scoreGuide'
import { readingKey, readInstrument, storeInstrument } from '../learning/reading'
import { practicePhrases, practicePhraseIndex } from '../learning/practicePhrases'
import {
  gradingMode,
  sessionMode,
  playbackMode,
  needsMic,
  practiceModes,
  loopSummary,
  practicePlan,
  readLoopPrefs,
  type SessionMode,
} from '../learning/scoreModes'
import { practiceTempo } from '../learning/coach'
import { catalog, pitchRange, study, edition } from '../learning/repertoire'
import ScoreJudge from './ScoreJudge.vue'
const props = defineProps<{
  topD: boolean
  a4: number
  tolerance: number
  reader?: boolean
  requested?: Sheet
  forInstrument?: ScoreInstrument
}>()
const emit = defineEmits<{
  reader: [on: boolean]
  sing: [sheet: Sheet]
  record: [sheet: Sheet | undefined, bpm: number]
  atlas: [midi: number, instrument: number, tonic: number, step: Step]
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
const tools = ref<{ tab: ToolTab; review: boolean; id: symbol }>()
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
  if (!active) stopNote()
})
function openTools(tab: ToolTab = 'focus', review = false) {
  if (toolsBlocked.value || !onStand.value) return
  pause()
  take.stopReplay()
  cancelPick()
  closePanel()
  replayHint.value = ''
  tools.value = { tab, review, id: Symbol() }
  void nextTick(() => toolsView.value?.focusStart())
}
function closeTools() {
  closePanel()
  void nextTick(() =>
    root.value
      ?.querySelector<HTMLButtonElement>('[aria-label="练习工具"]')
      ?.focus({ preventScroll: true }),
  )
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
const instruments = { harmonica: '口琴', piano: '钢琴单音', guitar: '吉他单音', voice: '人声' }
const instrument = ref<ScoreInstrument>(
  props.forInstrument ?? readInstrument(preferences.getItem(readingKey)),
)
const mode = ref<SessionMode>(sessionMode(rhythm.value.mode))
const mic = ref(false)
const take = usePracticeRecording()
const recording = take.state
// Ordinary practice is armed for one take. A scoring choice lasts until
// the next score is opened and must never arm ordinary practice.
const recordNext = ref(false)
const recordScores = ref(true)
const pendingDiscard = shallowRef<() => void>()
const scoring = computed(() => !guided.value && needsMic(mode.value, mic.value))
const free = computed(() => !guided.value && mode.value === 'free')
const judgeState = ref({ pending: false, running: false, ready: true })
const shift = ref(0),
  freeOctave = ref(false)
const feedback = shallowRef<Record<number, NoteFeedback>>({})
const repeatCount = ref(0),
  restSeconds = ref(0)
let pausedRest = 0
const resting = computed(() => Math.ceil(timing.value?.restRemaining ?? 0))
type Panel = 'selection' | 'manage' | 'restore' | 'continue'
const rangePanel = ref<Panel>()
const panelTitles: Record<Panel, string> = {
  selection: '选段与书签',
  manage: '曲谱选项',
  restore: '从书签恢复练习',
  continue: '选择要慢练的书签',
}
const choosingPractice = computed(() => rangePanel.value === 'continue')
const tray = ref<HTMLDialogElement>()
const { play: playNote, stop: stopNote, active: hearing, error: noteError } = useDemo()
function listenToDrill(range: DrillRequest['local'], speed: number) {
  if (toolsBlocked.value) return
  toolsView.value?.stopHistory()
  take.stopReplay()
  void playNote(
    steps.value,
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
    [{ ...active.value, chord: undefined }],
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
  emit('atlas', s.midi, view, (120 + 7 * (s.fifths ?? 0)) % 12, s)
}
function sing() {
  if (!sheet.value) return
  closePanel()
  emit('sing', sheet.value)
}
function record() {
  closePanel()
  emit('record', saved.value ? sheet.value : undefined, bpm.value)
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
const timing = shallowRef<PlayerFrame>()
let player: ScorePlayer | undefined
const lap = ref(0)
let firstBar = 0,
  resumePlay = false
const work = computed(() => catalog.find((c) => 'edition-' + c.id === sheet.value?.id))
function chooseEdition(s: Sheet) {
  if (s.id === sheet.value?.id) return returnToScore()
  show(s, true)
  if (resumeMark.value?.data.id === s.id) {
    restorePractice(resumeMark.value.mark, workspace?.source ?? 'cursor')
  }
  resumeMark.value = undefined
}
function openBookmarks(s: Sheet) {
  chooseEdition(s)
  openPanel('restore')
}
const onStand = computed(() => !!sheet.value && !drawer.value && !editing.value)
function rangeLabel(start: number, end: number, score = steps.value) {
  if (start === 0 && end === score.length - 1) return '全曲'
  const first = score[start]?.bar
  const last = score[end]?.bar
  return '第 ' + first + (first === last ? '' : '–' + last) + ' 小节'
}
const rangeTitle = computed(() => rangeLabel(left.value, right.value))
function noteRange(start: number, end: number) {
  return start === end ? '第 ' + (start + 1) + ' 音' : '第 ' + (start + 1) + '–' + (end + 1) + ' 音'
}
function bookmarkSummary(m: Mark) {
  const bars = rangeLabel(m.left, m.right)
  const notes = noteRange(m.left, m.right)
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
    !scoring.value &&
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
  return active.value.midi < 60 ? '低于口琴音域' : '高于口琴音域'
})
function shortName(i: number) {
  const s = steps.value[i]
  if (s.midi === null) return '休止'
  return instrument.value === 'voice' ? label(s.midi + shift.value, !freeOctave.value) : s.name
}
function upcoming(i: number) {
  if (continues(i) && i !== left.value) return '延音'
  return shortName(i)
}
const holdText = computed(() => {
  const a = active.value
  return continues(current.value) && current.value !== left.value
    ? '保持延音'
    : current.value < right.value && continues(current.value + 1)
      ? '延音开始'
      : a.midi !== null && current.value > left.value && a.midi === steps.value[current.value - 1]?.midi
        ? '重新起音'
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
    resumePlay = false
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
  playing = ref(false),
  beat = ref(0)
const left = ref(0),
  right = ref(0)
const from = computed(() => steps.value[left.value]?.start ?? 0)
const to = computed(() => {
  const last = steps.value[right.value]
  return last ? last.start + last.length : 0
})
const current = computed(() => Math.min(right.value, atBeat(steps.value, beat.value)))
const active = computed(() => steps.value[current.value])
const noteValue = computed(() => {
  const s = active.value
  const { items } = describeRhythm(s)
  return (
    items.slice(1, 4).join(' · ') + ' · ' + Number(((60 * s.length) / bpm.value).toFixed(3)) + ' 秒'
  )
})
const meter = computed(() => scoreMeter(steps.value, left.value, right.value))
const pulse = computed(() => timing.value?.meter ?? meter.value.at(beat.value - from.value))
const countIn = computed(() => leadLength(meter.value, 0, rhythm.value.lead))
const meterLabel = computed(
  () =>
    clicks[rhythm.value.click] +
    ' · ' +
    divisions[rhythm.value.division - 1] +
    ' · ' +
    rhythm.value.volume +
    '%',
)
const challenge = computed(
  () => !guided.value && rhythm.value.mode === 'challenge' && !scoring.value && !preview.value,
)
const starting = computed(() => timing.value?.lead ?? 0)
const countdown = computed(() => {
  if (!onStand.value) return
  // Keep the cue in sync with the judge, including wait mode without a playback clock.
  if (judging.value) return judge.value?.countdown
  if (!starting.value) return
  return { remaining: starting.value, total: starting.value + pulse.value.beat - 1 }
})
const rangeAdvice = computed(() => {
  const n = playableShift(steps.value, (midi) => fingerings(midi, props.topD).length > 0)
  if (n === undefined) return '在 ±24 个半音内找不到适合整首主旋律的移调量，可以分段调整音区。'
  if (!n) return ''
  const amount = Math.abs(n)
  const distance = amount % 12 === 0 ? (amount === 12 ? '一个八度' : '两个八度') : amount + ' 个半音'
  return (
    '建议将主旋律' +
    (n > 0 ? '升高' : '降低') +
    distance +
    '。可在曲谱编辑器中载入当前谱副本，将「移调半音」设为 ' +
    n +
    '。'
  )
})
let load = 0
const newId = () => crypto.randomUUID()
const backing = ref<HTMLAudioElement>(),
  offsetSeconds = ref(0),
  trackTempo = ref(80),
  trackName = ref('')
let localAudio = ''
function detachTrack() {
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
  trackTempo.value = bpm.value
  offsetSeconds.value = 0
}
const songTime = (pos: number) => offsetSeconds.value + (pos * 60) / trackTempo.value
function sync() {
  const a = backing.value
  if (guided.value || timing.value?.restRemaining) {
    a?.pause()
    return
  }
  if (!a || !localAudio || !playing.value || starting.value || rhythm.value.mode !== 'beat') return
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
    problem.value = '同步速度超出范围'
    return
  }
  a.playbackRate = speed
  if (Math.abs(a.currentTime - time) > 0.13) a.currentTime = time
  if (a.paused)
    void a.play().catch(() => {
      if (playing.value) {
        pause()
        problem.value = '音频未能同步，请检查格式和速度。'
      }
    })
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
    resumePlay = !!timing.value && !starting.value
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
    if (!resumePlay) {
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
  resumePlay = false
  paper.value?.follow()
  beat.value = from.value
}
const sheets = shallowRef<Sheet[]>([]),
  parts = shallowRef<Part[]>([]),
  part = ref(0),
  filename = ref('')
const sheet = shallowRef<Sheet>(),
  category = ref(''),
  filters = ref(initialFilters()),
  libraryReady = ref(false),
  graded = ref(true),
  drawer = ref(true),
  notice = ref(''),
  deleting = ref(false)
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
// Legacy reed choices are still used internally to match recordings
// and estimate breath length. They never become sight-reading hints.
const recommended = computed(() => suggested(steps.value, props.topD, sheet.value?.locks, habits.value))
const span = ref(4)
const currentAdvice = computed(() => {
  const start = left.value,
    end = right.value + 1
  return phrase(
    steps.value.slice(start, end),
    recommended.value.slice(start, end),
    bpm.value,
    breaths.value.filter((i) => i >= start && i < end).map((i) => i - start),
    span.value,
  )
})
const advice = computed(() => currentAdvice.value[current.value - left.value])
function breath(i: number) {
  const set = new Set(sheet.value?.breaths ?? [])
  if (set.has(i)) set.delete(i)
  else {
    if (continues(i) || steps.value[i]?.midi == null) return
    set.add(i)
  }
  void save({ breaths: [...set] }, '换气位置已保存。')
}
async function refresh() {
  try {
    sheets.value = await list<Sheet>('sheet')
  } catch {
    problem.value = '曲谱库暂不可用，仍可临时导入。'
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
const editing = ref(false)
const revising = ref(false)
const revisionEditor = ref<InstanceType<typeof RevisionEditor>>()
const editorSource = ref<EditorSource>()
const editor = ref<InstanceType<typeof ScoreEditor>>()
const editorVersion = ref(0)
function discardEdits() {
  revising.value = false
  take.clear()
  recording.enabled = false
  editMark()
  category.value = sheet.value?.category ?? ''
  if (editor.value?.draftFailed) editorVersion.value++
}
const root = ref<HTMLElement>()
const paper = ref<InstanceType<typeof ScorePaper>>()
const focused = defineModel<boolean>('focused', { required: true })
const singleLine = ref(false)
function toggleFocus() {
  if (tools.value) closePanel()
  if (judging.value || !steps.value.length) return
  if (!focused.value) {
    editing.value = false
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
watch(noteClip, take.stopNote)
const replayHint = ref('')
watch([() => judge.value?.reviewing, picking, recordScores, () => recording.seconds], () => {
  replayHint.value = ''
})
const first = ref<number>()
const tempoBase = ref(80)
const full = computed(() => left.value === 0 && right.value === steps.value.length - 1)
const guidedRange = computed(() =>
  full.value || phraseNumber.value
    ? rangeTitle.value
    : rangeTitle.value + ' · ' + noteRange(left.value, right.value),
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
      return '沿用书签设置'
  }
  const target = Math.round(tempoBase.value * 0.75)
  return bpm.value === target ? '原速的 75%' : ''
})
const bar = computed(() => barAt(steps.value, current.value))
const starter = catalog.find((c) => c.id === 'mozart')!
const leaveWarning = computed(() => {
  if (revisionEditor.value?.dirty) return '曲谱的音高或时值尚未保存，离开会放弃本次修改。'
  const warning = take.warning()
  if (warning) return warning
  if (editor.value?.draftFailed) return '本机未能保存编辑草稿，离开后将丢失改动。'
  if (sheet.value && (category.value.trim() !== sheet.value.category || draftChanged.value))
    return '当前曲谱还有未保存的分类、书签或批注。'
  return ''
})
function cancelPick() {
  picking.value = false
  first.value = undefined
}
function prepareLeave() {
  toolsView.value?.stopHistory()
  stopNote()
  revisionEditor.value?.stop()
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
      replayHint.value = recordScores.value
        ? '本遍没有可回听的录音。下次评分已开启录音。'
        : '本遍没有可回听的录音。下次评分前打开「录下本次练习」，就能点音符回听。'
    } else if (noteClip.value) replayHint.value = '这个音符超出了本遍的录音范围。'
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
  editing.value = false
  drawer.value = false
  revealTransport()
}
function startRevision() {
  if (!sheet.value || judging.value || savingMark.value || revising.value) return
  protectTake(() => {
    closePanel()
    pause()
    cancelPick()
    editing.value = false
    if (guided.value?.stage === 'practice') guided.value.stage = 'ready'
    revising.value = true
  })
}
function closeRevision() {
  revising.value = false
  revealTransport()
}
async function saveRevision(result: ScoreRevision, copy: boolean) {
  const original = sheet.value
  if (!original || !revising.value) return
  const position = remapRange(practicePosition(), result)
  const source = rangeSource.value
  const session = guided.value
  const revised = remapSheet(original, result)
  revised.time = Date.now()
  if (copy) {
    revised.id = newId()
    revised.name = original.name.replace(/\.(musicxml|mxl|xml|midi?)$/i, '').slice(0, 80) + ' · 副本'
  }
  // The revision is private to the editor until IndexedDB commits it.
  await put(revised)
  if (sheet.value !== original || !revising.value) return
  sheets.value = [revised, ...sheets.value.filter((s) => s.id !== revised.id)]
  removed = false
  sheet.value = revised
  steps.value = revised.steps
  name.value = revised.name
  feedback.value = {}
  issues.value = {}
  problem.value = ''
  restorePractice(position, source)
  // The range watcher clears the guide. Restore its exit point as well as
  // the current phrase, without reapplying the default tempo and repeats.
  if (session)
    guided.value = {
      ...session,
      stage: 'listen',
      before: remapRange(session.before, result),
    }
  notice.value = copy ? '已另存副本，保留原练习设置。' : '曲谱已更新，保留原练习设置。'
  closeRevision()
}
async function openEditor(source?: EditorSource) {
  revising.value = false
  guided.value = undefined
  if (judging.value) judge.value?.stop()
  closePanel()
  focused.value = false
  pause()
  cancelPick()
  editorSource.value = source
  if (source) problem.value = ''
  editing.value = true
  drawer.value = false
  await nextTick()
  root.value?.scrollIntoView({ block: 'start' })
  editor.value?.focusInput()
}
async function browseLibrary(catalog = graded.value) {
  if (drill.value) returnDrill()
  revising.value = false
  if (judging.value) judge.value?.stop()
  closePanel()
  focused.value = false
  pause()
  cancelPick()
  editing.value = false
  if (removed) {
    detachTrack()
    steps.value = []
    sheet.value = undefined
    parts.value = []
    name.value = ''
    notice.value = ''
    workspace = undefined
    resumeMark.value = undefined
    removed = false
  }
  if (!catalog && (!sheets.value.some((s) => s.star) || (sheet.value && !sheet.value.star)))
    catalog = true
  if (catalog !== graded.value) filters.value = initialFilters()
  graded.value = catalog
  drawer.value = true
  await nextTick()
  root.value?.closest('main')?.scrollTo(0, 0)
  const selector = catalog ? '[aria-label="分级筛选"]' : '.my-scores'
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
  editing.value = false
  drawer.value = false
  revealTransport()
}
function closeEditor() {
  if (editorSource.value) void browseLibrary(graded.value)
  else if (sheet.value) returnToScore()
  else void browseLibrary()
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
      label: customName ? mark.name : '练习书签',
      title: target.name,
      detail:
        count === 1
          ? [customName ? bars : mark.name || bars, mark.bpm + ' BPM', practicePlan(mark)].join(' · ')
          : count + ' 个书签 · 选择一段继续练习',
      action: '继续慢练',
      markCount: count,
    }
  }
  const activeSheet = sheet.value ?? resumeMark.value?.data
  if (activeSheet) {
    const position = sheet.value ? current.value : resumeMark.value!.mark.position
    const tempo = sheet.value ? bpm.value : resumeMark.value!.mark.bpm
    return {
      label: sheets.value.some((s) => s.id === activeSheet.id) ? '正在练习' : '当前预览',
      title: activeSheet.name,
      detail:
        '第 ' +
        activeSheet.steps[position].bar +
        ' 小节 · 第 ' +
        (position + 1) +
        ' 音 · ' +
        tempo +
        ' BPM',
      action: '返回看谱',
    }
  }
  const s = pick.value
  if (s)
    return {
      label: s.star ? '收藏曲谱' : '我的曲谱',
      title: s.name,
      detail: [s.category, pitchRange(s), s.bpm + ' BPM'].filter(Boolean).join(' · '),
      action: '打开曲谱',
    }
  return {
    label: '入门谱例',
    title: starter.name,
    detail: '先听示范，再跟着节拍练习',
    action: '打开入门谱例',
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
let removed = false
function restoreLoop(mark?: PracticePosition) {
  const prefs = readLoopPrefs(mark)
  repeatCount.value = prefs.repeatCount
  restSeconds.value = prefs.restSeconds
}
function practicePosition(): PracticePosition {
  return { ...selectedRange(), position: current.value }
}
function leaveDesk() {
  if (!sheet.value) return
  if (removed) {
    workspace = undefined
    return
  }
  workspace = {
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
  chooseEdition(target ?? edition(starter))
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
  if (!reading) recording.enabled = false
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
  openEditor,
  openLibrary,
  openReader,
  browseLibrary,
  leaveWarning,
  editing,
  discardEdits,
})
function show(data: Sheet, saved = false) {
  recordNext.value = false
  recordScores.value = true
  take.clear()
  recording.enabled = false
  guided.value = undefined
  removed = false
  closePanel()
  cancelPick()
  if (sheet.value && sheet.value.id !== data.id) {
    mic.value = false
    if (scoring.value) mode.value = 'beat'
  }
  restoreLoop()
  feedback.value = {}
  shift.value = 0
  freeOctave.value = false
  editing.value = false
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
  category.value = data.category
  deleting.value = false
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
function openPart(n: number) {
  part.value = n
  const v = parts.value[n]
  show({
    id: crypto.randomUUID(),
    kind: 'sheet',
    time: Date.now(),
    name: filename.value + (parts.value.length > 1 ? ' · ' + v.name : ''),
    category: '',
    star: false,
    marks: [],
    steps: v.steps,
    parts: parts.value.filter((_, i) => i !== n),
    bpm: v.bpm,
  })
}

async function save(change: Partial<Sheet> = {}, msg = '曲谱已保存。选段、速度和循环需另存为书签。') {
  if (!sheet.value) return
  problem.value = ''
  const data = { ...sheet.value, category: category.value.trim(), ...change }
  try {
    await put(data)
    if (sheet.value?.id === data.id) {
      removed = false
      sheet.value = data
      notice.value = msg
    }
    await refresh()
    return sheet.value?.id === data.id
  } catch {
    if (sheet.value?.id === data.id) problem.value = '保存失败，请检查存储空间。'
  }
}
async function erase() {
  if (!sheet.value) return
  try {
    const id = sheet.value.id
    if (!(await book.eraseSheet())) throw Error()
    if (workspace?.mark.id === id) workspace = undefined
    if (resumeMark.value?.data.id === id) resumeMark.value = undefined
    if (sheet.value?.id === id) {
      removed = true
      deleting.value = false
      notice.value = '已从曲谱库移除，当前仍可预览。'
    }
    await refresh()
  } catch {
    problem.value = '未能删除曲谱。'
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
const hasPracticeLinks = computed(
  () =>
    onStand.value &&
    saved.value &&
    !focused.value &&
    !guided.value &&
    !judging.value &&
    (customPractice.value || !!sheet.value?.marks.length),
)
const customPractice = computed(
  () =>
    !full.value ||
    bpm.value !== tempoBase.value ||
    !loop.value ||
    repeatCount.value > 0 ||
    restSeconds.value > 0,
)
async function storeBookmark(mark: Mark, index?: number) {
  if (!sheet.value || savingMark.value) return
  const updated = sheet.value.marks.slice()
  updated[index ?? updated.length] = mark
  savingMark.value = true
  const ok = await save(
    { marks: updated },
    index === undefined ? '练习已存为书签。下次点曲名旁的书签恢复。' : '书签已更新，练习设置保持不变。',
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
  const prefix = guided.value && phraseNumber.value ? '第 ' + phraseNumber.value + ' 句 · ' : ''
  void storeBookmark({ ...selectedRange(), name: prefix + rangeTitle.value })
}
async function removeMark(i: number) {
  if (!sheet.value || savingMark.value || edited.value) return
  savingMark.value = true
  await save({ marks: sheet.value.marks.filter((_, j) => j !== i) }, '已删除书签。')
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
  notice.value = '已恢复书签「' + m.name + '」的选段、速度和循环设置。'
}
function seek(i: number) {
  closePanel()
  if (recording.active) endTake()
  pause()
  if (guided.value?.stage === 'practice') guided.value.stage = 'ready'
  lap.value = 0
  resumePlay = false
  paper.value?.follow()
  beat.value = steps.value[Math.max(left.value, Math.min(i, right.value))].start
}
const otherScores = computed(() => sheet.value?.parts ?? [])
function switchPart(index: number) {
  const current = sheet.value
  const next = otherScores.value[index]
  if (!current || !next) return
  const track = parts.value.findIndex((p) => p.steps === next.steps)
  if (track >= 0) return protectTake(() => openPart(track))
  protectTake(() =>
    show({
      ...current,
      id: newId(),
      name: next.name,
      steps: next.steps,
      parts: [
        { name: current.name, steps: steps.value, bpm: bpm.value },
        ...otherScores.value.filter((_, i) => i !== index),
      ],
      marks: [],
      locks: {},
      breaths: [],
    }),
  )
}
async function updateLibrary(changes: Sheet[]) {
  await saveGroup(changes)
  // Merge metadata only. A preview can have unsaved breath marks and an active loop.
  const active = changes.find((s) => s.id === sheet.value?.id)
  if (sheet.value && active) sheet.value = { ...sheet.value, star: active.star, tags: active.tags }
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
    openPart(0)
  } catch (e) {
    if (ticket === load) {
      closePanel()
      problem.value = (e as Error).message
    }
  }
}

watch(instrument, (i) => {
  pause()
  shift.value = 0
  freeOctave.value = false
  try {
    preferences.setItem(readingKey, storeInstrument(preferences.getItem(readingKey), i))
  } catch {
    notice.value = '无法保存读谱对象。'
  }
})
watch(
  [mode, mic],
  ([m, withMic], [previous]) => {
    if (m !== previous) recordNext.value = false
    if (recording.active && !guided.value) endTake()
    pause()
    playerError.value = ''
    lap.value = 0
    resumePlay = false
    rhythm.value.mode = playbackMode(m, !withMic && rhythm.value.mode === 'challenge')
  },
  { flush: 'sync', immediate: true },
)
function standard() {
  mode.value = 'beat'
  mic.value = true
}
function toggleScoring() {
  tools.value = undefined
  if (scoring.value) {
    mic.value = false
    return
  }
  // Keep the displayed phrase and tempo. Exiting
  // via freeReading() would restore the selection from before slow practice.
  if (recording.active) endTake()
  guided.value = undefined
  standard()
  seek(left.value)
}
function gradingClock({ origin, audible }: { origin: number; audible: boolean }) {
  if (!judging.value) return
  startClock('grading', { origin, audible })
}
const recordingSource = computed(() => ({
  id: sheet.value?.id ?? '',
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
    !scoring.value &&
    !preview.value &&
    !recording.seconds &&
    (guided.value
      ? guided.value.stage === 'practice'
      : (playing.value && !!timing.value) || recording.active),
)
function toggleInput() {
  if (!sheet.value || recording.pending || judging.value) return
  if (!showInput.value) {
    if (scoring.value) recordScores.value = !recordScores.value
    else recordNext.value = !recordNext.value
    return
  }
  if (!playing.value) {
    if (recording.active) recording.paused = !recording.paused
    else recording.enabled = !recording.enabled
    return
  }
  if (player && timing.value) void take.toggleInput(player, recordingSource.value)
}
function startClock(
  kind: 'follow' | 'preview' | 'grading',
  grading?: { origin: number; audible: boolean },
) {
  take.stopReplay()
  const score = meter.value
  const position = kind === 'follow' ? Math.max(0, beat.value - score.start) : 0
  const settings = { ...rhythm.value }
  if (guided.value) {
    // Keep the guided beat and count-in local to this player, not the user's defaults.
    settings.mode = 'beat'
    settings.lead = 'bar'
  }
  const sound = kind === 'preview' || (kind === 'follow' && settings.mode === 'demo')
  if (kind === 'follow' && !resumePlay) firstBar = score.at(position, lap.value).bar
  if (kind === 'preview') settings.audible = false
  const wantsMic = drill.value
    ? false
    : recording.active
      ? !recording.paused
      : guided.value
        ? recording.enabled
        : recordNext.value
  if (kind === 'follow') recordNext.value = false
  if (grading) {
    settings.audible = grading.audible
    settings.mode = 'beat'
  }
  playerError.value = ''
  preview.value = kind === 'preview'
  playing.value = kind === 'follow'
  loadingAudio.value = sound
  const session = new ScorePlayer(
    {
      meter: score,
      rhythm: settings,
      bpm: bpm.value,
      loop: kind === 'follow' && loop.value,
      repeatCount: kind === 'follow' ? repeatCount.value : 0,
      restSeconds: kind === 'follow' ? restSeconds.value : 0,
      restRemaining: kind === 'follow' && resumePlay ? pausedRest : 0,
      position,
      lap: kind === 'follow' ? lap.value : 0,
      firstBar,
      originMs: grading?.origin,
      recorder:
        kind === 'follow' && sheet.value && !recording.seconds && wantsMic
          ? take.start(recordingSource.value)
          : undefined,
      lead:
        kind === 'preview' || (kind === 'follow' && resumePlay)
          ? 0
          : leadLength(score, position, settings.lead),
      load: sound
        ? (c, alive) =>
            prepareDemo(
              c,
              steps.value,
              left.value,
              right.value,
              props.a4,
              resolveTone(settings.voice, instrument.value),
              recommended.value,
              alive,
            )
        : undefined,
    },
    {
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
        resumePlay = false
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
            ? '耳机节拍中断，评分仍在继续。'
            : '播放中断，请检查音频输出设备、音色和选段长度后重试。')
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
  const title = settings?.name ?? (d.cumulative ? d.title : '第 ' + (index + 1) + ' 句')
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
    playerError.value = '这段只有休止符，请选择包含音符的片段。'
    return
  }
  const settings =
    source === 'bookmark'
      ? before
      : { bpm: practiceTempo(tempoBase.value * 0.75), loop: true, repeatCount: 2, restSeconds: 0 }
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
  if (session) recordNext.value = false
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
  if (scoring.value) {
    if (judging.value) return judge.value?.stop()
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
    resumePlay = false
    playerError.value = ''
    if (!document.activeElement?.closest('.beat-settings')) paper.value?.focus()
    if (mode === 'challenge') {
      rhythm.value.audible = true
      if (!rhythm.value.volume) rhythm.value.volume = 65
    }
  },
)
watch(
  [bpm, loop, rhythm, repeatCount, restSeconds],
  () => {
    if (guided.value) return
    if (playing.value || preview.value) {
      player?.update(
        bpm.value,
        playing.value && loop.value,
        {
          ...rhythm.value,
          audible: !preview.value && rhythm.value.audible,
        },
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
      notice.value = '本次节拍设置未能保存。'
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
function hidden() {
  if (document.hidden) {
    stopNote()
    if (judging.value) judge.value?.stop()
    pause()
  }
}
function readerKeys(e: KeyboardEvent) {
  if (revising.value || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]'))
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
  if (!onStand.value || judging.value || editing.value || e.metaKey || e.altKey || e.ctrlKey) return
  const target = e.target as HTMLElement
  if (
    target.isContentEditable ||
    target.closest?.('input,select,textarea,[role=textbox],[role=slider]')
  )
    return
  if (!focused.value && target !== document.body && !target.closest?.('.session,.score-head,.reader'))
    return
  if (e.key === 'PageDown' || e.key === 'PageUp') paper.value?.turn(e.key === 'PageDown' ? 1 : -1)
  else if (e.key.toLowerCase() === 'r' && !e.shiftKey && showInput.value && playing.value) {
    if (!e.repeat && !recording.pending) toggleInput()
  } else if (e.key.toLowerCase() === 'f' && !e.repeat) toggleFocus()
  else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '0')
    paper.value?.changeZoom(e.key === '0' ? 0 : e.key === '-' ? -1 : 1)
  else if (toolsView.value?.preparing && e.code === 'Space' && !target.closest?.('button,summary,a')) {
    if (!e.repeat) toolsView.value.start()
  } else if (picking.value || tools.value) return
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    seek(current.value + (e.key === 'ArrowRight' ? 1 : -1))
  else if (e.code === 'Space' && !target.closest?.('button,summary,a')) {
    if (scoring.value) return
    if (!e.repeat) {
      if (recording.replaying) take.stopReplay()
      else toggle()
    }
  } else return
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
    <RevisionEditor
      v-if="revising && sheet"
      ref="revisionEditor"
      :sheet="sheet"
      :position="current"
      :bpm="bpm"
      :instrument="instrument"
      :tone="resolveTone(rhythm.voice, instrument)"
      :a4="a4"
      :stored="saved"
      :commit="saveRevision"
      @cancel="closeRevision"
    >
      <slot v-if="!focused" name="navigation" />
    </RevisionEditor>
    <div
      v-else-if="!drawer"
      :inert="judging"
      class="score-head"
      :class="{ loaded: onStand }"
      :data-tauri-drag-region="onStand ? 'deep' : undefined"
    >
      <slot v-if="onStand && !focused" name="navigation" />
      <button
        v-if="onStand"
        class="back-library"
        aria-label="曲谱库"
        title="返回曲谱库"
        @click="protectTake(() => browseLibrary())"
      >
        <ArrowLeft :size="16" /><span>曲谱库</span>
      </button>
      <div class="score-title" :class="{ 'with-links': hasPracticeLinks }">
        <div class="title-line">
          <h2 :title="name">{{ editing ? '编辑曲谱' : name }}</h2>
          <small v-if="notice && !judging && !rangePanel" :title="notice" role="status">{{
            notice
          }}</small>
        </div>
        <div v-if="hasPracticeLinks" class="practice-links">
          <template v-if="customPractice">
            <button
              v-if="!currentBookmark"
              aria-label="保存这段练习"
              :title="'将' + rangeTitle + '、' + bpm + ' BPM 和循环设置存为书签'"
              :disabled="savingMark || picking"
              @click="savePractice"
            >
              <Bookmark :size="13" /><span class="link-full">保存这段练习</span
              ><span class="link-short">保存</span>
            </button>
            <span v-else class="saved-mark"><Bookmark :size="13" fill="currentColor" />已存为书签</span>
          </template>
          <button v-if="sheet?.marks.length" aria-label="从书签恢复练习" @click="openPanel('restore')">
            <span class="link-full">从书签恢复练习</span><span class="link-short">恢复书签</span
            ><ChevronDown :size="13" />
          </button>
        </div>
      </div>
      <template v-if="editing">
        <button v-if="sheet && !editorSource" class="link" @click="startRevision">
          <PencilLine :size="15" />编辑当前曲谱
        </button>
        <button class="link" @click="browseLibrary()"><ListMusic :size="16" />曲谱库</button>
        <button class="link" @click="closeEditor">收起曲谱编辑</button>
        <label class="import"
          ><FileUp :size="15" />导入曲谱<input
            type="file"
            accept=".musicxml,.xml,.mxl,.mid,.midi"
            aria-label="选择 MusicXML"
            @change="read"
        /></label>
      </template>
      <template v-if="onStand">
        <button
          class="tool-button"
          aria-label="曲谱选项"
          title="曲谱选项 · 导入、收藏、编辑与练唱"
          :disabled="!!drill"
          @click="openPanel('manage')"
        >
          <Ellipsis :size="17" />
        </button>
        <select
          :disabled="!!drill"
          v-model="instrument"
          class="object-picker"
          aria-label="跟谱对象"
          title="练习对象决定谱面提示和评分目标"
        >
          <option v-for="(title, id) in instruments" :key="id" :value="id">{{ title }}</option>
        </select>
        <div class="practice-mode" :inert="judgeState.pending || picking">
          <span v-if="guided" class="mode-name"
            ><Repeat2 :size="15" />{{ drill ? '专项练习' : '分句慢练' }}</span
          >
          <select v-else aria-label="曲谱练习模式" v-model="mode">
            <optgroup label="自主练习">
              <option v-for="k in ['free', 'demo', 'beat'] as const" :value="k" :key="k">
                {{ practiceModes[k] }}
              </option>
            </optgroup>
            <optgroup label="需要麦克风">
              <option v-for="k in ['wait', 'ramp'] as const" :value="k" :key="k">
                {{ practiceModes[k] }}
              </option>
            </optgroup>
          </select>
          <button
            v-if="!drill && (guided || (mode !== 'ramp' && mode !== 'wait'))"
            class="mic-choice"
            :aria-label="guided ? '本句评分' : '开麦评分'"
            :aria-pressed="scoring"
            :disabled="recording.saving || recording.pending || (!!guided && (playing || preview))"
            :title="
              scoring
                ? '关闭评分，返回节拍跟奏'
                : '保留选段和速度，切换到节拍跟奏。点「开始评分」才会打开麦克风。'
            "
            @click="toggleScoring"
          >
            <Mic :size="15" />{{ guided ? '本句评分' : scoring ? '评分已开' : '开麦评分' }}
          </button>
        </div>
        <button
          class="tool-button edit-note"
          aria-label="编辑曲谱"
          title="编辑曲谱 · 修改音高和时值"
          :disabled="savingMark || picking || !!drill"
          @click="startRevision"
        >
          <PencilLine :size="16" /><span>编辑</span>
        </button>
        <button
          class="tool-button"
          title="保存或恢复选段、速度和循环设置"
          aria-label="选段与书签"
          :disabled="!!drill"
          @click="openPanel('selection', true)"
        >
          <Bookmark :size="16" /><span>书签</span>
        </button>
        <button
          class="tool-button"
          title="练习工具 · 专项、分段、乐器、伴奏和回顾"
          aria-label="练习工具"
          :aria-expanded="!!tools"
          :disabled="toolsBlocked"
          @click="tools ? closeTools() : openTools()"
        >
          <SlidersHorizontal :size="16" /><span>工具</span>
        </button>
      </template>
      <button
        v-if="onStand"
        class="focus-toggle"
        @click="toggleFocus"
        :aria-keyshortcuts="focused ? 'Escape' : singleLine || editing || drawer ? undefined : 'F'"
        :title="focused ? '退出看谱 · Esc' : '收起侧栏和曲谱管理工具，放大阅读区'"
      >
        <Minimize2 v-if="focused" :size="16" /><Maximize2 v-else :size="16" />{{
          focused ? '退出看谱' : '专注看谱'
        }}<kbd aria-hidden="true" v-if="focused || (!singleLine && !editing && !drawer)">{{
          focused ? 'Esc' : 'F'
        }}</kbd>
      </button>
    </div>

    <LeaveDialog
      v-if="pendingDiscard"
      :warning="take.warning()"
      discard-label="放弃录音并继续"
      @stay="pendingDiscard = undefined"
      @discard="discardTake"
    />
    <p v-if="problem && !onStand" class="feedback" role="alert">{{ problem }}</p>
    <ScoreEditor
      :key="editorVersion"
      ref="editor"
      :inert="judging"
      v-model:open="editing"
      v-show="editing"
      :sheet="sheet"
      :source="editorSource"
      @open="
        (s) => {
          graded = true
          filters = initialFilters()
          show(s, true)
          refresh()
        }
      "
    />

    <ScoreLibrary
      v-if="drawer && libraryReady"
      v-model:graded="graded"
      v-model:filters="filters"
      :a4="a4"
      :sheets="sheets"
      :featured="{ ...featured, star: featuredSheet?.star }"
      :save-sheets="updateLibrary"
      @edit="openEditor"
      @read="read"
      @open="chooseEdition"
      @bookmarks="openBookmarks"
      @resume="openFeatured"
      @open-full="openFullScore"
    />

    <template v-if="steps.length">
      <div v-if="onStand && !revising && !judging && !saved" class="save-options preview-notice">
        <span>临时预览，关闭后不保留</span>
        <button class="link" :disabled="savingMark" @click="save()">保存曲谱</button>
        <span>只保存原谱</span>
        <template v-if="!guided">
          <button class="link save-practice" :disabled="savingMark || picking" @click="savePractice">
            <Bookmark :size="14" />保存这段练习
          </button>
          <span>同时保存曲谱，将选段、速度和循环存为书签</span>
        </template>
        <span v-else>练完后可将选段、速度和循环存为书签</span>
      </div>
      <div
        v-show="onStand && !revising"
        class="session"
        :class="{ 'with-tools': tools, 'with-drill': drill }"
      >
        <div v-if="!revising" class="stand" :class="{ 'paper-mode': !singleLine }">
          <div v-if="(playerError || problem) && !rangePanel" class="player-alert" role="alert">
            {{ playerError || problem }}
            <button class="link" aria-label="关闭练习提示" @click="problem = playerError = ''">
              <X :size="16" />
            </button>
          </div>
          <ScorePaper
            :practice-preview="toolPreview"
            :can-replay="canReplay"
            :replaying-index="noteClip ? recording.replayIndex : null"
            :instrument="instrument"
            :shift="shift"
            :free-octave="freeOctave"
            :breaths="breaths"
            :flags="flags"
            :feedback="paperMarks?.feedback ?? {}"
            @range="paperRange"
            v-if="!singleLine"
            ref="paper"
            :key="sheet?.id"
            :anchor="first"
            :picking="picking"
            :running="playing || preview || judging"
            :judging="judging"
            @legacy="singleLine = true"
            :errors="paperMarks?.errors ?? {}"
            :steps="steps"
            :current="current"
            :countdown="countdown"
            :left="picking ? 0 : left"
            :right="picking ? steps.length - 1 : right"
            @seek="point"
          />

          <template v-else>
            <div class="single-reader">
              <StaffView
                single-reader
                :practice-preview="toolPreview"
                :can-replay="canReplay"
                :replaying-index="noteClip ? recording.replayIndex : null"
                @multi="singleLine = false"
                :instrument="instrument"
                :shift="shift"
                :free-octave="freeOctave"
                :breaths="breaths"
                :flags="flags"
                :feedback="paperMarks?.feedback ?? {}"
                @range="paperRange"
                :anchor="first"
                :judging="judging"
                :picking="picking"
                :errors="paperMarks?.errors ?? {}"
                :steps="steps"
                :current="current"
                :countdown="countdown"
                :left="picking ? 0 : left"
                :right="picking ? steps.length - 1 : right"
                @seek="point"
              />
            </div>
          </template>
          <progress
            style="width: 100%"
            :max="to - from"
            :value="beat - from"
            aria-label="跟谱进度"
          ></progress>
        </div>
        <PracticeTools
          v-if="tools && sheet && onStand && !revising"
          ref="toolsView"
          :key="tools.id"
          :book="book"
          :top-d="topD"
          @store-sheet="save()"
          @review-playing="reviewPlayback"
          :initial="tools.tab"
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
          :warning="'当前音域为 C4–' + (topD ? 'D7' : 'C♯7') + '。' + rangeAdvice"
          :shift="shift"
          :free-octave="freeOctave"
          v-model:span="span"
          @close="closeTools"
          @start="startDrill"
          @breath="breath"
          @record="record"
          @atlas="atlas"
        >
          <PracticeBacking
            :track-name="trackName"
            v-model:track-tempo="trackTempo"
            v-model:offset-seconds="offsetSeconds"
            :parts="parts"
            :part="part"
            :other-scores="otherScores"
            :steps="steps"
            :beat="beat"
            :bpm="bpm"
            :instrument="instrument"
            :can-sync="!guided && !scoring && rhythm.mode === 'beat'"
            @attach="attachTrack"
            @detach="
              pause();
              detachTrack()
            "
            @part="(i) => protectTake(() => openPart(i))"
            @switch-part="switchPart"
            @seek="seek"
            @record="record"
          />
        </PracticeTools>
        <section
          class="practice-area"
          v-show="!toolsView?.browsingHistory && (!toolsView?.preparing || !toolPreview)"
          :class="{ 'phrase-practice': guided }"
          :aria-label="
            drill ? '专项练习' : guided ? (guided.starter ? '入门练习' : '分句慢练') : '演奏控制'
          "
        >
          <TakeControls
            v-if="recording.seconds && !judging"
            :note-replay="!!noteClip"
            :recording="recording"
            :disabled="judging || playing || preview"
            @replay="recording.replaying ? take.stopReplay() : take.replay()"
            @save="saveTake"
            @dismiss="dismissTake"
          />
          <span v-if="replayHint" class="pick-hint" role="status">
            {{ replayHint }}
            <button class="link" aria-label="关闭回听提示" @click="replayHint = ''">
              <X :size="16" />
            </button>
          </span>
          <span role="status" v-if="picking" class="pick-hint"
            >{{
              first === undefined
                ? '点选起点与终点，或在谱面上拖选。'
                : '起点为第 ' + (first + 1) + ' 音，再点终点。'
            }}
            <button class="link" @click="cancelPick">取消选段</button></span
          >
          <div
            class="cursor"
            :class="{ 'harp-hold': instrument === 'harmonica' && holdText && !challenge }"
            v-else
          >
            <div>
              <small
                class="beat-label"
                :data-phase="starting ? 'lead' : timing?.silent ? 'quiet' : 'normal'"
              >
                <template v-if="resting">休息 {{ resting }} 秒 · 第 {{ lap + 1 }} 遍</template>
                <template v-else-if="loadingAudio">准备示范…</template>
                <template v-else-if="starting">预备 · 还有 {{ starting }} 拍</template>
                <template v-else>第 {{ active.bar }} 小节 · 第 {{ pulse.beat }} 拍</template>
              </small>
              <div
                class="pulses"
                :aria-label="pulse.beats + '/' + 4 / pulse.unit + ' 拍'"
                :class="{ quiet: timing?.silent }"
              >
                <template v-if="pulse.beats <= 12">
                  <i
                    v-for="n in pulse.beats"
                    :key="n"
                    :class="{ down: n === 1, lit: n === pulse.beat }"
                    :data-accent="n === pulse.beat ? pulse.accent : undefined"
                  ></i>
                </template>
                <span v-else>{{ pulse.beat }}/{{ pulse.beats }}</span>
              </div>
              <button
                class="note-detail"
                :title="drill ? undefined : '查看音符详情'"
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
              title="查看口琴音域与移调建议"
              :disabled="toolsBlocked"
              @click="openTools('instrument')"
            >
              {{ rangeWarning }}
            </button>
            <span v-else-if="guide(current)" class="finger-guide" :title="guide(current)">{{
              guide(current)
            }}</span>
            <span v-if="challenge" class="challenge" :class="{ silent: timing?.silent }">{{
              playing && !starting && timing
                ? (!rhythm.audible || rhythm.volume === 0
                    ? '已静音 · '
                    : timing.silent
                      ? '静默 '
                      : '有声 ') +
                  (((pulse.bar - firstBar) % 2) + 1) +
                  '/2'
                : '响两小节 · 停两小节'
            }}</span>
            <span v-else-if="instrument === 'harmonica' && advice" class="advice" :title="advice">{{
              advice
            }}</span>
            <span v-else-if="instrument === 'voice' && breaths.includes(current)" class="advice"
              >换气</span
            >
            <span v-else-if="free && !preview" class="advice">← → 逐音</span>
            <span v-if="following !== undefined" class="up-next" :title="guide(following) || undefined"
              >下一音 <b>{{ upcoming(following) }}</b></span
            >
            <span v-else class="up-next">段末</span>
          </div>
          <div
            v-if="!guided && !judging && !picking"
            class="range-row"
            role="group"
            aria-label="练习范围"
          >
            <button
              class="scope"
              @click="openPanel('selection')"
              :title="'第 ' + (left + 1) + '–' + (right + 1) + ' 音 · 选择小节或乐句'"
            >
              {{ rangeTitle }} <ChevronDown :size="13" />
            </button>
            <button
              v-if="rangeSource !== 'cursor'"
              class="return-all"
              @click="retry(0, steps.length - 1, 'cursor')"
            >
              {{ full ? '取消选段' : '恢复全曲' }}
            </button>
            <button
              aria-label="上一句"
              title="上一句"
              :disabled="sectionIndex <= 0"
              @click="choosePhrase(-1)"
            >
              <ChevronLeft :size="15" />
            </button>
            <button
              @click="choosePhrase()"
              :disabled="sectionIndex < 0"
              :title="'第 ' + (sectionIndex + 1) + ' 句 / 共 ' + sections.length + ' 句'"
            >
              只练本句
            </button>
            <button
              aria-label="下一句"
              title="下一句"
              :disabled="sectionIndex < 0 || sectionIndex >= sections.length - 1"
              @click="choosePhrase(1)"
            >
              <ChevronRight :size="15" />
            </button>
            <button
              aria-label="点谱选段"
              title="点起点和终点，也可直接拖选。双击音符只练本小节。"
              @click="selectRange"
            >
              <ScanLine :size="15" /><span>选段</span>
            </button>
            <button
              v-if="rangeSource !== 'cursor'"
              :disabled="toolsBlocked"
              class="here"
              @click="openTools()"
              title="预览选段与衔接，免麦练这一处"
            >
              练这一处
            </button>
            <button
              class="tool-button slow-practice"
              :disabled="picking"
              :title="
                rangeSource === 'bookmark'
                  ? '按当前书签的速度和循环设置练习'
                  : (rangeSource === 'cursor' ? '练光标所在的乐句' : '练当前选段') +
                    '，默认原速的 75%，练两遍'
              "
              @click="protectTake(() => beginPractice())"
            >
              <Repeat2 :size="16" />分句慢练
            </button>
          </div>
          <ScoreJudge
            ref="judge"
            :book="book"
            @history="openTools('history')"
            @store-sheet="save()"
            :top-d="topD"
            :original-bpm="tempoBase"
            :meter-label="meterLabel"
            :lead-beats="countIn"
            :record="scoring && mode !== 'wait' && recordScores ? startScoreTake : undefined"
            :recorded-seconds="preview ? 0 : scoreSeconds"
            :playing-index="recording.replayIndex"
            @excerpt="take.replay"
            @close-report="take.stopReplay"
            @clock="gradingClock"
            :enabled="scoring"
            :drilling="!!drill"
            @practice="openTools('focus', true)"
            :instrument="instrument"
            :mode="gradingMode(mode)"
            @state="judgeState = $event"
            @shift="shift = $event"
            @free-octave="freeOctave = $event"
            @feedback="feedback = $event"
            @standard="standard"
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
          <template v-if="guided && drill">
            <div class="phrase-context drill-context">
              <b>{{ drill.joined ? '接回原句' : drill.title }}</b>
              <span
                >{{ rangeTitle }} ·
                {{
                  guided.stage === 'done'
                    ? '已练 ' + (loop ? repeatCount : 1) + ' 遍'
                    : drill.joined
                      ? '只练一遍'
                      : practicePlan(currentSettings)
                }}</span
              >
              <button class="link" :disabled="savingMark || savedDrill" @click="saveDrill">
                <Bookmark :size="14" />{{ savedDrill ? '已存难点' : '留作难点' }}
              </button>
              <button class="link" @click="returnDrill">回原位置</button>
            </div>
            <div class="transport guided-transport drill-bar">
              <button class="primary start" @click="toggle">
                <Pause v-if="playing || preview" :size="16" /><Play v-else :size="16" />
                {{
                  preview
                    ? '停止示范'
                    : playing
                      ? '暂停练习'
                      : guided.stage === 'done'
                        ? '再练一次'
                        : guided.stage === 'practice'
                          ? '继续练习'
                          : '开始练习'
                }}
              </button>
              <div class="transport-aux" v-if="extension">
                <span role="alert">{{ extension.label }} 含原选段外的音</span>
                <button @click="extension.run()">确认练习</button>
                <button @click="extension = undefined">取消</button>
              </div>
              <div class="transport-aux" v-else>
                <button v-if="!preview" :disabled="playing" @click="demonstrate">
                  <AudioLines :size="15" />听示范
                </button>
                <button :disabled="playing || preview" @click="joinDrill()">
                  {{ drill.joined ? '再练局部' : '接回原句试一次' }}
                </button>
                <button
                  v-if="!drill.joined && guided.before.bpm !== bpm && !playing && !preview"
                  :title="'按进入前的 ' + guided.before.bpm + ' BPM 接回原句试一次'"
                  aria-label="按进入前速度试"
                  @click="joinDrill(true)"
                >
                  按 {{ guided.before.bpm }} BPM 试
                </button>
                <button v-if="drill.next?.length" :disabled="playing || preview" @click="nextDrill">
                  {{ drill.cumulative ? '再加一句' : '下一段' }}<ChevronRight :size="14" />
                </button>
              </div>
              <span
                v-if="!extension && (playing || preview || drill.joined)"
                class="drill-progress"
                role="status"
              >
                {{
                  starting
                    ? '预备 ' + Math.ceil(starting)
                    : resting
                      ? '间隔 ' + resting + ' 秒'
                      : preview
                        ? '示范'
                        : playing
                          ? '第 ' + (lap + 1) + ' 遍'
                          : '接回原句'
                }}
                · {{ bpm }} BPM
              </span>
              <PracticeSettings
                v-else-if="!extension"
                compact
                :base="tempoBase"
                v-model:bpm="bpm"
                v-model:loop="loop"
                v-model:count="repeatCount"
                v-model:rest="restSeconds"
              />
            </div>
          </template>
          <PhrasePractice
            v-else-if="guided"
            v-model:record="recording.enabled"
            :recording="recording"
            :counting-in="!!starting"
            :stage="guided.stage"
            :starter="guided.starter"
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
            :saved="!!currentBookmark"
            :saving="savingMark"
            @toggle="toggle"
            @listen="demonstrate"
            @move="(direction) => protectTake(() => movePhrase(direction), guided?.stage !== 'done')"
            @save="savePractice"
            @exit="protectTake(freeReading)"
            @toggle-input="toggleInput"
            @finish-recording="endTake"
          >
            <PracticeSettings
              compact
              v-model:bpm="bpm"
              v-model:loop="loop"
              v-model:count="repeatCount"
              v-model:rest="restSeconds"
              :base="tempoBase"
            />
          </PhrasePractice>
          <ScoreTransport
            v-if="!guided"
            :mode="mode"
            v-model:bpm="bpm"
            :recording="recording.active && !scoring"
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
            :silent="!!timing?.silent"
            :scoring="scoring"
            :pending="judgeState.pending || recording.pending"
            :busy="judging"
            :ready="judgeState.ready && !recording.saving"
            @toggle="toggle"
            @preview="demonstrate"
            @reset="reset"
            @finish="endTake"
          >
            <RecordingControl
              v-if="!free && mode !== 'wait' && (scoring || !recording.seconds)"
              :recording="recording"
              :playing="playing"
              :scoring="scoring"
              :judging="judging"
              :counting-in="scoring ? !recording.elapsed : !!starting"
              :armed="scoring ? recordScores : recordNext"
              :idle="!showInput"
              :disabled="preview || loadingAudio"
              @toggle="toggleInput"
            />
          </ScoreTransport>
          <p v-if="recording.error" class="feedback" role="alert">{{ recording.error }}</p>
        </section>
      </div>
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
              :aria-label="choosingPractice ? '返回曲谱库' : '返回跟谱控制'"
              @click="dismissPanel"
            >
              <X :size="20" />
            </button>
          </div>
          <template v-if="rangePanel !== 'manage'">
            <template v-if="rangePanel === 'selection'">
              <div class="inspected">
                <strong
                  >第 {{ active.bar }} 小节 · 第 {{ current + 1 }} 音　{{ active.name }}　{{
                    Number(active.length.toFixed(3))
                  }}
                  ♩</strong
                >
                <span v-if="rangeWarning || guide(current) || holdText"
                  >{{ rangeWarning || guide(current) }} {{ holdText }}</span
                >
                <small>{{ noteValue }}</small>
                <small v-if="flags[current]" class="annotation">{{ flags[current].text }}</small>
                <small v-if="issues[current]">{{ issues[current] }}</small>
                <div v-if="active.midi !== null" class="note-actions">
                  <button class="link" @click="startRevision"><PencilLine :size="15" />编辑此音</button>
                  <button class="link" @click="hearNote">
                    <AudioLines :size="15" />{{ hearing ? '停止试听' : '试听此音' }}
                  </button>
                  <button class="link" @click="atlas()"><BookOpen :size="15" />查这个音</button>
                </div>
                <small v-if="noteError" role="alert">{{ noteError }}</small>
              </div>
              <div class="selection-heading">
                <b>{{ full ? '全曲' : '选段' }} · 第 {{ left + 1 }}–{{ right + 1 }} 音</b>
                <small>{{ Math.ceil(((to - from) * 60) / bpm) }} 秒 / 遍</small>
                <button class="link" @click="selectRange">点谱选段</button>
              </div>
              <div :inert="picking">
                <div class="tools">
                  <button :disabled="!bar?.left" @click="chooseBar(-1)">上一小节</button>
                  <button @click="chooseBar(0)">只练本小节</button>
                  <button :disabled="!bar || bar.right >= steps.length - 1" @click="chooseBar(1)">
                    下一小节
                  </button>
                  <button
                    :disabled="rangeSource === 'cursor'"
                    @click="retry(0, steps.length - 1, 'cursor')"
                  >
                    恢复全曲
                  </button>
                </div>
                <small>可在谱面直接拖选，双击音符只练所在小节。点击下方乐句即可循环。</small>
                <div class="tools phrase-list">
                  <button
                    v-for="(p, i) in sections"
                    :key="p.left"
                    :aria-pressed="p.left === left && p.right === right"
                    @click="retry(p.left, p.right)"
                  >
                    第 {{ i + 1 }} 句 · {{ steps[p.left].bar }}–{{ steps[p.right].bar }} 小节
                  </button>
                </div>
                <div class="bounds" :inert="judging" v-memo="[steps, left, right, judging]">
                  <label
                    >从<select v-model="left" aria-label="选段起点">
                      <option v-for="(s, i) in steps" :key="i" :value="i" :disabled="i > right">
                        {{ s.bar }} 小节 · {{ i + 1 }} {{ s.name }}
                      </option>
                    </select></label
                  >
                  <label
                    >到<select v-model="right" aria-label="选段终点">
                      <option v-for="(s, i) in steps" :key="i" :value="i" :disabled="i < left">
                        {{ s.bar }} 小节 · {{ i + 1 }} {{ s.name }}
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
              aria-label="选段书签"
            >
              <template v-if="rangePanel === 'selection'">
                <div class="mark-summary">
                  <b>{{ edited ? '编辑书签' : '保存为书签' }}</b>
                  <span
                    >{{ rangeLabel(markSettings.left, markSettings.right) }} ·
                    {{ markSettings.bpm }} BPM · {{ loopSummary(markSettings) }}</span
                  >
                </div>
                <small v-if="edited">只更新名称、难点和批注，保留原选段、速度和循环设置。</small>
                <small v-else
                  >{{
                    saved ? '' : '曲谱将一并入库。'
                  }}下次点曲谱旁的书签，恢复选段、速度和循环设置。</small
                >
                <div class="mark-editor">
                  <input
                    ref="markInput"
                    v-model="markName"
                    maxlength="36"
                    aria-label="书签名"
                    placeholder="书签名（可选）"
                  />
                  <label><input type="checkbox" v-model="difficult" />标记难点</label>
                  <button v-if="edited || draftChanged" @click="editMark()" class="cancel-mark">
                    取消
                  </button>
                  <button class="primary" @click="bookmark">
                    {{ edited ? '更新书签' : '保存这段练习' }}
                  </button>
                </div>
                <textarea
                  v-model="memo"
                  aria-label="选段批注"
                  maxlength="180"
                  rows="2"
                  placeholder="批注（可选）"
                />
                <b v-if="sheet.marks.length" class="restore-title">点击书签恢复练习</b>
              </template>
              <template v-else>
                <b>{{ name }}</b>
                <small v-if="choosingPractice"
                  >沿用书签的速度和循环设置，选好后可听示范或直接跟练。</small
                >
                <small v-else>选择书签，回到选段起点并恢复速度和循环设置。</small>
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
                      m.difficult ? '难点 · ' : ''
                    }}{{ m.name }}</span
                  >
                  <small :id="'mark-settings-' + i">{{ bookmarkSummary(m) }}</small>
                  <small v-if="m.memo">{{ m.memo }}</small>
                </button>
                <button
                  v-if="!choosingPractice"
                  :disabled="draftChanged"
                  :aria-label="'编辑书签 ' + m.name"
                  title="编辑名称与批注"
                  @click="editMark(i)"
                >
                  <PencilLine :size="15" />
                </button>
                <button
                  v-if="!choosingPractice"
                  :disabled="!!edited"
                  :aria-label="'删除书签 ' + m.name"
                  title="删除书签"
                  @click="removeMark(i)"
                >
                  <X :size="16" />
                </button>
              </div>
            </section>
          </template>
          <template v-else>
            <div class="tools">
              <button @click="sing"><MicVocal :size="15" />用这首谱练唱</button>
            </div>
            <div class="tools">
              <button class="link" @click="startRevision"><PencilLine :size="15" />编辑当前曲谱</button>
              <button
                class="link"
                aria-label="简谱与五线谱编辑"
                @click="protectTake(() => openEditor())"
              >
                简谱录入与高级编辑
              </button>
              <button class="link" @click="protectTake(() => browseLibrary())">
                <ListMusic :size="15" />曲谱库 · {{ sheets.length }}
              </button>
              <label class="import"
                ><FileUp :size="15" />导入曲谱<input
                  type="file"
                  accept=".musicxml,.xml,.mxl,.mid,.midi"
                  aria-label="选择 MusicXML"
                  @change="(event) => protectTake(() => read(event))"
              /></label>
            </div>
            <div class="tools" v-if="sheet">
              <input
                aria-label="曲谱分类"
                v-model="category"
                maxlength="32"
                placeholder="分类，如基本功"
              />
              <button class="link" @click="save()">{{ saved ? '更新曲谱' : '保存曲谱' }}</button>
              <button
                class="link"
                :aria-pressed="sheet.star"
                @click="save({ star: !sheet.star }, sheet.star ? '已取消收藏。' : '已收藏曲谱。')"
              >
                {{ sheet.star ? '★ 已收藏' : '☆ 收藏' }}
              </button>
              <small v-if="deleting && saved"
                >移除曲谱时会清除本曲的评分记录，保留录音库中的录音。</small
              >
              <button
                class="link"
                v-if="saved"
                :disabled="book.busy"
                @click="deleting ? erase() : (deleting = true)"
              >
                {{ deleting ? '确认移除曲谱' : '移除曲谱' }}
              </button>
              <button v-if="deleting" @click="deleting = false">取消</button>
            </div>
            <details class="lab" v-if="sheet" :inert="judging">
              <summary>曲目信息 · {{ pitchRange(sheet) }} · {{ tempoBase }} BPM</summary>
              <template v-if="work"
                ><p>{{ work.author }} · {{ work.source }} · {{ work.form }}</p>
                <p>{{ study[work.id][3] }} {{ work.guide }} {{ work.harmony }}</p>
                <p v-if="instrument === 'harmonica'"><b>难点与换气　</b>{{ study[work.id][2] }}</p>
              </template>
            </details>
          </template>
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
.import {
  position: relative;
  background: var(--green);
  color: white;
  border-radius: 20px;
  padding: 10px 20px;
  overflow: hidden;
}
.import:focus-within {
  outline: 3px solid #da9b47;
}
.import input {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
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
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 18px;
}
.score-head .link,
.score-head .import {
  font-size: 13px;
  white-space: nowrap;
}
.score-head .import {
  padding: 8px 12px;
  border-radius: 9px;
  gap: 6px;
}
.score .save-options,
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
  min-height: 44px;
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
.score .practice-mode button,
.score .object-picker {
  font: inherit;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 6px 10px;
  font-weight: 540;
  font-size: 13px;
  height: 33px;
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
  height: 26px;
}
.score .practice-mode button,
.score .score-head .tool-button,
.score .score-head .focus-toggle {
  background: transparent;
  border-color: transparent;
}
.score .practice-mode .mic-choice {
  color: var(--green);
  border-color: color-mix(in srgb, var(--green) 42%, var(--line));
  margin-left: 3px;
  font-weight: 650;
}
.score .score-head button:enabled:hover,
.score .practice-mode .mic-choice:hover:enabled {
  color: var(--green);
  background: var(--sea);
}
.score .practice-mode .mic-choice[aria-pressed='true'] {
  color: var(--panel);
  background: var(--green);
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
.score .save-options {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin: 0 0 7px;
  font-size: 12px;
  line-height: 18px;
}
.score .save-options .link {
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 8px;
  border-radius: 7px;
  color: var(--green);
  background: var(--sea);
  font-weight: 600;
}
.save-options .link:enabled:hover {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.preview-notice .save-practice {
  margin-left: 12px;
}

.with-links .title-line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.with-links .title-line small {
  min-width: 0;
  flex: 1;
}
.with-links .title-line h2 {
  font-size: 16px;
  line-height: 21px;
}
.practice-links,
.practice-links button,
.practice-links span {
  display: flex;
  align-items: center;
  white-space: nowrap;
  gap: 4px;
  font-size: 12px;
  color: var(--green);
  font-weight: 560;
}
.practice-links {
  gap: 12px;
  height: 22px;
  container-type: inline-size;
}
.practice-links button {
  height: 100%;
  border-radius: 4px;
}
.practice-links button:hover {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.practice-links span {
  color: var(--muted);
}
.practice-links button span {
  color: inherit;
}
.practice-links .link-short {
  display: none;
}
@container (width < 200px) {
  .practice-links button:not(:only-child) .link-full {
    display: none;
  }
  .practice-links button:not(:only-child) .link-short {
    display: inline;
  }
}
.session {
  flex: 1 1 0;
  min-height: 0;
  min-width: 0;
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto auto;
}
:global(.shell:has(.score.on-stand .session:is(.with-tools, .with-drill))) {
  grid-template-columns: minmax(0, 1fr);
}
:global(.shell:has(.score.on-stand .session:is(.with-tools, .with-drill)) > aside) {
  display: none;
}
:global(.desktop:has(.session:is(.with-tools, .with-drill)) .score.on-stand .score-head) {
  padding-left: 92px;
}
.session.with-tools {
  grid-template-columns: minmax(0, 1fr) clamp(304px, 29vw, 360px);
  column-gap: 12px;
}
.session.with-tools > .practice-area {
  grid-column: 1/-1;
}
.score .score-head .tool-button[aria-expanded='true'] {
  background: var(--sea);
  color: var(--green);
}
.drill-context {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  justify-content: flex-end;
}
.drill-context b {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drill-context > :not(b) {
  flex: none;
}
.drill-progress {
  margin-left: auto;
  font-size: 13px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
@container stand (width < 850px) {
  .drill-context span {
    display: none;
  }
  .drill-context {
    gap: 7px;
  }
}
.stand {
  display: contents;
}
.practice-area {
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  box-shadow: 0 2px 6px #22194c06;
  padding: 0 12px;
}
.practice-area > .judge,
.practice-area :deep(.transport),
.practice-area > .feedback,
.practice-area > .take-controls,
.practice-area > .pick-hint,
.practice-area:not(:has(> .range-row, > .phrase-context)) .cursor {
  grid-column: 1/-1;
}
.practice-area :deep(.transport) {
  min-width: 0;
  display: flex;
  gap: 12px;
  align-items: center;
  min-height: 58px;
  border-top: 1px solid var(--line);
  outline: none;
}
.practice-area :deep(.transport-aux) {
  display: flex;
  gap: 6px;
  align-items: center;
}
.practice-area :deep(.transport-aux button),
.practice-area :deep(.start) {
  display: inline-flex;
  justify-content: center;
  height: 36px;
  color: var(--ink);
  font-size: 13px;
  font-weight: 590;
  gap: 5px;
  padding-inline: 11px;
  white-space: nowrap;
  border-radius: 9px;
  background: var(--surface);
}
.practice-area :deep(.transport-aux button:enabled:hover),
.practice-area :deep(.transport-aux button[aria-pressed='true']) {
  background: var(--sea);
  color: var(--green);
}
.practice-area :deep(.transport-aux .restart) {
  padding: 0 9px;
}
.practice-area :deep(.transport:not(.guided-transport) .transport-aux button:last-child) {
  min-width: 96px;
}
.practice-area :deep(button.start.primary) {
  flex: none;
  height: 40px;
  min-width: 112px;
  padding: 0 14px;
  font-size: 14px;
  font-weight: 660;
  color: white;
  background: var(--green);
  gap: 7px;
  border-radius: 10px;
}
:root[data-theme='night'] .practice-area :deep(button.start.primary) {
  color: #1c1534;
  background: #bdaaff;
}
.practice-area :deep(.start:enabled:hover) {
  filter: brightness(1.08);
}
.practice-area > .feedback {
  order: -1;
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
.stand > progress::-webkit-progress-bar {
  background: var(--surface);
  border-radius: 4px;
}
.stand > progress::-webkit-progress-value {
  background: var(--accent);
  border-radius: 4px;
}
.single-reader {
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
}
.cursor > div {
  gap: 10px;
  flex: none;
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
.range-row {
  display: flex;
  align-items: center;
  gap: 3px;
}
.range-row button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 570;
  padding-inline: 8px;
  height: 30px;
  border-radius: 7px;
  color: var(--ink);
}
.range-row .scope {
  max-width: 143px;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--green);
}
.range-row .here,
.range-row .return-all {
  color: var(--green);
  font-size: 12px;
}
.range-row button:hover:enabled {
  background: var(--surface);
  color: var(--green);
}
.range-row [aria-label='上一句'],
.range-row [aria-label='下一句'] {
  padding-inline: 6px;
  color: var(--muted);
}
.score .range-row .slow-practice {
  color: var(--green);
  background: var(--sea);
  border-color: transparent;
  font-weight: 650;
  height: 30px;
  margin-left: 4px;
}
.score .range-row .slow-practice:hover:enabled {
  border-color: var(--accent);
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
.score .tray-content .import,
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
.score-tray .lab {
  display: block;
  background: transparent;
  margin: 14px 0;
  padding: 10px 0;
  border: 0;
  border-top: 1px solid var(--line);
  border-radius: 0;
}
.score-tray .lab summary {
  cursor: pointer;
  font-size: 14px;
  padding: 6px 0;
  font-weight: 600;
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
  color: var(--panel);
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

@container stand (max-width: 1020px) {
  .score-head.loaded {
    gap: 6px;
  }

  .practice-area {
    padding-inline: 10px;
  }
  .practice-area :deep(.transport) {
    gap: 9px;
  }
  .range-row {
    gap: 2px;
  }
  .range-row button {
    padding-inline: 6px;
  }
  .score .cursor,
  .cursor > div {
    gap: 8px;
  }
  .cursor .note-length {
    display: none;
  }
}
@container stand (max-width: 935px) {
  .score-head.loaded .tool-button:not(.edit-note) span,
  .score-head.loaded .back-library span,
  .score-head.loaded kbd {
    display: none;
  }
}
@container stand (max-width:900px) {
  .score .cursor,
  .cursor > div {
    gap: 6px;
  }
  .range-row button,
  .range-row .scope {
    font-size: 12px;
    padding-inline: 4px;
  }
  .range-row [aria-label='上一句'],
  .range-row [aria-label='下一句'] {
    padding-inline: 3px;
  }
  .score .range-row .slow-practice {
    font-size: 12px;
    margin-left: 2px;
    padding-inline: 6px;
  }
  .range-row .scope {
    max-width: 98px;
  }
  .practice-area :deep(.transport) {
    gap: 7px;
  }
  .practice-area :deep(.transport-aux) {
    gap: 4px;
  }
  .practice-area :deep(.transport-aux button) {
    font-size: 12px;
    padding-inline: 8px;
  }
  .practice-area :deep(.transport-aux .restart) {
    padding-inline: 6px;
  }
  .practice-area :deep(.transport:not(.guided-transport) .transport-aux button:last-child) {
    min-width: 81px;
  }
  .practice-area :deep(button.start.primary) {
    min-width: 102px;
    font-size: 13px;
    gap: 5px;
    padding: 0 9px;
  }
  .cursor .pulses:has(i:nth-child(7)) {
    display: none;
  }
  .cursor .advice {
    max-width: 125px;
  }
  .cursor:has(.finger-guide, .hold, .range-warning, .challenge) .advice {
    display: none;
  }
  .score .score-head .tool-button,
  .score .practice-mode button {
    padding-inline: 8px;
  }
  .score-head .practice-mode,
  .mode-name {
    padding-right: 6px;
    margin-right: 0;
  }
}
@container stand (max-width:780px) {
  .score .practice-area .cursor {
    padding-right: 5px;
  }
  .score-head.loaded .score-title h2 {
    font-size: 16px;
  }
  .range-row .scope {
    max-width: 89px;
  }
  .range-row .return-all {
    font-size: 11px;
  }
  .practice-links {
    gap: 6px;
  }
  .practice-links button,
  .practice-links span {
    font-size: 11px;
  }

  .score .range-row .slow-practice svg {
    display: none;
  }
  .score .range-row .slow-practice {
    padding-inline: 7px;
  }
  .cursor .finger-guide,
  .cursor .hold {
    flex-shrink: 0;
  }
  .cursor:has(.finger-guide, .hold, .range-warning, .challenge) .pulses {
    display: none;
  }
  .cursor .advice {
    max-width: 98px;
  }
  .cursor:has(.range-warning, .challenge) .up-next {
    display: none;
  }
  .score .score-head .object-picker,
  .score .score-head .practice-mode select {
    font-size: 12px;
    padding: 0 6px;
  }
  .practice-area {
    padding-inline: 9px;
  }
}
</style>
