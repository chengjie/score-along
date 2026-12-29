import { tr } from '../i18n'
import type { Reed } from '../music'
import { inspect } from './analysis'
import { practiceTempo } from './coach'
import { breathCues } from './phrasing'
import { practicePhraseIndex, practicePhrases, type PracticePhrase } from './practicePhrases'
import { slurStart, slurStop, type Step } from './score'
import { scoreMeter } from './scoreMeter'

export type PracticeRange = PracticePhrase
export type PracticeHint = PracticeRange & {
  kind: 'leap' | 'repeat' | 'motif' | 'rest' | 'rhythm'
  title: string
  detail: string
  crossing: boolean
  related?: PracticeRange[]
}
export type PracticePlan = {
  target: PracticeRange
  local: PracticeRange
  whole: PracticeRange
  outside: boolean
}

export function drillTempo(
  originalBpm: number,
  currentBpm: number,
  source: 'manual' | 'bookmark' | 'score' = 'manual',
  scoredBpm = currentBpm,
) {
  if (source === 'bookmark') return practiceTempo(currentBpm)
  const base = source === 'score' ? scoredBpm : originalBpm
  return practiceTempo(Math.min(currentBpm, base * 0.75))
}

const outside = (r: PracticeRange, scope: PracticeRange) => r.left < scope.left || r.right > scope.right

function tied(a: Step, b: Step) {
  return a.midi !== null && a.midi === b.midi && (a.tieOut || b.tieIn)
}

// Only the tied attack is the target. Playback also keeps its surrounding slur intact.
function complete(steps: Step[], { left, right }: PracticeRange, slurs = false) {
  function joined(i: number) {
    const a = steps[i - 1],
      b = steps[i]
    return tied(a, b) || (slurs && (slurStart(a.slur) || b.slur === '连奏' || slurStop(b.slur)))
  }
  while (left > 0 && joined(left)) left--
  while (right + 1 < steps.length && joined(right + 1)) right++
  return { left, right }
}

export function practicePlan(
  steps: Step[],
  selection: PracticeRange,
  scope: PracticeRange,
  phrases = practicePhrases(steps),
  withContext = true,
): PracticePlan | undefined {
  if (
    !steps[selection.left] ||
    !steps[selection.right] ||
    !steps[scope.left] ||
    !steps[scope.right] ||
    !phrases.length
  )
    return
  let left = Math.min(selection.left, selection.right)
  let right = Math.max(selection.left, selection.right)
  while (left > 0 && steps[left].midi === null && steps[left - 1].midi === null) left--
  while (right + 1 < steps.length && steps[right].midi === null && steps[right + 1].midi === null)
    right++
  const target = complete(steps, { left, right })
  left = target.left
  right = target.right
  const bounds = outside(target, scope) ? { left: 0, right: steps.length - 1 } : scope
  // One written beat on either side, in the meter of that side of a barline.
  // A rest exercise needs the release and re-entry even if the rest alone was selected.
  const before = steps[left].start - (steps[left - 1]?.unit ?? 0)
  const after = steps[right].start + steps[right].length + (steps[right + 1]?.unit ?? 0)
  if (withContext || !steps.slice(left, right + 1).some((s) => s.midi !== null)) {
    if (left > 0 && steps[left].midi === null) left--
    if (right + 1 < steps.length && steps[right].midi === null) right++
    while (left > bounds.left && steps[left].start > before + 1e-8) left--
    while (right < bounds.right && steps[right + 1].start < after - 1e-8) right++
  }
  const local = complete(steps, { left, right }, true)
  const first = phrases[practicePhraseIndex(phrases, local.left)]
  const last = phrases[practicePhraseIndex(phrases, local.right)]
  if (!first || !last) return
  const whole = complete(
    steps,
    {
      left: Math.min(local.left, Math.max(bounds.left, first.left)),
      right: Math.max(local.right, Math.min(bounds.right, last.right)),
    },
    true,
  )
  return { target, local, whole, outside: outside(whole, scope) }
}

