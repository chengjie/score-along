import { tr } from '../i18n'
import type { Step } from './score'

export type Division = 1 | 2 | 3 | 4
export type MeterBeat = {
  beat: number
  beats: number
  unit: number
  accent: 'strong' | 'medium' | 'weak'
  bar: number
}
export type MeterTick = MeterBeat & { time: number; sub: number }
export type ScoreMeter = ReturnType<typeof scoreMeter>

// Positions are quarter notes relative to the selection. The first downbeat
// (origin) can precede its visible portion (from), e.g. for a pickup.
type Bar = { from: number; origin: number; beats: number; unit: number }
const common: Bar = { from: 0, origin: 0, beats: 4, unit: 1 }
const epsilon = 1e-9

function boundary(s: Step, prior: Step) {
  return (
    s.offset <= prior.offset || s.bar !== prior.bar || s.beats !== prior.beats || s.unit !== prior.unit
  )
}

function measures(steps: Step[], left: number, right: number, start: number) {
  const bars: Bar[] = []
  for (let i = left; i <= right; i++) {
    const s = steps[i]
    if (i > left && !boundary(s, steps[i - 1])) continue
    const from = s.start - start
    if (!Number.isFinite(from) || from < 0 || (i > left && from <= bars[bars.length - 1].from))
      return []
    const n = s.beats ?? 4
    const beats = Number.isInteger(n) && n >= 1 && n <= 64 ? n : 4
    const unit = s.unit >= 1 / 16 && s.unit <= 4 ? s.unit : 1
    const offset = Number.isFinite(s.offset) && s.offset >= 0 ? s.offset % (beats * unit) : 0
    bars.push({ from, origin: from - offset, beats, unit })
  }

  // MusicXML pickups also start with offset zero. Inspect the full first
  // measure, even when the selection starts or ends inside it. A short
  // exercise with no following bar is only a pickup if explicitly numbered 0.
  const first = bars[0]
  if (steps[0].offset === 0 && Math.abs(start + first.origin - steps[0].start) < epsilon) {
    let last = left
    while (last + 1 < steps.length && !boundary(steps[last + 1], steps[last])) last++
    const actual = steps[last].start + steps[last].length - steps[0].start
    const missing = first.beats * first.unit - actual
    if (actual > 0 && missing > epsilon && (last + 1 < steps.length || steps[0].bar === '0'))
      first.origin -= missing
  }
  return bars
}

function describe(m: Bar, index: number, bar: number, sub = 0): MeterBeat {
  const { beats, unit } = m
  const pulse = index % beats
  const secondary = beats >= 6 && beats % 3 === 0 ? pulse % 3 === 0 : beats >= 4 && pulse === beats / 2
  const accent = sub ? 'weak' : pulse === 0 ? 'strong' : secondary ? 'medium' : 'weak'
  return { beat: pulse + 1, beats, unit, accent, bar }
}

// Generate only the requested window. Integer indices on the original beat
// grid keep thirds aligned across arbitrarily sized scheduling windows.
function append(
  out: MeterTick[],
  m: Bar,
  bar: number,
  limit: number,
  begin: number,
  end: number,
  division: Division,
) {
  const d = division === 2 || division === 3 || division === 4 ? division : 1
  const first = Math.max(0, Math.ceil(((begin - m.origin - epsilon) * d) / m.unit))
  for (let i = first; ; i++) {
    const t = m.origin + (i * m.unit) / d
    const time = Math.abs(t - m.from) < epsilon ? m.from : t
    if (time >= end || time >= limit - epsilon) break
    if (time < begin) continue
    // Even the largest valid score should be scheduled in short windows.
    if (out.length >= 131072) throw RangeError(tr('scoreMeter.readTheBeatsInSections'))
    const sub = i % d
    out.push({ ...describe(m, Math.floor(i / d), bar, sub), time, sub })
  }
}

function clamp(value: number, length: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(value, length)) : 0
}

// Count the clicks, including a final partial beat before an offbeat entrance.
export function countInBeats(length: number, unit: number) {
  return Math.ceil((length - epsilon) / unit)
}

export function scoreMeter(steps: Step[], left: number, right: number) {
  const start = steps[left]?.start ?? 0
  const last = steps[right]
  const duration = last ? last.start + last.length - start : 0
  const valid = steps[left] && right >= left && start >= 0 && duration > 0 && duration <= 5000 * 256
  const grid = valid ? measures(steps, left, right, start) : []
  const bars = grid.length
  const length = bars ? duration : 0

  // The playhead and the short look-ahead queue usually query the same bar.
  // Keep the binary search for jumps, pickups, and changes of measure.
  let recent = 0
  function locate(position: number) {
    if (
      bars &&
      grid[recent].from <= position &&
      (recent + 1 === bars || grid[recent + 1].from > position)
    )
      return recent
    let lo = 0,
      hi = bars
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1
      if (grid[mid].from <= position) lo = mid
      else hi = mid
    }
    recent = lo
    return lo
  }

  function at(position: number, lap = 0) {
    const time = clamp(position, length)
    const i = locate(time + epsilon)
    const m = grid[i] ?? common
    // The right edge is exclusive. Stopping never creates an extra beat.
    const index = Math.max(
      0,
      Math.floor((time - m.origin + (time === length ? -epsilon : epsilon)) / m.unit),
    )
    return describe(m, index, i + (Number.isSafeInteger(lap) && lap > 0 ? lap * bars : 0))
  }

  function ticks(begin: number, end: number, division: Division) {
    const out: MeterTick[] = []
    if (!Number.isFinite(begin) || !Number.isFinite(end)) return out
    const low = Math.max(0, begin),
      high = Math.min(length, end)
    if (high <= low) return out
    for (let i = locate(low); i < bars && grid[i].from < high; i++) {
      const m = grid[i]
      append(out, m, i, grid[i + 1]?.from ?? length, Math.max(low, m.from), high, division)
    }
    return out
  }

  function countBar(position: number) {
    const source = grid[locate(clamp(position, length) + epsilon)] ?? common
    return { ...source, from: 0, origin: 0 }
  }
  function countLength(position: number, maxBeats = Infinity) {
    if (!bars) return 0
    const time = clamp(position, length)
    const m = grid[locate(time + epsilon)]
    const full = Math.min(m.beats, maxBeats) * m.unit
    // For an offbeat entrance the first note occupies the end of the final
    // count-in beat. The next pulse stays on the same grid as the count-in.
    const phase = (time - m.origin) % m.unit
    return phase < epsilon || m.unit - phase < epsilon ? full : full - m.unit + phase
  }
  function countAt(position: number, elapsed: number) {
    const m = countBar(position)
    const time = clamp(elapsed, m.beats * m.unit)
    return describe(m, Math.min(m.beats - 1, Math.floor((time + epsilon) / m.unit)), 0)
  }
  function countTicks(position: number, division: Division) {
    const out: MeterTick[] = []
    const limit = countLength(position)
    append(out, countBar(position), 0, limit, 0, limit, division)
    return out
  }
  return { start: bars ? start : 0, length, bars, at, ticks, countLength, countAt, countTicks }
}
