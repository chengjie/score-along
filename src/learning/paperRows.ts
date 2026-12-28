import type { Step } from './score'
import { figureRhythm, numbered } from './notation'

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
  // A pitch already covered by the key signature needs no extra symbol.
  const accidental = /[♯♮♭𝄫𝄪]/u.test(s.name) && numbered(s).text.length > 1
  const symbols = lines[0] ? 12 * (s.chord?.length ?? 0) + (accidental ? 8 : 0) : 0
  return Math.max(number, base + symbols, lines[1] && /[𝄫𝄪]/u.test(s.name) ? 70 : 0)
}

function barSpace(s: Step, previous: Step | undefined, notes: number, lines: readonly boolean[]) {
  const caption =
    !previous || s.fifths !== previous.fifths || s.unit !== previous.unit || s.beats !== previous.beats
  return Math.max(caption ? 118 : 48, lead(s, previous, lines) + notes)
}

// Allocate the same width per quarter note wherever possible. Lock dense
// groups at their readable minimum before sharing the remaining space.
function byDuration(minimum: number[], lengths: number[], available: number) {
  const required = minimum.reduce((sum, w) => sum + w, 0)
  if (!minimum.length || available <= required) return minimum
  let time = lengths.reduce((sum, n) => sum + n, 0)
  const order = minimum.map((w, i) => ({ i, ratio: w / lengths[i] }))
  order.sort((a, b) => b.ratio - a.ratio)
  for (const { i, ratio } of order) {
    if (ratio <= available / time) break
    available -= minimum[i]
    time -= lengths[i]
  }
  const unit = available / time
  return minimum.map((w, i) => Math.max(w, lengths[i] * unit))
}

export function paperColumns(
  steps: readonly Step[],
  groups: number[][],
  width: number,
  lines: readonly boolean[],
  openingWidth = 0,
  measuredHeaders?: readonly number[],
) {
  // The clef, key and meter occupy space before the first beat. Exclude
  // them when comparing the durations of bars on the same system.
  const headers: number[] = []
  const lengths: number[] = []
  const minimum = groups.map((g, index) => {
    const first = steps[g[0]]
    const previous = index ? steps[g[0] - 1] : undefined
    const header = measuredHeaders?.[index] ?? lead(first, previous, lines)
    headers.push(header)
    lengths.push(g.reduce((sum, i) => sum + steps[i].length, 0))
    const notes = g.reduce((sum, i) => sum + noteSpace(steps[i], lines), 0)
    const caption = barSpace(first, previous, 0, lines)
    return Math.max(notes, caption - header, (index ? 0 : openingWidth) - header)
  })
  const room = width - headers.reduce((a, b) => a + b, 0)
  // A little of the padding around ordinary glyphs can be shared with a
  // neighbouring sparse bar. Never squeeze an already overflowing page.
  const share = room / groups.length
  const equal =
    minimum.reduce((a, b) => a + b, 0) <= room &&
    groups.every(([i], j) => {
      const s = steps[i]
      return (
        s.offset === 0 &&
        Math.abs(lengths[j] - (s.beats ?? 4) * s.unit) < 1e-6 &&
        Math.abs(lengths[j] - lengths[0]) < 1e-6 &&
        minimum[j] <= share * paddingLimit &&
        (j > 0 || share + headers[j] >= openingWidth)
      )
    })
  const body = equal ? minimum.map(() => share) : byDuration(minimum, lengths, room)
  return body.map((w, i) => w + headers[i])
}

type NoteSpace = { left: number; right: number; length: number; extra: number }