// Find relationships on the complete score. Filtering the input instead would hide
// the jump into a selected phrase, and repetitions in other parts of the piece.
export function practiceHints(steps: Step[], scope: PracticeRange, analysis = inspect(steps)) {
  const hints: PracticeHint[] = []
  if (!steps.length) return hints
  const grid = scoreMeter(steps, 0, steps.length - 1)
  const intersects = (r: PracticeRange) => r.right >= scope.left && r.left <= scope.right
  function add(
    range: PracticeRange,
    kind: PracticeHint['kind'],
    title: string,
    text: string,
    related?: PracticeRange[],
  ) {
    const r = complete(steps, range)
    if (!intersects(r)) return
    const s = steps[r.left]
    const detail = tr('scoreJudge.barBeat', {
      v0: s.bar,
      v1: grid.at(s.start - grid.start).beat,
      v2: text,
    })
    hints.push({ ...r, kind, title, detail, crossing: outside(r, scope), related })
  }
  for (const leap of analysis.leaps) {
    const a = steps[leap.left],
      b = steps[leap.right]
    const direction = b.midi! > a.midi! ? tr('phrasing.ascending') : tr('hands.descending')
    add(
      leap,
      'leap',
      direction + tr('practiceTools.leap'),
      tr('practiceTools.leapNotes', { v0: a.name, v1: b.name, v2: leap.interval }),
    )
  }
  for (const [i, group] of analysis.motives.entries()) {
    const ranges = group.map((r) => complete(steps, r))
    const match = ranges.find((r) => !outside(r, scope)) ?? ranges.find(intersects)
    if (!match) continue
    const related = ranges.filter((r) => r !== match)
    add(
      match,
      'motif',
      tr('practiceTools.repeatedMotif') + (i + 1),
      tr('practiceTools.foundIn') + group.length + tr('practiceTools.places'),
      related,
    )
  }
  let dividedThrough = -1
  for (let left = 0; left < steps.length; left++) {
    const s = steps[left],
      prev = steps[left - 1]
    if (s.midi === null) {
      let right = left
      while (steps[right + 1]?.midi === null) right++
      if (steps[right + 1])
        add(
          { left, right: right + 1 },
          'rest',
          tr('practiceTools.reEntryAfterARest'),
          tr('practiceTools.restFollowedBy') + steps[right + 1].name,
        )
      left = right
      continue
    }
    if (prev && s.midi === prev.midi && !tied(prev, s)) {
      add(
        { left: left - 1, right: left },
        'repeat',
        tr('practiceTools.repeatedNote'),
        s.name + tr('practiceTools.rearticulation'),
      )
    }
    const note = complete(steps, { left, right: left })
    let beats = 0
    for (let j = left; j <= note.right; j++) beats += steps[j].length / steps[j].unit
    if (beats > 1 + 1e-8) {
      add(
        note,
        'rhythm',
        tr('practiceTools.sustainALongNote'),
        s.name + ' · ' + Number(beats.toFixed(2)) + tr('composer.beats'),
      )
    } else if (beats < 1 - 1e-8 && left > dividedThrough) {
      let right = left
      const pulse = grid.at(s.start - grid.start)
      while (steps[right + 1]?.midi != null) {
        const next = grid.at(steps[right + 1].start - grid.start)
        if (next.beat !== pulse.beat || next.bar !== pulse.bar) break
        right++
      }
      add(
        { left, right },
        'rhythm',
        s.tuplet === 3 ? tr('describeRhythm.triplet') : tr('practiceTools.beatSubdivisions'),
        tr('practiceTools.practiceStartingOnTheBeat'),
      )
      dividedThrough = right
    }
    left = note.right
  }
  return hints
}

export type BreathHint = PracticeRange & { detail: string; seconds?: number }

export function breathHints(
  steps: Step[],
  routes: (Reed | null)[],
  bpm: number,
  breaths: number[],
  span: number,
  scope: PracticeRange,
) {
  const result: BreathHint[] = []
  // Only the final warning in each run is useful. A manual breath starts a new run.
  for (const cue of breathCues(steps, routes, bpm, breaths, span, scope)) {
    const { index, start, seconds, markedStart } = cue
    if (seconds < span) result.push({ left: index, right: index, detail: cue.detail })
    else {
      if (result.at(-1)?.left === start) result.pop()
      const detail =
        markedStart && start !== index ? tr('practiceTools.startAfterABreath') + cue.detail : cue.detail
      result.push({ left: start, right: index, detail, seconds })
    }
  }
  return result
}
