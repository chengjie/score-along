import type { Step } from './score'
import { figureRhythm } from './notation'

type Row = { start: number; end: number }

// Printed measure numbers can repeat, including after a pickup. Use the local
// beat and the stave's attributes to find where a new stave must begin.
export function startsMeasure(step: Step, previous: Step) {
  return (
    step.offset <= previous.offset ||
    step.clef !== previous.clef ||
    step.fifths !== previous.fifths ||
    step.beats !== previous.beats ||
    step.unit !== previous.unit
  )
}

function lead(step: Step, previous: Step | undefined, lines: readonly boolean[]) {
  if (!lines[0]) return 6
  const clef = !previous || step.clef !== previous.clef
  const key = !previous || step.fifths !== previous.fifths
  const meter = !previous || step.beats !== previous.beats || step.unit !== previous.unit
  const sharps = clef || key ? Math.abs(step.fifths ?? 0) : 0
  const cancel = key ? Math.abs(previous?.fifths ?? 0) : 0
  return 10 + (clef ? 32 : 0) + (meter ? 24 : 0) + (sharps + cancel) * 11
}

export function noteSpace(s: Step, lines: readonly boolean[]) {
  const base = lines[2] ? 48 : lines[1] ? 40 : 36
  // Centre the digit under the head, leaving space on the right for
  // quarter extensions and repeated rest signs, even at a system edge.
  const rhythm = lines[1] ? figureRhythm(s) : undefined
  const number = rhythm?.override ? 130 : rhythm?.extra ? 2 * (10 + rhythm.extra * 14) : 0
  const symbols = lines[0] ? 12 * (s.chord?.length ?? 0) + (/[♯♮♭𝄫𝄪]/u.test(s.name) ? 8 : 0) : 0
  return Math.max(number, base + symbols, lines[1] && /[𝄫𝄪]/u.test(s.name) ? 70 : 0)
}

function barSpace(s: Step, previous: Step | undefined, notes: number, lines: readonly boolean[]) {
  const caption =
    !previous || s.fifths !== previous.fifths || s.unit !== previous.unit || s.beats !== previous.beats
  return Math.max(caption ? 118 : 48, lead(s, previous, lines) + notes)
}

// Use exactly the same minimum space for line breaking and justification.
// A larger window adds space between notes, not between the stave and its tabs.
export function paperColumns(
  steps: readonly Step[],
  groups: number[][],
  width: number,
  lines: readonly boolean[],
  openingWidth = 0,
) {
  // A single-line page indexes into the full score. Its first measure still
  // needs a clef and meter, and only the notes on this page share the spare room.
  const minimum = groups.map((g, index) =>
    barSpace(
      steps[g[0]],
      index ? steps[g[0] - 1] : undefined,
      g.reduce((sum, i) => sum + noteSpace(steps[i], lines), 0),
      lines,
    ),
  )
  if (minimum.length) minimum[0] = Math.max(minimum[0], openingWidth)
  const total = minimum.reduce((a, b) => a + b, 0)
  // An indivisible chord or triplet may itself exceed the viewport. Keep it at
  // its natural size here so the renderer can scale the whole system together.
  const extra = Math.max(0, width - total)
  const count = groups.reduce((sum, group) => sum + group.length, 0)
  return minimum.map((size, i) => size + (extra * groups[i].length) / count)
}

type Measure = { start: number; first: number; following: number }

// A key signature and clef add width at the start of a system. Keep both
// widths so we can move a complete measure across a break without remeasuring.
function measures(steps: readonly Step[], available: number, lines: readonly boolean[]) {
  const bars: Measure[] = []
  function add(start: number, notes: number, split = false) {
    bars.push({
      start,
      first: barSpace(steps[start], undefined, notes, lines),
      following: split ? Infinity : barSpace(steps[start], steps[start - 1], notes, lines),
    })
  }
  for (let first = 0; first < steps.length;) {
    let end = first
    let notes = 0
    do {
      notes += noteSpace(steps[end++], lines)
    } while (end < steps.length && !startsMeasure(steps[end], steps[end - 1]))
    if (barSpace(steps[first], undefined, notes, lines) <= available) {
      add(first, notes)
    } else {
      // Split only an oversized measure. Treat each triplet as one unbreakable
      // unit, even in a run of several adjacent triplets.
      let part = 0,
        start = first
      for (let i = first; i < end;) {
        const triple =
          i + 2 < end && steps[i].tuplet === 3 && steps[i + 1].tuplet === 3 && steps[i + 2].tuplet === 3
        let block = noteSpace(steps[i], lines)
        if (triple) block += noteSpace(steps[i + 1], lines) + noteSpace(steps[i + 2], lines)
        if (part && barSpace(steps[start], undefined, part + block, lines) > available) {
          add(start, part, true)
          start = i
          part = 0
        }
        part += block
        i += triple ? 3 : 1
      }
      add(start, part, true)
    }
    first = end
  }
  return bars
}

export function paperRows(steps: readonly Step[], width: number, lines: readonly boolean[]): Row[] {
  const available = Math.max(1, width - 6)
  const bars = measures(steps, available, lines)
  // Minimize row count first, then uneven stretching. A small preference for
  // groups of four measures keeps common phrases together at similar density.
  // Each start only considers breaks up to the first measure that won't fit.
  const plan: { count: number; cost: number; next: number }[] = []
  plan[bars.length] = { count: 0, cost: 0, next: bars.length }
  for (let i = bars.length - 1; i >= 0; i--) {
    let used = bars[i].first
    for (let next = i + 1; next <= bars.length; next++) {
      if (next > i + 1) {
        used += bars[next - 1].following
        if (used > available) break
      }
      const count = 1 + plan[next].count
      const cost = plan[next].cost + (available - used) ** 2 + ((next - i) % 4 ? 32 ** 2 : 0)
      const best = plan[i]
      if (!best || count < best.count || (count === best.count && cost <= best.cost)) {
        plan[i] = { count, cost, next }
      }
    }
  }
  const rows: Row[] = []
  for (let i = 0; i < bars.length; i = plan[i].next) {
    rows.push({ start: bars[i].start, end: (bars[plan[i].next]?.start ?? steps.length) - 1 })
  }
  return rows
}
