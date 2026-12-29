import { tr, uiLabel, locale } from '../i18n'
import { PitchDetector } from 'pitchy'
import { compare, Follower, hasShortNotes, targets } from './follow'
import { harmonicaShiftLabel } from './harmonicaShift'
import { createDetector } from '../detector'
import { scoreTitle } from './repertoire'
import { scoreBreakdown } from './scoreFeedback'
import { critique } from './critique'
import { rate, samples, type Tape } from './tape'
import type { Sheet } from './scoreFiles'
import { performanceSteps } from './notation'
import type { Step } from './score'
import { db, rms } from '../capture/process'

// Use positions rather than printed numbers. Pickups can be numbered zero, and
// the same printed number can occur several times after a repeat.
export function recordingMeasures(steps: Step[]) {
  const counts = new Map<string, number>()
  return steps.flatMap((step, index) => {
    if (index && step.offset > 0 && step.bar === steps[index - 1].bar) return []
    const ordinal = (counts.get(step.bar) ?? 0) + 1
    counts.set(step.bar, ordinal)
    return [
      {
        index,
        name:
          ordinal > 1
            ? tr('review.barRepeat', { bar: step.bar, n: ordinal })
            : tr('staffView.barNumber', { bar: step.bar }),
      },
    ]
  })
}

// The saved take determines its register, even after switching instruments.
export function recordingSteps(t: Tape, s: Sheet) {
  return performanceSteps(s.steps, t.sheet === s.id ? (t.harmonicaShift ?? 0) : 0)
}

