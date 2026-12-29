import { tr } from '../i18n'
import { segmentPitches, vocalSeconds, type VocalNote } from './vocalImport'

type Point = [number, number, number]
const unit = (x: number) => Math.min(1, Math.max(0, x))

// Native frames are normally 10 ms apart. A gap left by a skipped chunk must
// never inflate the amount of evidence provided by either neighbouring frame.
function frameRate(track: Point[]) {
  const hops: number[] = []
  for (let i = 1; i < track.length; i++) {
    const dt = track[i][0] - track[i - 1][0]
    if (dt >= 0.009 && dt <= 0.041) hops.push(dt)
  }
  hops.sort((a, b) => a - b)
  return hops.length ? Math.round(1 / hops[hops.length >> 1]) : 100
}

function fromTrack(track: Point[], fps: number, duration: number): VocalNote[] {
  if (!track.length) return []
  const origin = track[0][0]
  const grid = new Float32Array(Math.ceil((duration - origin) * fps)).fill(NaN)
  for (const [time, midi, confidence] of track) {
    if (confidence >= 0.45) grid[Math.round((time - origin) * fps)] = midi
  }
  return segmentPitches(grid, duration - origin, { fps }).map((n) => ({
    start: n.start + origin,
    end: Math.min(duration, n.end + origin),
    midi: n.midi,
  }))
}

// Only move an existing join when multiple consecutive CREPE frames
// favour the other note. Search at most 60 ms, stop at gaps or consonants,
// and leave repeated attacks, explicit rests and octave jumps untouched.
// "notes" contains private copies of the sorted, calibrated GAME events.
function alignTransitions(notes: VocalNote[], points: Point[], fps: number) {
  let at = 0
  for (let i = 1; i < notes.length; i++) {
    const left = notes[i - 1],
      right = notes[i]
    const a = Math.round(left.midi),
      b = Math.round(right.midi)
    if (a === b || Math.abs(a - b) >= 12 || Math.abs(right.start - left.end) > 1e-5) continue
    const join = right.start
    const span = Math.min(0.06, (join - left.start) * 0.35, (right.end - join) * 0.35)
    if (span < 1.5 / fps) continue
    while (at < points.length && points[at][0] < join - 1e-6) at++
    let best = join,
      strength = 1
    for (const dir of [-1, 1]) {
      let gain = 0,
        previous = join,
        count = 0
      for (let j = dir === 1 ? at : at - 1; j >= 0 && j < points.length; j += dir) {
        const [time, midi, confidence] = points[j]
        const boundary = time + (dir * 0.5) / fps
        if (
          Math.abs(join - boundary) > span ||
          Math.abs(time - previous) > 1.5 / fps ||
          confidence < 0.45
        )
          break
        const match = unit(1.1 - Math.abs(midi - a)) - unit(1.1 - Math.abs(midi - b))
        gain += dir * confidence * match
        previous = time
        count++
        if (count >= 2 && gain > strength) {
          best = boundary
          strength = gain
        }
      }
    }
    if (best !== join) left.end = right.start = best
  }
}

// A mixed track can leave a long unvoiced tail inside a GAME event.
// Keep room for consonants and never trim if the model skipped frames.
function trimUnvoiced(note: VocalNote, points: Point[], first: number, end: number, fps: number) {
  if (end - first < Math.ceil(0.13 * fps)) return
  const hop = 1 / fps
  if (points[first][0] - note.start > 1.5 * hop || note.end - points[end - 1][0] > 1.5 * hop) return
  let lo = end,
    hi = first - 1
  for (let i = first; i < end; i++) {
    if (i > first && points[i][0] - points[i - 1][0] > 1.5 * hop) return
    if (points[i][2] >= 0.33) {
      lo = Math.min(lo, i)
      hi = i
    }
  }
  if (lo > hi || points[hi][0] - points[lo][0] < 0.06 - 1e-8) return
  if ((lo - first) * hop >= 0.07) note.start = Math.max(note.start, points[lo][0] - 0.02)
  if ((end - 1 - hi) * hop >= 0.07) note.end = Math.min(note.end, points[hi][0] + hop + 0.02)
}

