import type { Reed } from '../music'
import { inspect } from './analysis'
import { practiceTempo } from './coach'
import { phrase } from './phrasing'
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
    const detail = '第 ' + s.bar + ' 小节第 ' + grid.at(s.start - grid.start).beat + ' 拍 · ' + text
    hints.push({ ...r, kind, title, detail, crossing: outside(r, scope), related })
  }
  for (const leap of analysis.leaps) {
    const a = steps[leap.left],
      b = steps[leap.right]
    const direction = b.midi! > a.midi! ? '上行' : '下行'
    add(leap, 'leap', direction + '大跳', a.name + ' → ' + b.name + '（' + leap.interval + ' 半音）')
  }
  for (const [i, group] of analysis.motives.entries()) {
    const ranges = group.map((r) => complete(steps, r))
    const match = ranges.find((r) => !outside(r, scope)) ?? ranges.find(intersects)
    if (!match) continue
    const related = ranges.filter((r) => r !== match)
    add(match, 'motif', '重复动机 ' + (i + 1), '全曲共 ' + group.length + ' 处', related)
  }
  let dividedThrough = -1
  for (let left = 0; left < steps.length; left++) {
    const s = steps[left],
      prev = steps[left - 1]
    if (s.midi === null) {
      let right = left
      while (steps[right + 1]?.midi === null) right++
      if (steps[right + 1])
        add({ left, right: right + 1 }, 'rest', '休止再入', '休止后接 ' + steps[right + 1].name)
      left = right
      continue
    }
    if (prev && s.midi === prev.midi && !tied(prev, s)) {
      add({ left: left - 1, right: left }, 'repeat', '同音再起', s.name + ' 重新起音')
    }
    const note = complete(steps, { left, right: left })
    let beats = 0
    for (let j = left; j <= note.right; j++) beats += steps[j].length / steps[j].unit
    if (beats > 1 + 1e-8) {
      add(note, 'rhythm', '长音保持', s.name + ' · ' + Number(beats.toFixed(2)) + ' 拍')
    } else if (beats < 1 - 1e-8 && left > dividedThrough) {
      let right = left
      const pulse = grid.at(s.start - grid.start)
      while (steps[right + 1]?.midi != null) {
        const next = grid.at(steps[right + 1].start - grid.start)
        if (next.beat !== pulse.beat || next.bar !== pulse.bar) break
        right++
      }
      add({ left, right }, 'rhythm', s.tuplet === 3 ? '三连音' : '拍内细分', '跟拍练习起音')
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
  const selected = steps.slice(scope.left, scope.right + 1)
  const marks = new Set(breaths.filter((i) => i >= scope.left && i <= scope.right))
  const tips = phrase(
    selected,
    routes.slice(scope.left, scope.right + 1),
    bpm,
    Array.from(marks, (i) => i - scope.left),
    span,
  )
  // Only the final warning in each run is useful. A manual breath starts a new run.
  let start = scope.left,
    seconds = 0
  for (const [j, tip] of tips.entries()) {
    const i = scope.left + j,
      route = routes[i]
    if (!route || routes[i - 1]?.draw !== route.draw || marks.has(i)) {
      start = i
      seconds = 0
    }
    if (route) seconds += (selected[j].length * 60) / bpm
    if (!tip) continue
    if (seconds < span) result.push({ left: i, right: i, detail: tip })
    else {
      if (result.at(-1)?.left === start) result.pop()
      const detail = marks.has(start) && start !== i ? '换气后起音 · ' + tip : tip
      result.push({ left: start, right: i, detail, seconds })
    }
  }
  return result
}
