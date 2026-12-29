<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import PerformanceComment from './PerformanceComment.vue'
import { critique } from '../learning/critique'
import { ChevronDown, Gauge, Play, Square, X } from '@lucide/vue'
import type { NoteFeedback, ScoreInstrument } from '../learning/scoreGuide'
import type { GradeMode } from '../learning/scoreModes'
import {
  heardNote,
  issueList,
  noteAdvice,
  noteComparison,
  noteDetails,
  noteSummary,
  scoreBreakdown,
  scoreFeedback,
} from '../learning/scoreFeedback'
import { scoreExcerpt, scoreNoteClip, type ScoreExcerpt } from '../learning/scoreRecording'
import { VocalTrace, traceY } from '../learning/vocalTrace'
import { useAudio, selectedInput } from '../audio'
import type { ScoreSamples } from '../learning/scoreInput'
import { WaitCoach, practiceTempo, rampStart, sameScoringContext, rampStep } from '../learning/coach'
import { latency } from '../learning/studio'
import { hasFingering, label } from '../music'
import {
  compare,
  Follower,
  hasShortNotes,
  targetName,
  targets,
  targetShift,
  type ScoringPitch,
} from '../learning/follow'
import { atBeat } from '../learning/score'
import { countInBeats, scoreMeter } from '../learning/scoreMeter'
import type { GradingClock } from '../learning/scorePlayback'
import { registers, pitchDistance, vocalLabel, type VocalRegister } from '../learning/vocalShift'
import type { Sheet } from '../learning/scoreFiles'
import type { ReviewBook } from '../learning/usePracticeHistory'
const props = defineProps<{
  book: ReviewBook
  enabled: boolean
  headphones: boolean
  drilling?: boolean
  topD: boolean
  mode: GradeMode
  instrument: ScoreInstrument
  harmonicaShift?: number
  currentIndex?: number
  sheet: Sheet
  left: number
  right: number
  bpm: number
  originalBpm?: number
  meterLabel?: string
  leadBeats?: number
  record?: (originMs: number, durationMs: number) => ScoreSamples
  recordedSeconds: number
  playingIndex: number | null
  a4: number
  tolerance: number
}>()
const emit = defineEmits<{
  speed: [n: number]
  clock: [options: GradingClock]
  active: [v: boolean]
  position: [beat: number]
  errors: [issues: Record<number, string>]
  feedback: [notes: Record<number, NoteFeedback>]
  state: [status: { pending: boolean; running: boolean; ready: boolean }]
  shift: [semitones: number]
  freeOctave: [enabled: boolean]
  standard: []
  withoutMic: []
  practice: []
  history: []
  storeSheet: []
  closeReport: []
  excerpt: [part: ScoreExcerpt]
  retry: [left: number, right: number]
}>()
const instrument = computed(() => props.instrument),
  running = ref(false),
  message = ref(''),
  stepComplete = ref(false),
  elapsed = ref(0),
  located = ref<number | null>(null)
const voice = computed(() => instrument.value === 'voice')
const register = ref<VocalRegister>('original')
const transpose = ref(0)
const pitch = computed<ScoringPitch>(() => {
  if (voice.value) return { register: register.value, transpose: transpose.value }
  if (instrument.value === 'harmonica' && props.harmonicaShift)
    return { harmonicaShift: props.harmonicaShift }
  return {}
})
const shift = computed(() => targetShift(pitch.value))
const freeOctave = computed(() => voice.value && register.value === 'free')
// The parent already owns the harmonica offset. Only send vocal changes back.
watch(
  () => (voice.value ? shift.value : 0),
  (n) => emit('shift', n),
  { immediate: true },
)
watch(freeOctave, (free) => emit('freeOctave', free), { immediate: true })
const offsets = Array.from({ length: 25 }, (_, n) => n - 12)
const shortRegister = computed(() => ({
  original: tr('scoreJudge.original'),
  lower: tr('compositionPiano.octaveDown'),
  higher: tr('compositionPiano.octaveUp'),
  free: tr('scoreJudge.free'),
}))
const offsetLabel = computed(() => (transpose.value > 0 ? '+' : '') + transpose.value)
const period = computed(() => 60000 / props.bpm)
const from = computed(() => props.sheet.steps[props.left].start)
const duration = computed(() => {
  const end = props.sheet.steps[props.right]
  return (end.start + end.length - from.value) * period.value
})
// A drill temporarily borrows the transport. Compare the restored settings with
// the ones we left, which may already include a smart tempo increase.
const scoringSettings = computed<Pick<typeof props, 'mode' | 'enabled' | 'left' | 'right' | 'bpm'>>(
  (prior) =>
    props.drilling && prior
      ? prior
      : {
          mode: props.mode,
          enabled: props.enabled,
          left: props.left,
          right: props.right,
          bpm: props.bpm,
        },
)
const canScore = computed(() => props.enabled && !props.drilling)
const context = computed(() => ({
  sheet: props.sheet.id,
  instrument: instrument.value,
  ...pitch.value,
  left: scoringSettings.value.left,
  right: scoringSettings.value.right,
  bpm: scoringSettings.value.bpm,
  a4: props.a4,
  tolerance: props.tolerance,
}))
const result = shallowRef<ReturnType<typeof compare> & typeof context.value>()
const commentary = computed(() => {
  const r = result.value
  return r && critique(props.sheet.steps, r.notes, { ...r, source: 'live', topD: props.topD })
})
const assessment = computed(() =>
  result.value && commentary.value
    ? { commentary: commentary.value, bpm: result.value.bpm }
    : undefined,
)
const weak = computed(() => {
  const c = commentary.value
  if (!c?.focus || c.check) return
  return { ...c.focus, bar: props.sheet.steps[c.focus.index].bar }
})
const measured = computed(() =>
  reading.value?.hz ? 69 + 12 * Math.log2(reading.value.hz / props.a4) : null,
)
const currentNote = computed(() => (measured.value === null ? '—' : label(Math.round(measured.value))))
const mode = computed(() => scoringSettings.value.mode),
  goal = ref(practiceTempo(props.originalBpm ?? props.sheet.bpm)),
  startBpm = ref(rampStart(goal.value)),
  hint = ref('')
