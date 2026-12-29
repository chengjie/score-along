import { tr, uiLabel } from '../i18n'
import { hasFingering } from '../music'
import { onsetToleranceMs, targetName, targets, type NoteResult, type ScoringPitch } from './follow'
import type { Step } from './score'
import { scoreMeter } from './scoreMeter'
import { heardNote } from './scoreFeedback'
import { barAt } from './scoreSession'
import type { ScoreInstrument } from './scoreGuide'

type Context = ScoringPitch & {
  bpm: number
  tolerance: number
  source: 'recording' | 'live'
  instrument?: ScoreInstrument
  topD?: boolean
}

export type Commentary = {
  title: string
  strength?: string
  observation: string
  suggestion: string
  focus?: { index: number; left: number; right: number }
  check?: boolean
}

// These are local measurement arrays. Sorting in place keeps the stored notes
// in score order and avoids a second copy for every historical take.
function median(values: number[]) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return Math.round((values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2)
}

type MeasuredNote = NoteResult & { cents: number; delay: number }
function measured(n: NoteResult): n is MeasuredNote {
  return n.cents !== null && n.delay !== null && n.duration > 0
}

// A similar offset on nearly every attack can be a shifted recording or input
// latency. A median outside the tolerance needs at least half the observations
// outside it, including the even case where the two middle values straddle it.
function commonOffset(heard: MeasuredNote[], total: number, bpm: number) {
  if (heard.length < 3 || heard.length < total * 0.8) return
  const limit = Math.floor(onsetToleranceMs(bpm))
  let outside = 0
  for (const n of heard) if (Math.abs(n.delay) > limit) outside++
  if (outside * 2 < heard.length) return
  const center = median(heard.map((n) => n.delay))
  if (Math.abs(center) <= limit) return
  let consistent = 0
  for (const n of heard) if (Math.abs(n.delay - center) <= 55) consistent++
  if (consistent >= total * 0.8) return center
}

// Both history and live commentary apply exactly these checks. History only
// needs the verdict, so leave meter layout, note labels and issue summaries
// to the report that is actually displayed.
export function assessTake(steps: Step[], notes: NoteResult[], context: Omit<Context, 'source'>) {
  const { bpm } = context
  const left = notes[0]?.index
  if (!steps[left] || !Number.isFinite(bpm) || bpm <= 0) return
  for (let i = 0; i < notes.length; i++) if (notes[i]?.index !== left + i || !steps[left + i]) return
  const right = left + notes.length - 1
  const goals = targets(steps, left, right, bpm, context)
  if (!goals.length) return
  if (context.instrument === 'harmonica') {
    const topD = !!context.topD
    let count = 0,
      first = -1
    for (const { midi, index } of goals) {
      if (!hasFingering(midi, topD)) {
        if (!count) first = index
        count++
      }
    }
    if (count) return { status: 'range', goals, first, count } as const
  }
  // A tie repeats the same measurements on each written continuation. Only
  // the original attack can provide pitch and timing evidence.
  const heard: MeasuredNote[] = []
  for (const goal of goals) {
    const note = notes[goal.index - left]
    if (measured(note)) heard.push(note)
  }
  if (heard.length * 2 < goals.length) return { status: 'sparse', goals, heard } as const
  const offset = commonOffset(heard, goals.length, bpm)
  if (offset !== undefined) return { status: 'shifted', goals, heard, offset } as const
  return { status: 'ready', goals, heard } as const
}

type Goals = ReturnType<typeof targets>
const priorities = ['错音', '漏音', '多奏', '抢拍', '拖拍', '偏高', '偏低', '时值短', '时值长']

function primaryIssue(goals: Goals, notes: NoteResult[]) {
  const left = notes[0].index
  const occurrences = new Map<string, { index: number; count: number }>()
  function add(issue: string, index: number) {
    const found = occurrences.get(issue)
    if (found) found.count++
    else occurrences.set(issue, { index, count: 1 })
  }
  for (const g of goals) {
    const { issues } = notes[g.index - left]
    for (const issue of issues.length > 1 ? new Set(issues) : issues)
      if (issue !== '多奏') add(issue, g.index)
  }
  // Extra attacks have their own physical position, including on rests or
  // inside a tie. Group by location rather than guessing an attack count.
  for (const n of notes) if (n.issues.includes('多奏')) add('多奏', n.index)
  let main: { cause: string; index: number; count: number } | undefined
  for (const cause of priorities) {
    const hit = occurrences.get(cause)
    if (hit && (!main || hit.count > main.count)) main = { cause, ...hit }
  }
  return main
}

// A rest or an extra attack inside a tie interrupts an otherwise clean run.
function bestRun(goals: Goals, notes: NoteResult[]) {
  const left = notes[0].index
  let run = 0,
    best = 0,
    first = 0
  for (const [i, g] of goals.entries()) {
    const prev = goals[i - 1]
    if (!prev || prev.last + 1 !== g.index) run = 0
    const n = notes[g.index - left]
    run = measured(n) && !n.issues.length ? run + 1 : 0
    for (let j = g.index + 1; j <= g.last && run; j++)
      if (notes[j - left].issues.includes('多奏')) run = 0
    if (run > best) {
      best = run
      first = goals[i - run + 1].index
    }
  }
  return { first, best }
}