// Anchor onsets to elapsed musical time. Reserve enough room for the
// remaining glyphs from the right, then clamp only the crowded onsets.
// A short note at the end must not rescale the entire bar.
export function notePositions(spaces: NoteSpace[], width: number, beatUnit?: number) {
  if (!spaces.length) return []
  const room = Math.max(0, width)
  const required = spaces.reduce((sum, s) => sum + s.left + s.right, 0)
  const scale = Math.min(1, room / required)
  const length = spaces.reduce((sum, s) => sum + s.length, 0)
  const quarter = room / length
  // The reader starts at the centre of the first beat, or first quarter
  // for longer beats with dashes. Standalone examples can centre a rest.
  const centered = !beatUnit && spaces.length === 1 && !spaces[0].extra
  const edge = Math.min(1, beatUnit ?? spaces.at(-1)!.length)
  const origin = (centered ? room : edge * quarter) / 2
  const latest: number[] = []
  const targets: number[] = []
  let right = room,
    beatLeft = room,
    offset = length
  for (let i = spaces.length - 1; i >= 0; i--) {
    const s = spaces[i]
    offset -= s.length
    latest[i] = right - s.right * scale
    right = latest[i] - s.left * scale
    // Prefer moving an offbeat earlier to displacing the following beat.
    // The bar edge is a hard limit, the next beat is a soft one.
    const ideal = origin + offset * quarter
    if (beatUnit && Math.abs(offset / beatUnit - Math.round(offset / beatUnit)) < 1e-6) {
      targets[i] = ideal
      beatLeft = Math.min(ideal, latest[i]) - s.left * scale
    } else {
      targets[i] = Math.min(ideal, beatLeft - s.right * scale)
      beatLeft -= (s.left + s.right) * scale
    }
  }
  let left = 0
  const centers = spaces.map((s, i) => {
    const x = Math.min(latest[i], Math.max(left + s.left * scale, targets[i]))
    left = x + s.right * scale
    return x
  })
  return spaces.map(({ extra }, i) => {
    const x = centers[i]
    const end = spaces[i + 1] ? centers[i + 1] - spaces[i + 1].left * scale : room
    const stride = extra ? Math.max(14, Math.min(quarter, (end - x - 8) / extra)) : undefined
    return { x, stride }
  })
}

// At most eight pixels of a 48px key label slot are discretionary padding.
const paddingLimit = 48 / 40

type Measure = { start: number; first: number; following: number; body: number; full: boolean }

// A key signature and clef add width at the start of a system. Keep both
// widths so we can move a complete measure across a break without remeasuring.
function measures(steps: readonly Step[], available: number, lines: readonly boolean[]) {
  const bars: Measure[] = []
  function add(start: number, end: number, notes: number, split = false) {
    const first = steps[start]
    const last = steps[end - 1]
    bars.push({
      start,
      body: notes,
      full:
        !split &&
        first.offset === 0 &&
        Math.abs(last.offset + last.length - (first.beats ?? 4) * first.unit) < 1e-6,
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
      add(first, end, notes)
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
          add(start, i, part, true)
          start = i
          part = 0
        }
        part += block
        i += triple ? 3 : 1
      }
      add(start, end, part, true)
    }
    first = end
  }
  return bars
}

export function paperRows(steps: readonly Step[], width: number, lines: readonly boolean[]): Row[] {
  const available = Math.max(1, width - 6)
  const bars = measures(steps, available, lines)
  // Prefer four complete measures at ordinary reading widths. Leave room
  // for the signature and a regular beat grid even on a page of long holds.
  const nominalWidth = lines[2] ? 186 : 150
  const capacity = Math.max(
    2,
    Math.min(6, Math.floor((available - (lines[0] ? 56 : 0)) / nominalWidth)),
  )
  // The fifth slot can absorb a final orphan without turning all four-bar
  // phrases into five-bar lines. Wide screens can show two six-bar lines.
  const plan: { count: number; cost: number; next: number }[] = []
  plan[bars.length] = { count: 0, cost: 0, next: bars.length }
  for (let i = bars.length - 1; i >= 0; i--) {
    const first = steps[bars[i].start]
    const limit = capacity === 5 && bars.length - i > 5 ? 4 : capacity
    let used = 0,
      headers = 0,
      widest = 0
    let regular = true
    for (let j = i; j < Math.min(i + limit, bars.length); j++) {
      const bar = bars[j]
      const s = steps[bar.start]
      used += j === i ? bar.first : bar.following
      if (j > i && used > available) break
      headers += lead(s, j === i ? undefined : steps[bar.start - 1], lines)
      regular &&= bar.full && first.beats === s.beats && first.unit === s.unit
      widest = Math.max(widest, bar.body)
      const n = j - i + 1
      // Wrap a dense phrase before it can take a disproportionate share
      // of the row. Pickups and meter changes keep their own durations.
      if (regular && n > 1 && widest * n > (available - headers) * paddingLimit) break
      const next = j + 1
      const count = 1 + plan[next].count
      const cost = plan[next].cost + (n - 4) ** 2 + ((available - used) / available) ** 2 * 0.01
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