const smart = computed(() => mode.value === '智能提速')
const streak = ref(0)
const rampLabel = computed(() =>
  streak.value === 3 && props.bpm === goal.value
    ? tr('scoreJudge.targetTempoReached')
    : tr('scoreJudge.streak') + streak.value + '/3',
)
const repair = computed(() => {
  const feedback = commentary.value
  if (!result.value || !feedback?.focus || feedback.check) return
  return { ...feedback.focus, action: feedback.suggestion, bpm: practiceTempo(result.value.bpm * 0.75) }
})
const selectedError = computed(() => {
  const r = result.value
  let index = props.currentIndex
  if (!r || index === undefined || index < r.left || index > r.right) return
  const note = r.notes[index - r.left]
  if (!note?.issues.length) return
  if (note.issues.includes('多奏')) return note
  // Highlight a held note once, even when the cursor is on its continuation.
  while (index > r.left && props.sheet.steps[index].tieIn) index--
  return r.notes[index - r.left]
})
const dimensions = computed(() => ({
  pitch: tr('scoreJudge.pitch'),
  timing: tr('practiceHistory.onset'),
  duration: tr('practiceHistory.duration'),
}))
const breakdown = computed(() => {
  const r = result.value
  if (r && !commentary.value?.check) return scoreBreakdown(props.sheet.steps, r.notes)
})
const mistakes = computed(() => {
  const r = result.value
  if (!r || commentary.value?.check) return []
  const steps = props.sheet.steps
  const meter = scoreMeter(steps, r.left, r.right)
  return r.notes.flatMap((note) => {
    if (!note.issues.length) return []
    const { index } = note
    const step = steps[index]
    if (index > r.left && step.tieIn) {
      const issues = note.issues.filter((i) => i === '多奏')
      if (!issues.length) return []
      note = { ...note, issues, cents: null, delay: null, duration: 0 }
    }
    const played =
      step.midi !== null && note.cents !== null && note.issues.includes('错音')
        ? heardNote(step.midi + shift.value, note.cents, freeOctave.value)
        : undefined
    return [
      {
        index,
        bar: step.bar,
        beat: meter.at(step.start - steps[r.left].start).beat,
        played,
        issues: issueList(note.issues),
        detail: noteComparison(steps, note, r.bpm, r.right, r.left),
        clip: scoreExcerpt(steps, note, r, props.recordedSeconds),
      },
    ]
  })
})
const focusClip = computed(() => mistakes.value.find((n) => n.index === weak.value?.index)?.clip)
const lag = computed(() => latency(selectedInput.value))
const countUnit = computed(() => (mode.value === '等音慢练' ? 1 : props.sheet.steps[props.left].unit))
const lead = computed(() => (mode.value === '等音慢练' ? 2 : (props.leadBeats ?? 2 * countUnit.value)))
const leadCount = computed(() => countInBeats(lead.value, countUnit.value))
const countdown = computed(() => {
  if (!running.value || elapsed.value >= 0) return
  const passed = (lead.value + elapsed.value / period.value) / countUnit.value
  return {
    remaining: Math.max(1, leadCount.value - Math.floor(passed + 1e-9)),
    total: leadCount.value,
  }
})
const leadText = computed(() =>
  lead.value > 0 ? leadCount.value + tr('scoreJudge.beatCountIn') : tr('scoreJudge.noCountIn'),
)
let wait: WaitCoach | undefined
const targetIndex = computed(() => {
  if (!running.value) return props.currentIndex ?? props.left
  if (mode.value === '等音慢练') return located.value ?? wait?.current?.index ?? props.left
  return Math.min(
    props.right,
    atBeat(props.sheet.steps, from.value + Math.max(0, elapsed.value - lag.value) / period.value),
  )
})
function targetLabel(i: number) {
  const s = props.sheet.steps[i]
  return s ? uiLabel(targetName(s, pitch.value)) : '—'
}
const targetMidi = computed(() => props.sheet.steps[targetIndex.value].midi)
const deviationCents = computed(() => {
  if (targetMidi.value === null || measured.value === null) return null
  return 100 * pitchDistance(measured.value, targetMidi.value + shift.value, freeOctave.value)
})
const deviation = computed(() => {
  if (deviationCents.value === null) return ''
  const cents = Math.round(deviationCents.value)
  return (cents > 0 ? '+' : '') + cents + ' ¢'
})
const inputDb = computed(() => Math.max(-100, Math.min(0, reading.value?.db ?? -100)))
const inputHint = computed(() => {
  if (reading.value?.signal === 'reference') return tr('scoreJudge.playingReferencePitch')
  if (targetMidi.value === null) return tr('common.rest')
  if (!reading.value || reading.value.signal === 'quiet') return tr('pitchMeter.waitingForSound')
  if (reading.value.signal === 'unclear') return tr('scoreJudge.soundDetectedHoldASingleNote')
  const cents = deviationCents.value
  if (cents === null) return ''
  return Math.abs(cents) <= props.tolerance + 1e-8
    ? tr('scoreJudge.inTune')
    : cents > 0
      ? tr('scoreJudge.sharp')
      : tr('scoreJudge.flat')
})
let vocalTrace: VocalTrace | undefined
const trace = shallowRef<ReturnType<VocalTrace['push']>>()
let generation = 0,
  promotedTo: number | undefined