export function critique(steps: Step[], notes: NoteResult[], context: Context): Commentary {
  const { tolerance, instrument } = context
  const assessment = assessTake(steps, notes, context)
  if (!assessment)
    return {
      title: tr('critique.noMelodyToAssess'),
      observation: tr('critique.thisPassageContainsNoCompleteNotes'),
      suggestion: tr('critique.tryAPassageWithClearSingle'),
      check: true,
    }
  const { goals } = assessment
  const left = notes[0].index,
    right = left + notes.length - 1
  let grid: ReturnType<typeof scoreMeter> | undefined
  function where(i: number) {
    grid ??= scoreMeter(steps, left, right)
    const s = steps[i]
    return tr('scorePractice.atBeat', { v0: s.bar, v1: grid.at(s.start - steps[left].start).beat })
  }
  function focus(index: number) {
    const span = barAt(steps, index)!
    let a = Math.max(left, span.left),
      b = Math.min(right, span.right)
    // A bar of rests cannot be played on its own in microphone mode.
    if (!steps.slice(a, b + 1).some((n) => n.midi !== null)) {
      const next = goals.find((n) => n.index > b)
      if (next) b = next.last
      else a = goals.at(-1)!.index
    }
    // A bar can start or finish halfway through a single sustained sound.
    while (a > left && steps[a].tieIn) a--
    while (b < right && steps[b].tieOut) b++
    return { index, left: a, right: b }
  }
  if (assessment.status === 'range') {
    const { first, count } = assessment
    return {
      title: tr('critique.checkHarmonicaRangeFirst'),
      check: true,
      focus: focus(first),
      observation:
        where(first) +
        tr('critique.symbol') +
        targetName(steps[first], context) +
        tr('critique.isOutsideTheCurrentHarmonicaRange') +
        count +
        tr('critique.notesOutsideTheRange'),
      suggestion: tr('critique.checkTranspositionSuggestionsInToolsOr'),
    }
  }
  const { heard } = assessment
  const total = goals.length
  const record = context.source === 'recording'
  if (assessment.status === 'sparse') {
    return {
      title: tr('critique.tooFewNotesMatchedTheScore'),
      check: true,
      observation:
        tr('critique.thisPassageHas') +
        total +
        tr('critique.targetNotesOnly') +
        heard.length +
        tr('critique.matchedTooFewToAssessThe'),
      suggestion: record
        ? tr('critique.checkTheLinkedScoreFirstBeat')
        : tr('critique.checkTheSelectionTempoAndMic'),
    }
  }
  let aligned = 0,
    timely = 0
  for (const n of heard) {
    if (Math.abs(n.cents) <= tolerance && !n.issues.some((i) => /错音|偏高|偏低/.test(i))) aligned++
    if (!n.issues.some((i) => /抢拍|拖拍/.test(i))) timely++
  }
  const pitchGood = aligned / total >= 0.8
  const timeGood = timely / total >= 0.8
  const accuracy =
    total < 2
      ? undefined
      : pitchGood
        ? total +
          tr('critique.targetNotesOfWhich') +
          aligned +
          tr('critique.wereWithin') +
          tolerance +
          tr('critique.cents')
        : timeGood
          ? total +
            tr('critique.targetNotesOfWhich') +
            timely +
            tr('critique.startedWithinTheTimingTolerance')
          : undefined
  if (assessment.status === 'shifted') {
    const center = assessment.offset
    return {
      title: tr('critique.checkOverallAlignmentFirst'),
      check: true,
      strength: pitchGood ? accuracy : undefined,
      observation:
        tr('critique.mostNotesStarted') +
        (center > 0 ? tr('critique.late2') : tr('critique.early2')) +
        tr('critique.withAMedianOffsetOfAbout') +
        Math.abs(center) +
        tr('critique.ms'),
      suggestion: record
        ? tr('critique.alignTheFirstBeatOfThe')
        : tr('critique.checkLatencyCompensationInPlaybackThen'),
    }
  }
  const issue = primaryIssue(goals, notes)
  if (!issue) {
    const cents = median(heard.map((n) => Math.abs(n.cents)))
    const delay = median(heard.map((n) => Math.abs(n.delay)))
    return {
      title: total === 1 ? tr('critique.rightOnTarget') : tr('critique.steadyPitchAndTiming'),
      observation:
        total === 1
          ? tr('critique.pitchDeviation') +
            cents +
            tr('critique.centsTimingDeviation') +
            delay +
            tr('critique.ms')
          : tr('critique.all') +
            total +
            tr('critique.notesMatchedMedianPitchDeviation') +
            cents +
            tr('critique.centsMedianTimingDeviation') +
            delay +
            tr('critique.ms'),
      suggestion:
        total === 1
          ? tr('critique.holdThisNoteAgainAndCheck')
          : tr('critique.keepThisTempoNextTimeWatch'),
    }
  }
  const { index, count, cause } = issue
  const s = steps[index]
  const place = where(index)
  const repeated = count > 1 ? tr('critique.thisOccurredIn') + count + tr('critique.places') : ''
  const { first, best } = bestRun(goals, notes)
  const strength = best >= 3 ? tr('critique.accurateRun', { v0: where(first), v1: best }) : accuracy
  const common = { strength, focus: focus(index) }
  const title = tr('critique.issueAtBar', { v0: s.bar, v1: uiLabel(cause) })
  if (cause === '多奏') {
    const rest = s.midi === null
    return {
      ...common,
      title,
      observation:
        place +
        (rest ? tr('critique.soundDetectedDuringTheRest') : tr('critique.extraAttackDetectedNearby')) +
        repeated,
      suggestion: rest
        ? tr('critique.countTheRestSilentlyAndWait')
        : s.tieIn || s.tieOut
          ? tr('critique.startATiedNoteOnlyOnce')
          : tr('critique.slowDownThisBarAndListen'),
    }
  }
  // Only extra attacks can be attached to a rest or a continuation.
  const attack = goals.find((goal) => goal.index === index)!
  const point = place + tr('critique.symbol') + targetName(s, context)
  const n = notes[index - left]
  if (cause === '漏音')
    return {
      ...common,
      title,
      observation: point + tr('critique.hadNoDistinctAttack') + repeated,
      suggestion:
        index > left && steps[index - 1]?.midi === s.midi && !s.tieIn
          ? tr('critique.theseNotesShareAPitchStart')
          : tr('critique.checkThisNoteInNoteBy'),
    }
  if (cause === '错音') {
    const cents = n.cents!
    const octave = Math.abs(Math.abs(cents) - 1200) <= 50
    return {
      ...common,
      title,
      observation:
        tr('critique.wrongPitch', {
          v0: point,
          v1: heardNote(attack.midi, cents, context.register === 'free'),
          v2: cents > 0 ? tr('scoreJudge.sharp') : tr('scoreJudge.flat'),
          v3: octave ? tr('critique.octaveDistance') : Math.abs(cents) + tr('practiceHistory.cents'),
        }) + repeated,
      suggestion:
        instrument === 'voice'
          ? tr('critique.checkTheSyllableAndOctaveSettings')
          : octave
            ? tr('critique.checkTheTargetOctavePreviewThis')
            : index === goals[0].index
              ? tr('critique.listenToTheStartingNoteMatch')
              : tr('critique.listenToThisNoteThenConnect'),
    }
  }
  if (cause === '抢拍' || cause === '拖拍') {
    const early = n.delay! < 0
    return {
      ...common,
      title,
      observation:
        point +
        (early ? tr('critique.cameEarlyBy') : tr('critique.cameLateBy')) +
        Math.abs(n.delay!) +
        tr('critique.ms') +
        repeated,
      suggestion: early
        ? index === left
          ? tr('critique.countTheLeadInAndStart')
          : tr('critique.countTheEntirePrecedingNoteOr')
        : tr('critique.clapTheRhythmWithTheMetronome'),
    }
  }
  if (cause === '偏高' || cause === '偏低') {
    return {
      ...common,
      title,
      observation:
        tr('critique.averagePitch', { v0: point, v1: uiLabel(cause), v2: Math.abs(n.cents!) }) +
        repeated,
      suggestion:
        instrument === 'piano'
          ? tr('critique.playTheNoteAgainCheckThe')
          : instrument === 'guitar'
            ? tr('critique.checkOpenStringTuningThenFret')
            : instrument === 'harmonica'
              ? tr('critique.listenToTheReferencePitchRelax')
              : tr('critique.listenToTheReferencePitchSustain'),
    }
  }
  // BPM here is expressed in quarter notes. Count the actual beats on the
  // player's metronome, including a meter change under a tie.
  let pulses = 0
  for (let i = index; i <= attack.last; i++) pulses += steps[i].length / steps[i].unit
  const rounded = Math.round(pulses * 100) / 100
  const beats =
    (Math.abs(rounded - pulses) < 1e-6 ? '' : tr('critique.about')) + rounded + tr('composer.beats')
  const short = cause === '时值短'
  return {
    ...common,
    title,
    observation:
      point +
      tr('critique.shouldLast') +
      beats +
      tr('critique.about2') +
      Math.round(attack.end - attack.begin) +
      tr('critique.msDetected') +
      n.duration +
      tr('critique.ms') +
      repeated,
    suggestion:
      attack.last > index
        ? tr('critique.countBothEndsOfTheTie')
        : attack.last === right
          ? tr('critique.practiceThePhraseEndingAloneCount') +
            beats +
            tr('critique.thenRelease') +
            (short
              ? tr('critique.startSlowlyAndKeepTheSound')
              : tr('critique.countOneMoreBeatSilentlyAfter'))
          : short
            ? tr('critique.slowDownAndCountTheFull')
            : tr('critique.releaseTheNoteExactlyWhenThe'),
  }
}