// The two estimates use MIDI with A4 = 440 Hz. Move both to the user's
// reference before rounding. Preserve explicit attacks, including two
// consecutive events of equal pitch. No audio or scoring data is changed.
export function refineNotes(
  notes: VocalNote[],
  track: Point[],
  duration: number,
  a4: number,
  mode: 'dry' | 'mix' = 'dry',
): VocalNote[] {
  if (!Number.isFinite(duration) || duration <= 0 || duration > vocalSeconds)
    throw Error(tr('vocalImport.chooseANonemptyAudioFileUp'))
  if (!Number.isFinite(a4) || a4 <= 0) throw Error(tr('vocalImport.invalidReferencePitch'))
  const shift = 12 * Math.log2(440 / a4)
  const points: Point[] = []
  for (const [time, midi, confidence] of track) {
    if (!(time >= 0 && time < duration) || !Number.isFinite(midi) || !Number.isFinite(confidence))
      continue
    const value = midi + shift
    points.push([time, value, value >= 0 && value <= 127 ? unit(confidence) : 0])
  }
  points.sort((a, b) => a[0] - b[0] || b[2] - a[2])
  const unique = points.filter((p, i) => !i || p[0] !== points[i - 1][0])
  const fps = frameRate(unique)
  const result: VocalNote[] = []
  const unsupported = new Set<VocalNote>()
  const ordered = notes
    .filter((n) => Number.isFinite(n.start) && Number.isFinite(n.end) && Number.isFinite(n.midi))
    .map((n) => ({ ...n, midi: n.midi + shift }))
    .sort((a, b) => a.start - b.start || b.end - a.end)
  if (mode === 'mix' && unique.length) alignTransitions(ordered, unique, fps)
  let frame = 0
  let previousEnd = 0
  for (const n of ordered.length ? ordered : fromTrack(unique, fps, duration)) {
    const start = Math.max(previousEnd, n.start)
    const end = Math.min(duration, n.end)
    const midi = Math.round(n.midi)
    if (midi < 0 || midi > 127 || end - start < 0.02 - 1e-8) continue
    previousEnd = end
    const note: VocalNote = { start, end, midi }
    if (n.confidence !== undefined && Number.isFinite(n.confidence))
      note.confidence = unit(n.confidence)
    if (unique.length) {
      // Agreement is an aid to manual review. Unvoiced and absent frames
      // contribute no evidence. An octave disagreement deserves a flag, not
      // an automatic register change that could erase a real leap.
      while (frame < unique.length && unique[frame][0] < start) frame++
      const first = frame
      const neighbour = midi + Math.sign(n.midi - midi)
      let support = 0,
        alternative = 0,
        voiced = 0
      const middle: number[] = []
      const edge = 0.15 * (end - start)
      while (frame < unique.length && unique[frame][0] < end) {
        const [time, pitch, weight] = unique[frame++]
        voiced += weight
        if (weight >= 0.65 && time >= start + edge && time < end - edge) middle.push(pitch)
        support += weight * unit((0.9 - Math.abs(pitch - midi)) / 0.6)
        alternative += weight * unit((0.9 - Math.abs(pitch - neighbour)) / 0.6)
      }
      const expected = Math.max(frame - first, (end - start) * fps)
      // A slide into or out of a note can bias a whole-note vote. Let the
      // voiced centre break a near tie, moving the decision boundary by
      // only a few cents. Never promote a sparse or distant pitch estimate.
      let tieBreak = false
      if (
        mode === 'mix' &&
        ordered.length &&
        middle.length >= Math.max(4, expected * 0.4) &&
        Math.abs(n.midi - midi) >= 0.4
      ) {
        middle.sort((a, b) => a - b)
        const center = middle[middle.length >> 1]
        tieBreak =
          Math.abs(center - midi) < 1.3 && Math.round(0.7 * n.midi + 0.3 * center) === neighbour
      }
      // A fully observed interval with almost no voicing after separation
      // can be backing leakage. Missing frames or octave conflicts alone
      // do not justify discarding a note. Keep the dry and fallback paths.
      if (
        mode === 'mix' &&
        ordered.length &&
        frame - first >= Math.max(5, 0.9 * expected) &&
        voiced / (frame - first) < 0.2
      )
        unsupported.add(note)
      if (
        Math.abs(n.midi - neighbour) <= 0.65 &&
        neighbour >= 0 &&
        neighbour <= 127 &&
        alternative > support &&
        (alternative / expected >= 0.65 || tieBreak)
      ) {
        note.midi = neighbour
        support = alternative
      }
      if (mode === 'mix' && ordered.length && support >= 0.04 * fps)
        trimUnvoiced(note, unique, first, frame, fps)
      // Stabilise the display threshold for nominal values such as 0.65.
      note.confidence = Math.min(note.confidence ?? 1, Math.round((1e6 * support) / expected) / 1e6)
    }
    result.push(note)
  }
  // If the track failed throughout, keep GAME's output for manual review.
  return unsupported.size && unsupported.size < result.length
    ? result.filter((note) => !unsupported.has(note))
    : result
}