const panel = ref<'speed' | 'report' | 'notice'>()
const panelTitle = computed(() =>
  panel.value === 'speed'
    ? tr('scoreJudge.speedTraining')
    : panel.value === 'report'
      ? tr('performanceComment.performanceFeedback')
      : tr('scoreJudge.scoringTips'),
)
const dialog = ref<HTMLDialogElement>()
function dismiss() {
  if (panel.value === 'report') emit('closeReport')
  dialog.value?.close()
  panel.value = undefined
}
function openPanel(view: NonNullable<typeof panel.value>) {
  panel.value = view
  void nextTick(() => {
    const el = dialog.value
    if (!el) return
    if (!el.open) el.showModal()
    el.scrollTop = 0
  })
}

watch([mode, () => scoringSettings.value.enabled], ([activeMode, enabled], [priorMode]) => {
  dismiss()
  clear()
  streak.value = 0
  if (enabled && activeMode === '智能提速' && priorMode !== activeMode) emit('speed', startBpm.value)
})
watch(
  () => props.drilling,
  (drilling) => {
    if (!drilling) return
    dismiss()
    stop()
  },
)
watch(
  () => props.sheet.id,
  () => {
    dismiss()
    goal.value = practiceTempo(props.originalBpm ?? props.sheet.bpm)
    startBpm.value = rampStart(goal.value)
    register.value = 'original'
    transpose.value = 0
  },
)
function setSpeed(e: Event, field: 'start' | 'goal') {
  const input = e.target as HTMLInputElement
  const value = practiceTempo(input.valueAsNumber, field === 'goal' ? goal.value : startBpm.value)
  if (field === 'start') {
    startBpm.value = Math.min(goal.value, value)
    input.value = String(startBpm.value)
    emit('speed', startBpm.value)
    return
  }
  const automatic =
    startBpm.value === rampStart(goal.value) && props.bpm === startBpm.value && !streak.value
  goal.value = value
  input.value = String(value)
  startBpm.value = automatic ? rampStart(value) : Math.min(startBpm.value, value)
  if (automatic || props.bpm > value) emit('speed', automatic ? startBpm.value : value)
  hint.value = ''
}
function correct() {
  const r = repair.value
  if (!r) return
  dismiss()
  emit('standard')
  emit('retry', r.left, r.right)
  emit('speed', r.bpm)
  void nextTick(() => {
    hint.value = tr('scoreJudge.slowTo') + r.bpm + ' BPM · ' + r.action
  })
}
function openHistory() {
  dismiss()
  emit('history')
}
function practice() {
  dismiss()
  emit('practice')
}
function withoutMic() {
  dismiss()
  emit('withoutMic')
}
let capturing = false,
  disposed = false
let tracker: Follower | undefined,
  writeSamples: ScoreSamples | undefined,
  origin = 0,
  peakDb = -100,
  heardPitch = false,
  last: number | undefined
function beforeScoring(now: number) {
  return now < origin - Math.min(280, period.value * 0.48)
}
const { start, stop, reading, problem, pending, inputContext, permissionDenied } = useAudio(
  frame,
  () => {
    // useAudio.stop() is also called while idle, e.g. on a tempo change.
    if (!capturing) return
    capturing = false
    wait = undefined
    vocalTrace = undefined
    trace.value = undefined
    tracker = undefined
    writeSamples = undefined
    running.value = false
    emit('active', false)
  },
  beforeScoring,
  (block, startMs, rate) => writeSamples?.(block, startMs, rate),
)
const busy = computed(() => pending.value || running.value)
const outside = computed(() => {
  if (!canScore.value || instrument.value !== 'harmonica') return
  const offset = shift.value
  const { topD } = props
  for (let i = props.left; i <= props.right; i++) {
    const step = props.sheet.steps[i]
    if (step.midi !== null && !hasFingering(step.midi + offset, topD))
      return { bar: step.bar, name: targetLabel(i) }
  }
})
const ready = computed(
  () =>
    canScore.value &&
    props.sheet.steps.some(
      (note, index) => index >= props.left && index <= props.right && note.midi !== null,
    ),
)
watch(
  [pending, running, ready],
  ([pending, running, ready]) => {
    emit('state', { pending, running, ready })
  },
  { immediate: true },
)

function toggle() {
  if (capturing || pending.value || running.value) return stop()
  if (!canScore.value || panel.value) return
  void begin()
}
const noteClip = computed(() => {
  const r = result.value
  const seconds = props.recordedSeconds
  if (!canScore.value || panel.value || !r || seconds <= 0) return
  return (index: number) => scoreNoteClip(props.sheet.steps, index, r, seconds)
})
const reviewing = computed(() => canScore.value && !!result.value && !panel.value)
const reportLabel = computed(() =>
  !canScore.value || !result.value
    ? ''
    : commentary.value?.check
      ? tr('scoreJudge.checkNeeded')
      : result.value.score + tr('practiceHistory.pts2'),
)
function openReport() {
  if (reportLabel.value) openPanel('report')
}
const dialogOpen = computed(() => !!panel.value)
defineExpose({
  toggle,
  stop,
  noteClip,
  reviewing,
  assessment,
  countdown,
  reportLabel,
  openReport,
  dialogOpen,
})