export function review(t: Tape, s: Sheet, a4: number, tolerance: number, left = 0) {
  const steps = recordingSteps(t, s)
  const pcm = samples(t.audio)
  const seconds = pcm.length / rate
  const duration = seconds - t.start
  const start = recordingMeasures(steps).find((m) => m.index === left)
  if (!start || !(t.bpm >= 30 && t.bpm <= 200 && t.start >= 0 && duration > 0))
    throw Error(tr('review.checkTheSyncPointAndTempo'))
  const beat = 60 / t.bpm
  const origin = steps[left].start
  const position = (i: number) => (steps[i].start - origin) * beat
  const until = (i: number) => position(i) + steps[i].length * beat
  let end = left - 1
  while (end + 1 < steps.length && until(end + 1) <= duration + 1 / rate) end++
  // A recording ending in the middle of a tie contains no evidence of its release.
  while (end >= left && steps[end].tieOut) end--
  if (end < left) throw Error(tr('review.noCompleteNotesAfterTheFirst'))
  const goals = targets(steps, left, end, t.bpm)
  if (!goals.length) throw Error(tr('review.theRecordingCoversOnlyRestsChoose'))
  const follow = new Follower(steps, left, end, t.bpm, a4)
  const frame = new Float32Array(1024)
  // At the recording rate the same short-note window spans 1024 samples.
  // Include both ends of the saved take so the first and last attacks
  // get as much evidence as those in the middle of a phrase.
  const shortNotes = hasShortNotes(goals)
  const hop = shortNotes ? 128 : 512
  const detect = shortNotes
    ? createDetector(frame.length, rate, { shortNotes })
    : recordingDetector(frame.length)
  const padding = shortNotes ? frame.length / 2 : 0
  const last = until(end),
    levels: number[] = []
  // Keep a brief lead-in so a genuinely early first attack is not clipped to zero.
  const lead = Math.min(0.28, beat * 0.48)
  for (
    let i = Math.max(-padding, Math.floor((t.start - lead) * rate) - 512);
    i + frame.length <= pcm.length + padding;
    i += hop
  ) {
    const sec = (i + 512) / rate - t.start
    // At the end of a score, keep following the existing sound until its
    // release. Never admit a fresh attack or part of the next written note.
    if (sec > last) {
      const tail = follow.sounds.at(-1)
      if (end + 1 < steps.length || !tail || tail.begin >= last * 1000 || sec * 1000 - tail.end > 100)
        break
    }
    for (let j = 0; j < frame.length; j++) frame[j] = (pcm[i + j] ?? 0) / 32768
    const { hz: f, db: level } = detect(frame, sec * 1000)
    if (f && sec >= 0 && sec <= last) levels.push(level)
    follow.push(sec * 1000, f, level)
  }
  const sounds = follow.sounds.filter((a) => a.end > 0 && a.begin < last * 1000)
  if (!sounds.length) throw Error(tr('review.noClearSingleNotesToAssess'))
  const r = compare(steps, left, end, t.bpm, tolerance, sounds)
  const commentary = critique(steps, r.notes, { bpm: t.bpm, tolerance, source: 'recording' })
  const onset = r.notes[goals[0].index - left].delay
  const final = goals.at(-1)!
  const delay = r.notes[final.index - left].delay
  const finalSound = sounds.find((a) => Math.round(a.begin - final.begin) === delay)
  const release = finalSound ? Math.round(finalSound.end - final.end) : null
  // Count gaps inside a single written sustain only. Breaths, rests and normal
  // rearticulation between adjacent notes must not be called interruptions.
  const gaps: number[] = []
  let goal = 0
  for (let i = 1; i < sounds.length; i++) {
    const before = sounds[i - 1].end,
      after = sounds[i].begin
    while (goal < goals.length && goals[goal].end <= before) goal++
    if (goal === goals.length) break
    if (after - before > 100 && before > goals[goal].begin && after < goals[goal].end)
      gaps.push(after - before)
  }
  levels.sort((a, b) => a - b)
  const span = levels[Math.floor(0.9 * levels.length)] - levels[Math.floor(0.1 * levels.length)]
  const signed = (v: number | null) =>
    v === null ? tr('review.unmatched') : (v > 0 ? '+' : '') + v + ' ms'
  const summary = [
    t.title + ' · ' + new Date(t.time).toLocaleString(locale.value),
    scoreTitle(s) +
      ' · ' +
      t.bpm +
      tr('review.bpmFrom') +
      start.name +
      tr('review.firstBeat') +
      t.start.toFixed(2) +
      tr('captureStudio.s'),
    ...(t.sheet === s.id && t.harmonicaShift
      ? [tr('review.soundingPitch') + harmonicaShiftLabel(t.harmonicaShift)]
      : []),
    tr('review.targetNotes') +
      goals.length +
      tr('review.firstAttack') +
      signed(onset) +
      tr('review.finalRelease') +
      signed(release),
    tr('review.relativeLevelRange') +
      span +
      tr('review.dbGapsOver100MsWithin') +
      gaps.length +
      tr('practiceTools.places'),
  ]
  if (!commentary.check) {
    const b = scoreBreakdown(steps, r.notes)
    summary.push(
      tr('review.pitchTimingDurationMissedExtra', {
        v0: b.pitch,
        v1: b.total,
        v2: b.timing,
        v3: b.total,
        v4: b.duration,
        v5: b.total,
        v6: b.missed,
        v7: b.extra,
      }),
    )
  }
  const segment = (a: number, b: number) => ({
    from: Math.max(0, t.start + position(a) - 0.25),
    to: Math.min(
      seconds,
      t.start + until(b) + (b === final.last ? Math.max(0, release ?? 0) / 1000 : 0) + 0.25,
    ),
  })
  const focus = commentary.focus
  const excerpt = focus ? segment(focus.left, focus.right) : segment(left, end)
  const byStart = new Map(goals.map((g) => [g.index, g]))
  const errors = r.notes.flatMap((n) => {
    const step = steps[n.index]
    // Tied continuations repeat their attack's timing and pitch flags. A new
    // onset midway through the tie, however, has its own location.
    const issues = step.tieIn && n.index > left ? n.issues.filter((v) => v === '多奏') : n.issues
    if (!issues.length) return []
    const location = t.start + position(n.index)
    return [
      {
        ...segment(n.index, byStart.get(n.index)?.last ?? n.index),
        detail: tr('review.noteDetail', {
          bar: step.bar,
          time: location.toFixed(2),
          note: uiLabel(step.name),
          issues: [...new Set(issues)].map(uiLabel).join(tr('staffView.listSeparator')),
        }),
      },
    ]
  })
  const text = [
    ...summary,
    tr('review.performanceReview') + commentary.title,
    commentary.strength,
    commentary.observation,
    commentary.suggestion,
    focus
      ? tr('review.playExcerptRecording') +
        excerpt.from.toFixed(2) +
        ' – ' +
        excerpt.to.toFixed(2) +
        tr('captureStudio.s')
      : '',
    ...(commentary.check
      ? []
      : [
          tr('review.thisPassage') + r.score + tr('practiceHistory.pts2'),
          ...errors.map((e) => e.detail),
        ]),
    t.note,
  ]
    .filter(Boolean)
    .join('\n')
  return { ...r, commentary, excerpt, errors, text, summary, span, release, onset, gaps }
}
function recordingDetector(size: number) {
  const detector = PitchDetector.forFloat32Array(size)
  return (frame: Float32Array) => {
    const level = db(rms(frame))
    const [hz, clarity] = level > -55 ? detector.findPitch(frame, rate) : [0, 0]
    return { hz: hz >= 70 && hz < 4000 && clarity >= 0.88 ? hz : null, db: level }
  }
}

export function splice(pcm: Int16Array, a: number, b: number, cut: boolean) {
  const l = Math.max(0, Math.round(a * rate)),
    r = Math.min(pcm.length, Math.round(b * rate))
  if (r <= l) throw Error(tr('review.invalidSelection'))
  if (!cut) return pcm.slice(l, r)
  const p = new Int16Array(pcm.length - (r - l))
  p.set(pcm.subarray(0, l))
  p.set(pcm.subarray(r), l)
  const fade = Math.min(80, l, p.length - l)
  for (let i = 0; i < fade; i++) {
    p[l + i] *= i / fade
    p[l - i - 1] *= i / fade
  }
  return p
}
