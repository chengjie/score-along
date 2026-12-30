import type { VocalNote } from './vocalImport'

type Window = {
  center: VocalNote
  before: VocalNote[]
  after: VocalNote[]
}

const maxCandidates = 32
const duration = (n: VocalNote) => n.end - n.start
const validPitch = (n: VocalNote) => Number.isInteger(n.midi) && n.midi >= 0 && n.midi <= 127
const trusted = (n: VocalNote) => n.risk === 'pass' && !n.review && !n.auto && validPitch(n)

function windowAt(notes: readonly VocalNote[], i: number): Window | undefined {
  const center = notes[i]
  if (!(center.start >= 0 && center.end > center.start && Number.isFinite(center.end))) return
  function flank(step: number) {
    const side: VocalNote[] = []
    for (let k = i + step; side.length < 5 && notes[k]; k += step) {
      const n = notes[k]
      const prev = notes[k - step]
      const gap = step > 0 ? n.start - prev.end : prev.start - n.end
      if (!(gap >= -1e-6 && gap <= 1 && n.start >= 0 && n.end > n.start && Number.isFinite(n.end)))
        break
      if (!validPitch(n)) break
      side.push(n)
    }
    return side
  }
  const before = flank(-1)
  const after = flank(1)
  if (before.length >= 2 && after.length >= 2) return { center, before, after }
}

// Two of the nearest three pitches on either side must survive one missing
// attack or ornament. The query pitch is absent from both the index and DTW.
function seeds({ before, after }: Window) {
  const keys = new Set<number>()
  const pairs = (side: VocalNote[]) => {
    const [x, y, z] = side.map((n) => n.midi)
    if (side.length === 2) return [128 * x + y]
    return [128 * x + y, 128 * x + z, 128 * y + z]
  }
  const right = pairs(after)
  for (const a of pairs(before)) {
    for (const b of right) {
      if (new Set([a >> 7, a & 127, b >> 7, b & 127]).size >= 3) keys.add(a * 16384 + b)
    }
  }
  return keys
}

// Centre-anchored DTW. Track the diagonal and each of its two neighbours.
// Permit one skip per flank, never stretch a note over successive attacks.
// Offsets always refer to real time, so a skipped attack leaves its gap.
function flankCost(a: VocalNote[], b: VocalNote[], count: number, t: number, u: number, scale: number) {
  function distance(x: VocalNote | undefined, y: VocalNote | undefined) {
    if (!x || !y || x.midi !== y.midi || x.review === 'backing' || y.review === 'backing')
      return Infinity
    const dt = x.start - t
    const du = (y.start - u) * scale
    const drift = Math.abs(dt - du) / Math.min(0.22, 0.1 + 0.08 * Math.abs(dt))
    const length = duration(x)
    const other = duration(y) * scale
    const stretch = Math.abs(length - other) / (0.12 + 0.35 * Math.min(length, other))
    if (drift > 1 || stretch > 1) return Infinity
    return 0.6 * drift ** 2 + 0.4 * stretch ** 2
  }
  const skip = (n: VocalNote) => (duration(n) <= 0.18 ? 0.42 : duration(n) <= 0.55 ? 1 : Infinity)
  let diagonal = 0
  let left = Infinity
  let right = Infinity
  for (let i = 0; i < count; i++) {
    left = Math.min(left, diagonal + skip(a[i])) + distance(a[i + 1], b[i])
    right = Math.min(right, diagonal + skip(b[i])) + distance(a[i], b[i + 1])
    diagonal += distance(a[i], b[i])
  }
  return Math.min(diagonal, left, right) / count
}

function aligned(a: Window, b: Window) {
  const [early, late] = a.center.start < b.center.start ? [a, b] : [b, a]
  if (
    late.center.start - early.center.start < 6 ||
    late.before.at(-1)!.start - early.after.at(-1)!.end < 1
  )
    return false
  // Near a phrase boundary, two anchors suffice on the short side only
  // when four independent attacks match on the other side.
  const before = Math.min(4, a.before.length, b.before.length)
  const after = Math.min(4, a.after.length, b.after.length)
  if (before + after < 6) return false
  for (const scale of [1, 0.91, 1.1, 0.82, 1.22]) {
    const len = duration(a.center)
    const other = duration(b.center) * scale
    if (Math.abs(len - other) > 0.085 + 0.32 * Math.min(len, other)) continue
    const start = flankCost(a.before, b.before, before, a.center.start, b.center.start, scale)
    if (start > 0.48) continue
    const end = flankCost(a.after, b.after, after, a.center.end, b.center.end, scale)
    if (end <= 0.48 && start + end <= 0.68) return true
  }
  return false
}

// Evidence only. Never apply a vote here or let a new vote bootstrap another.
export function warpedPhraseSupport(notes: readonly VocalNote[]): Map<number, number> {
  const windows = notes.map((_, i) => windowAt(notes, i))
  const index = new Map<number, Window[]>()
  for (const source of windows) {
    if (!source || !trusted(source.center)) continue
    for (const key of seeds(source)) {
      const bucket = index.get(key) ?? []
      if (bucket.length <= maxCandidates) bucket.push(source)
      index.set(key, bucket)
    }
  }
  const result = new Map<number, number>()
  windows.forEach((target, i) => {
    if (!target) return
    const candidates = new Set<Window>()
    for (const key of seeds(target)) {
      for (const source of index.get(key) ?? []) candidates.add(source)
      if (candidates.size > maxCandidates) return
    }
    let vote: number | undefined
    for (const source of candidates) {
      if (!aligned(target, source)) continue
      if (vote !== undefined && vote !== source.center.midi) return
      vote = source.center.midi
    }
    if (vote !== undefined) result.set(i, vote)
  })
  return result
}