function clear() {
  generation++
  promotedTo = undefined
  stop()
  result.value = undefined
  props.book.forget()
  emit('errors', {})
  emit('feedback', {})
  if (panel.value === 'report' || panel.value === 'notice') dismiss()
  stepComplete.value = false
  hint.value = message.value = problem.value = ''
}
// Revisions may keep the sheet ID, selection and tempo while changing the notes.
watch([() => props.sheet.steps, () => instrument.value === 'harmonica' && props.topD], () => {
  streak.value = 0
  clear()
})
watch(context, (now, prior) => {
  if (sameScoringContext(prior, now)) return
  streak.value = 0
  // Keep the previous result on screen when the next speed is set automatically.
  const promoted =
    promotedTo === now.bpm &&
    result.value &&
    sameScoringContext({ ...now, bpm: result.value.bpm }, result.value)
  promotedTo = undefined
  if (!promoted) clear()
})
async function begin() {
  if (!canScore.value || busy.value) return
  if (smart.value && props.bpm > goal.value) {
    emit('speed', goal.value)
    await nextTick()
    if (disposed || !canScore.value || !smart.value || props.bpm !== goal.value || busy.value) return
  }
  clear()
  const ticket = generation
  const { sheet, left, right, bpm, a4 } = props
  const goals = targets(sheet.steps, left, right, bpm, pitch.value)
  if (!goals.length) {
    message.value = tr('scoreJudge.onlyRestsSelectedIncludeSomePlayable')
    return
  }
  capturing = true
  emit('active', true)
  const shortNotes = mode.value !== '等音慢练' && hasShortNotes(goals)
  if (!(await start(shortNotes)) || ticket !== generation || !capturing) return
  tracker = new Follower(sheet.steps, left, right, bpm, a4, pitch.value)
  if (voice.value) vocalTrace = new VocalTrace()
  located.value = null
  last = undefined
  peakDb = -100
  heardPitch = false
  wait =
    mode.value === '等音慢练'
      ? new WaitCoach(sheet.steps, left, right, props.tolerance, pitch.value)
      : undefined
  hint.value = ''
  // Schedule the headphone count-in on the already running capture clock.
  const output = props.headphones && !wait ? inputContext() : undefined
  const downbeat = performance.now() + period.value * lead.value + (output ? 80 : 0)
  origin = downbeat + lag.value
  if (!wait) writeSamples = props.record?.(origin, duration.value)
  elapsed.value = -period.value * lead.value
  running.value = true
  if (!wait) emit('clock', { origin: downbeat, output })
  emit('position', from.value)
}
function frame(now: number, hz: number | null) {
  if (!tracker) return
  // Missing the attack is a capture failure. A late delivery whose samples
  // predate the downbeat (including count-in and input latency) is valid.
  const t = now - origin
  elapsed.value = Math.max(-period.value * lead.value, t + lag.value)
  if (beforeScoring(now)) return
  if (last === undefined ? t > 60 : now - last > 400) {
    stop()
    streak.value = 0
    message.value = tr('scoreJudge.inputInterruptedNoScoreForThis')
    return
  }
  last = now
  if (t >= 0 && vocalTrace) trace.value = vocalTrace.push(now, deviationCents.value, targetMidi.value)
  if (wait) {
    if (t < 0) return
    wait.push(t, hz ? 69 + 12 * Math.log2(hz / props.a4) : null)
    if (wait.current) {
      located.value = wait.current.index
      emit('position', props.sheet.steps[located.value].start)
    } else {
      const info =
        tr('scoreJudge.noteByNoteComplete') +
        wait.goals.length +
        tr('scoreJudge.notes') +
        wait.errors +
        tr('scoreJudge.offTarget') +
        (voice.value ? ' · ' + vocalLabel(pitch.value) : '') +
        (wait.errors
          ? tr('scoreJudge.practiceThoseNotesAloneThenRejoin')
          : tr('scoreJudge.youFoundEveryPitchTryPlaying'))
      stop()
      stepComplete.value = true
      message.value = info
    }
    return
  }
  if (t >= 0) {
    peakDb = Math.max(peakDb, inputDb.value)
    if (hz !== null) heardPitch = true
  }
  tracker.push(t, hz, reading.value?.db)
  located.value = tracker.position
  emit('position', from.value + Math.min(duration.value - 0.0001, Math.max(0, t)) / period.value)
  if (t < duration.value) return
  const data = tracker
  stop()
  if (!data.sounds.length || data.observed < duration.value * 0.75) {
    streak.value = 0
    message.value =
      data.observed < duration.value * 0.75
        ? tr('scoreJudge.inputInterruptedNoScoreForThis')
        : tr('scoreJudge.notScored') +
          (heardPitch
            ? tr('scoreJudge.notesTooShortSlowDownA')
            : peakDb <= -90
              ? tr('scoreJudge.noSoundDetectedCheckTheInput')
              : peakDb < -46
                ? tr('scoreJudge.weakSignalMoveCloserToThe')
                : tr('scoreJudge.unsteadyPitchReduceBackingAudioAnd'))
    return
  }
  const { sheet, left, right, bpm, tolerance } = props
  const output = compare(sheet.steps, left, right, bpm, tolerance, data.sounds, pitch.value)
  result.value = { ...context.value, ...output }
  if (commentary.value?.check) {
    streak.value = 0
    return
  }
  // Snapshot the actual scoring conditions before smart tempo changes the transport.
  props.book.finish({
    ...context.value,
    topD: props.topD,
    mode: smart.value ? '智能提速' : '标准跟谱',
    score: output.score,
    notes: output.notes,
  })
  const { feedback, errors } = scoreFeedback(output.notes)
  emit('errors', errors)
  emit('feedback', feedback)
  if (!smart.value) return
  const progress = rampStep(streak.value, output.score, bpm, goal.value)
  streak.value = progress.streak
  if (progress.next > bpm) {
    promotedTo = progress.next
    hint.value = tr('scoreJudge.nextSpeed', { v0: progress.next })
    emit('speed', progress.next)
  } else if (!progress.streak) {
    hint.value = tr('scoreJudge.stayAt') + bpm + tr('scoreJudge.bpmAndTryAgain')
  }
}
function locate(index: number) {
  dismiss()
  emit('position', props.sheet.steps[index].start)
}
function retry(left: number, right: number) {
  dismiss()
  emit('retry', left, right)
}
const progress = computed(() => {
  if (countdown.value)
    return (
      tr('scoreJudge.ready') + countdown.value.remaining + (voice.value ? '' : ' · ' + startCue.value)
    )
  if (voice.value) return inputHint.value
  if (targetMidi.value === null)
    return (
      tr('common.rest') + (measured.value === null ? '' : tr('scoreJudge.heard') + currentNote.value)
    )
  const heard = measured.value === null ? '' : tr('scoreJudge.heard2') + currentNote.value + ' · '
  return (
    tr('scoreJudge.target') +
    targetLabel(targetIndex.value) +
    ' · ' +
    heard +
    inputHint.value +
    ' ' +
    deviation.value
  )
})
const startCue = computed(() => {
  if (mode.value === '等音慢练') return tr('scoreJudge.firstNote') + targetLabel(targetIndex.value)
  if (props.sheet.steps[props.left].midi === null) return tr('scoreJudge.startWithARest')
  return tr('scoreJudge.firstNote') + targetLabel(props.left)
})
const prompt = computed(() => {
  if (!ready.value) return tr('scoreJudge.onlyRestsSelectedIncludeSomePlayable')
  if (pending.value) return tr('captureStudio.connectingMicrophone')
  if (outside.value)
    return tr('scoreJudge.outsideRange', { v0: outside.value.bar, v1: outside.value.name })
  if (mode.value === '等音慢练') return tr('scoreJudge.playTheCorrectPitchToAdvance')
  if (smart.value && props.bpm > goal.value)
    return tr('scoreJudge.aboveTargetScoringAt') + goal.value + tr('scoreJudge.bpmThisTime')
  if (props.headphones)
    return (
      tr('scoreJudge.useHeadphones') +
      (props.meterLabel ? props.meterLabel + ' · ' : '') +
      leadText.value
    )
  return (
    leadText.value +
    ' · ' +
    startCue.value +
    (props.record
      ? tr('scoreJudge.clickNotesAfterwardToListen')
      : tr('scoreJudge.enableRecordingForNotePlayback'))
  )
})
const shortPrompt = computed(() => {
  if (
    !ready.value ||
    pending.value ||
    outside.value ||
    mode.value === '等音慢练' ||
    (smart.value && props.bpm > goal.value)
  )
    return prompt.value
  if (props.headphones) return tr('scoreJudge.useHeadphones2')
  return lead.value
    ? tr('countInSpotlight.ready') + leadCount.value + tr('scoreJudge.beats')
    : tr('scoreJudge.noCountIn')
})
const notice = computed(() => problem.value || message.value)
function cancel(e: KeyboardEvent) {
  if (e.key === 'Escape' && (capturing || pending.value)) stop()
}
window.addEventListener('keydown', cancel)
onBeforeUnmount(() => {
  disposed = true
  generation++
  dismiss()
  window.removeEventListener('keydown', cancel)
})
</script>
<template>
  <div
    v-if="canScore"
    class="judge"
    :class="{ scoring: running, reviewing: result, vocal: voice, smart }"
  >
    <div v-if="voice" class="voice-line">
      <label
        v-show="!busy"
        class="choice register"
        :title="tr('scoreJudge.vocalOctave') + uiLabel(registers[register])"
      >
        <span class="long">{{ uiLabel(registers[register]) }}</span>
        <span class="short">{{ shortRegister[register] }}</span>
        <ChevronDown :size="12" />
        <select :aria-label="tr('scoreJudge.vocalOctave2')" v-model="register" :disabled="busy">
          <option v-for="(name, key) in registers" :key="key" :value="key">{{ uiLabel(name) }}</option>
        </select>
      </label>
      <label
        v-show="!busy"
        class="choice transpose"
        :title="tr('scoreJudge.adjustTheVocalTargetInSemitones')"
      >
        <span class="long">{{
          transpose ? offsetLabel + tr('scoreJudge.semitones') : tr('scoreJudge.noShift')
        }}</span>
        <span class="short">{{ transpose ? offsetLabel : '±0' }}</span>
        <ChevronDown :size="12" />
        <select
          :aria-label="tr('scoreJudge.vocalTranspose')"
          v-model.number="transpose"
          :disabled="busy"
        >
          <option v-for="n in offsets" :value="n" :key="n">
            {{ n ? (n > 0 ? '+' : '') + n + tr('scoreJudge.semitones') : tr('scoreJudge.noShift') }}
          </option>
        </select>
      </label>
      <span
        v-if="!result && !notice"
        class="target"
        :title="tr('scoreJudge.target') + targetLabel(targetIndex)"
      >
        <span>{{ tr('practiceTools.target') }} </span><b>{{ targetLabel(targetIndex) }}</b>
      </span>
      <span v-if="running && elapsed >= 0" class="sounding"
        >{{ tr('scoreJudge.sungPitch') }} <b>{{ currentNote }}</b> <span>{{ deviation }}</span></span
      >
    </div>
    <svg
      v-if="trace"
      class="pitch-trace"
      viewBox="0 0 160 32"
      preserveAspectRatio="none"
      role="img"
      :aria-label="tr('scoreJudge.pitchDeviationOverTheLast2')"
    >
      <title>{{ tr('scoreJudge.theCenterLineIsTheTarget', { v0: tolerance }) }}</title>
      <rect
        x="0"
        width="160"
        :y="traceY(tolerance)"
        :height="32 - 2 * traceY(tolerance)"
        fill="currentColor"
        opacity=".14"
      />
      <path d="M0 16H160" stroke="var(--muted)" stroke-dasharray="3 3" />
      <path
        :d="trace.path"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <circle v-if="trace.y !== null" cx="157" :cy="trace.y" r="2.5" fill="currentColor" />
    </svg>
    <button
      class="ramp compact"
      v-if="smart && !busy"
      @click="openPanel('speed')"
      :aria-label="tr('scoreJudge.speedTraining')"
      aria-haspopup="dialog"
      :title="tr('scoreJudge.speedTraining2') + rampLabel + tr('scoreJudge.target2') + goal + ' BPM'"
    >
      <Gauge :size="15" />
      <span><span class="extra">{{ bpm }} BPM · </span>{{ rampLabel }}</span>
    </button>
    <div v-if="result" class="report">
      <b v-if="commentary?.check" role="status">{{ tr('scoreJudge.checkNeeded') }}</b
      ><b v-else role="status">{{ tr('scoreJudge.points', { v0: result.score }) }}</b>
    </div>
    <button
      v-if="notice"
      class="status notice"
      :title="notice"
      aria-haspopup="dialog"
      @click="openPanel('notice')"
    >
      <span :role="problem || !stepComplete ? 'alert' : 'status'">{{ notice }}</span>
    </button>
    <div v-else-if="running" class="live">
      <span class="status" :title="progress">{{ progress }}</span>
      <span
        role="meter"
        :aria-label="tr('scoreJudge.micLevel')"
        aria-valuemin="-100"
        aria-valuemax="0"
        :aria-valuenow="inputDb"
        :aria-valuetext="inputDb + ' dBFS'"
        :title="tr('scoreJudge.micLevel2') + inputDb + ' dBFS'"
        class="level"
        ><i :style="{ transform: 'scaleX(' + Math.max(0, (inputDb + 72) / 72) + ')' }"></i
      ></span>
    </div>
    <button
      v-else-if="selectedError && !commentary?.check"
      class="status issue"
      aria-haspopup="dialog"
      :title="noteDetails(selectedError) + ' · ' + noteAdvice(selectedError)"
      @click="openReport"
    >
      <span class="full">{{
        tr('scoreJudge.note', { v0: selectedError.index + 1, v1: noteDetails(selectedError) })
      }}</span>
      <span class="brief">{{ noteSummary(selectedError) }}</span>
    </button>
    <button
      v-else-if="commentary"
      class="status critique-lead"
      aria-haspopup="dialog"
      @click="openReport"
      :title="[commentary.observation, commentary.suggestion].join(' ')"
    >
      {{ hint || (commentary.focus && !commentary.check ? commentary.observation : commentary.title) }}
    </button>
    <span
      v-else
      class="status prompt"
      :title="
        (hint || prompt) + tr('scoreJudge.deviceOffset') + lag + tr('scoreJudge.msCalibrateInPlayback')
      "
    >
      <template v-if="hint">{{ hint }}</template>
      <template v-else>
        <span class="full">{{ prompt }}</span>
        <span class="brief">{{ shortPrompt }}</span>
      </template>
    </span>
    <button
      v-if="result"
      class="icon"
      @click="clear"
      :aria-label="tr('scoreJudge.collapseScoring')"
      :title="tr('scoreJudge.clearScoreMarkings')"
    >
      <X :size="15" />
    </button>
    <dialog
      v-if="panel"
      ref="dialog"
      :aria-label="panel === 'report' ? tr('scoreJudge.feedback') : panelTitle"
      class="judge-dialog"
      @cancel.prevent="dismiss"
      @click.self="dismiss"
    >
      <section>
        <div class="headline">
          <h3>{{ panelTitle }}</h3>
          <button
            class="icon"
            :aria-label="
              panel === 'report'
                ? tr('scoreJudge.closeFeedback')
                : tr('scoreJudge.closePanel', { v0: panelTitle })
            "
            autofocus
            @click="dismiss"
          >
            <X :size="18" />
          </button>
        </div>
        <template v-if="panel === 'notice'">
          <div>{{ notice }}</div>
          <div v-if="problem && permissionDenied" class="controls">
            <button class="compact" @click="withoutMic">
              {{ tr('scoreJudge.practiceWithoutMic') }}
            </button>
          </div>
        </template>
        <template v-else-if="panel === 'speed'">
          <div class="controls">
            <label
              >{{ tr('scoreJudge.startTempo') }}
              <input
                :aria-label="tr('scoreJudge.startTempo')"
                type="number"
                min="30"
                :max="goal"
                :value="startBpm"
                @change="setSpeed($event, 'start')"
              />
            </label>
            <label
              >{{ tr('scoreJudge.targetTempo') }}
              <input
                :aria-label="tr('scoreJudge.targetTempo')"
                type="number"
                min="30"
                max="200"
                :value="goal"
                @change="setSpeed($event, 'goal')"
              />
            </label>
            <button v-if="bpm !== startBpm" class="compact" @click="emit('speed', startBpm)">
              {{ tr('scoreJudge.resetTempo') }}
            </button>
          </div>
          <strong>{{ bpm }} BPM · {{ rampLabel }}</strong>
          <small>{{ tr('scoreJudge.score85OrHigherThreeTimes', { v0: goal }) }}</small>
        </template>
        <template v-else-if="result">
          <div class="controls">
            <strong v-if="!commentary?.check">{{
              tr('scoreJudge.points', { v0: result.score })
            }}</strong>
            <span>{{ result.bpm }} BPM{{ voice ? ' · ' + vocalLabel(result) : '' }}</span>
            <small v-if="book.recorded">{{ tr('scoreJudge.scoreSavedLocallySaveTheRecording') }}</small>
            <small v-else-if="commentary?.check">{{
              tr('scoreJudge.resultsThatNeedCheckingAreExcluded')
            }}</small>
            <small v-else>{{
              $slots.recording
                ? tr('scoreJudge.savingAudioWonTSaveThe')
                : tr('scoreJudge.feedbackIsOnlyAvailableUntilYou')
            }}</small>
          </div>
          <div class="controls report-actions" v-if="!commentary?.check && book.latest">
            <button
              v-if="book.canStore"
              class="compact"
              :disabled="book.busy || book.recorded"
              @click="book.save()"
            >
              {{ book.recorded ? tr('scoreJudge.scoreSaved') : tr('practiceHistory.saveThisResult') }}
            </button>
            <button v-else class="compact" @click="emit('storeSheet')">
              {{ tr('scoreJudge.saveThePieceFirst') }}
            </button>
            <button class="compact" @click="openHistory">
              {{ tr('practiceHistory.practiceReview') }}
            </button>
            <small v-if="book.enabled">{{ tr('scoreJudge.autoSaveIsOnForThis') }}</small>
            <small v-if="book.error" role="alert">{{ book.error }}</small>
          </div>
          <slot name="recording" />
          <div
            v-if="breakdown && breakdown.total"
            class="breakdown"
            role="group"
            :aria-label="tr('scoreJudge.notesOnTargetByCategory')"
          >
            <div v-for="(name, key) in dimensions" :key="key">
              <span>{{ name }}</span><b>{{ breakdown[key] }}/{{ breakdown.total }}</b>
              <span class="track"
                ><i :style="{ width: (100 * breakdown[key]) / breakdown.total + '%' }"></i
              ></span>
            </div>
            <div class="counts">
              <span>{{
                tr('scoreJudge.missedExtra', { v0: breakdown.missed, v1: breakdown.extra })
              }}</span>
              <details>
                <summary>{{ tr('scoreJudge.howScoringWorks') }}</summary>
                <small>
                  {{ tr('scoreJudge.countsShowNotesOnTargetExpected', { v0: result.tolerance }) }}
                </small>
              </details>
            </div>
          </div>
          <small v-if="hint">{{ hint }}</small>
          <PerformanceComment v-if="commentary" :commentary="commentary">
            <div class="controls" v-if="commentary.focus">
              <button v-if="focusClip" class="compact" @click="emit('excerpt', focusClip)">
                <Square v-if="playingIndex === focusClip.index" :size="13" /><Play v-else :size="13" />
                {{
                  playingIndex === focusClip.index
                    ? tr('scoreJudge.stopPlayback')
                    : tr('scoreJudge.listenHere')
                }}
              </button>
              <button class="compact" @click="locate(commentary.focus.index)">
                {{ tr('scoreJudge.locateInScore') }}
              </button>
              <button class="compact" v-if="weak" @click="retry(weak.left, weak.right)">
                {{ tr('scoreJudge.retryWeakPassageBar', { v0: weak.bar }) }}
              </button>
              <button v-if="repair" @click="correct" class="compact">
                {{ tr('scoreJudge.slowPracticeBpm', { v0: repair.bpm }) }}
              </button>
              <button v-if="repair" @click="practice" class="compact">
                {{ tr('practiceTools.targetedPractice') }}
              </button>
            </div>
          </PerformanceComment>
          <div
            v-if="
              selectedError && !commentary?.check && selectedError.index !== commentary?.focus?.index
            "
            class="note-tip"
          >
            <b>{{
              tr('scoreJudge.note', {
                v0: selectedError.index + 1,
                v1: targetLabel(selectedError.index),
              })
            }}</b>
            <span>{{ noteDetails(selectedError) }}</span>
            <span>{{ noteAdvice(selectedError) }}</span>
          </div>
          <template v-if="!commentary?.check">
            <h4>{{ tr('scoreJudge.noteFeedback') }}</h4>
            <small>{{ tr('scoreJudge.clickABarToPracticeIt') }}</small>
            <div class="bar-marks">
              <button
                v-for="b in result.bars"
                :key="b.left"
                :class="{ weak: b.score < 75 }"
                @click="retry(b.left, b.right)"
              >
                {{ tr('scoreJudge.bar', { v0: b.bar, v1: b.score }) }}
              </button>
            </div>
            <template v-if="mistakes.length">
              <div class="mistakes">
                <div v-for="n in mistakes" :key="n.index" class="mistake">
                  <button
                    class="locate"
                    @click="locate(n.index)"
                    :aria-current="selectedError?.index === n.index"
                  >
                    <b
                      >{{ tr('scoreJudge.barBeat', { v0: n.bar, v1: n.beat, v2: targetLabel(n.index) })
                      }}<template v-if="n.played"> → {{ n.played }}</template> · {{ n.issues }}</b
                    >
                    <span v-if="n.detail">{{ n.detail }}</span>
                  </button>
                  <button
                    v-if="n.clip"
                    class="compact"
                    :aria-label="
                      tr('scoreJudge.hearNearby', {
                        v0:
                          playingIndex === n.index
                            ? tr('scoreJudge.stopPlayback')
                            : tr('scoreJudge.listen'),
                        v1: n.index + 1,
                      })
                    "
                    @click="emit('excerpt', n.clip)"
                  >
                    <Square v-if="playingIndex === n.index" :size="14" />
                    <Play v-else :size="14" />
                    {{ playingIndex === n.index ? tr('common.stop') : tr('scoreJudge.listen') }}
                  </button>
                </div>
              </div>
            </template>
            <small v-else>{{ tr('scoreJudge.noWrongNotesOrRhythmErrors') }}</small>
          </template>
        </template>
      </section>
    </dialog>
  </div>
</template>
<style scoped>
.judge,
.voice-line,
.judge .choice,
.judge button,
.controls,
.controls label,
.headline {
  display: flex;
  align-items: center;
  gap: 8px;
}
.judge {
  height: 42px;
  gap: 6px;
  min-width: 0;
  color: var(--ink);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  container: judge / inline-size;
}
.judge button,
.judge label,
.voice-line {
  flex-shrink: 0;
}
.judge button,
.judge select,
.judge input {
  font-size: 13px;
}
.judge .compact,
.judge .icon,
.judge .choice,
.controls input {
  height: 30px;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: inherit;
  background: var(--surface);
}
.judge .compact {
  gap: 5px;
  color: var(--green);
}
.judge .icon {
  width: 30px;
  padding: 0;
}
.judge button:enabled:hover,
.judge .choice:hover {
  border-color: var(--green);
}
.judge-dialog label {
  min-height: 0;
  border: none;
  margin: 0;
  gap: 5px;
}
.voice-line {
  gap: 5px;
}
.judge .choice {
  position: relative;
  min-height: 0;
  justify-content: center;
  gap: 3px;
  padding: 0;
  margin: 0;
  font-weight: 550;
}
.judge .choice :is(select, input) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  opacity: 0;
  cursor: pointer;
}
.judge .choice:focus-within {
  outline: 2px solid var(--green);
  outline-offset: 2px;
}
.choice.register,
.choice.transpose {
  width: 84px;
}
.choice .short {
  display: none;
}
.judge .ramp {
  width: 194px;
  padding: 0;
}
.voice-line b,
.judge-dialog strong {
  color: var(--green);
}
.judge .report {
  /* The shared results button displays the score. Keep the live announcement here. */
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.judge .status {
  min-width: 0;
  flex: 1;
  text-align: left;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.voice-line .target {
  width: 66px;
}
.voice-line .sounding {
  width: 132px;
}
.live {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
}
.pitch-trace {
  flex: 0 0 clamp(100px, 26%, 168px);
  height: 32px;
  min-width: 0;
  background: var(--surface);
  border-radius: 6px;
  color: var(--green);
}
.judge.scoring .status {
  color: var(--ink);
}
.level,
.track {
  display: block;
  height: 5px;
  border-radius: 4px;
  overflow: hidden;
  background: var(--line);
}
.level {
  width: min(100%, 132px);
  height: 4px;
}
.level i,
.track i {
  display: block;
  height: 100%;
  background: var(--green);
  border-radius: inherit;
  transform-origin: left;
}
.level i {
  transition: transform 70ms linear;
}
.judge .issue,
.judge .prompt {
  container-type: inline-size;
}
.judge .issue {
  color: var(--green);
}
.judge .brief {
  display: none;
}
@container (width < 155px) {
  .judge .prompt .brief {
    display: inline;
  }
  .judge .prompt .full {
    display: none;
  }
}
@container (width < 340px) {
  .judge .issue .brief {
    display: inline;
  }
  .judge .issue .full {
    display: none;
  }
}
.judge .issue:hover,
.judge .notice:hover,
.judge .critique-lead:hover {
  text-decoration: underline;
}
.judge [role='alert'] {
  color: #a03c27;
}
:root[data-theme='night'] .judge [role='alert'] {
  color: #ffbfa3;
}
@container judge (width < 730px) {
  .judge.vocal .ramp {
    width: 128px;
  }
  .judge.vocal .ramp .extra {
    display: none;
  }
}
@container judge (width < 560px) {
  .judge .ramp {
    width: 128px;
  }
  .judge .ramp .extra {
    display: none;
  }
  .judge.vocal .ramp {
    width: 30px;
  }
  .judge.vocal .ramp span {
    display: none;
  }
}
@container judge (width < 480px) {
  .choice .long {
    display: none;
  }
  .choice.register {
    width: 60px;
  }
  .choice.transpose {
    width: 48px;
  }
  .choice .short {
    display: inline;
    font-size: 12px;
  }
}
@container judge (width < 400px) {
  .judge:not(.scoring) .target span,
  .sounding span {
    display: none;
  }
  .judge:not(.scoring) .target {
    width: 33px;
  }
  .voice-line .sounding {
    width: 66px;
  }
}
@container judge (width < 320px) {
  .pitch-trace {
    flex-basis: 26%;
  }
  .voice-line .target,
  .voice-line .sounding {
    width: 60px;
    font-size: 12px;
  }
}
.judge-dialog {
  margin: auto;
  max-height: 80vh;
  width: min(540px, 84vw);
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 16px;
  white-space: normal;
}
.judge-dialog::backdrop {
  background: #0d0a1b85;
}
.judge-dialog section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
  padding: 21px;
}
.headline {
  justify-content: space-between;
}
.headline h3 {
  margin: 0;
  font-size: 18px;
}
.judge-dialog small {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
}
.controls,
.bar-marks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.controls input {
  width: 65px;
  font: inherit;
}
.note-tip {
  display: grid;
  gap: 6px;
  padding: 12px;
  border-radius: 10px;
  background: var(--surface);
}
.note-tip b {
  color: var(--green);
}
.judge-dialog h4 {
  margin: 0;
}
.judge .critique-lead {
  color: var(--ink);
  padding: 0;
}
.judge-dialog .commentary .controls {
  margin-top: 4px;
}
.judge-dialog .commentary .compact {
  background: var(--panel);
}
.breakdown {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px 18px;
}
.breakdown > div {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  row-gap: 6px;
}
.track {
  flex-basis: 100%;
}
.breakdown .counts {
  grid-column: 1 / -1;
  color: var(--muted);
}
.counts summary {
  color: var(--green);
  cursor: pointer;
}
.counts details[open] {
  width: 100%;
}
.counts small {
  display: block;
  margin-top: 6px;
}
.bar-marks {
  max-height: 94px;
  overflow-y: auto;
  padding: 3px;
}
.bar-marks button {
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--sea);
  color: var(--green);
}
.bar-marks button.weak {
  background: #f8e3d4;
  color: #884323;
}
:root[data-theme='night'] .bar-marks button.weak {
  background: #482f36;
  color: #ffb393;
}
.mistakes {
  display: grid;
  gap: 5px;
  max-height: 26vh;
  overflow-y: auto;
  padding: 3px;
}
.mistake {
  display: flex;
  align-items: center;
  gap: 6px;
  background: var(--surface);
  border-radius: 8px;
}
.mistake .locate {
  display: grid;
  flex: 1;
  gap: 4px;
  text-align: left;
  justify-content: start;
  border: 1px solid transparent;
  padding: 9px;
  border-radius: 8px;
}
.locate span {
  color: var(--muted);
  line-height: 1.5;
}
.mistake .compact {
  margin-right: 8px;
}
.mistakes button[aria-current='true'] {
  outline: 2px solid var(--green);
}
</style>
