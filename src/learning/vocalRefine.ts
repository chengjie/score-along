import { tr } from '../i18n'
import { segmentPitches, vocalSeconds, type VocalNote } from './vocalImport'
import { articulate, backingFrames, levels, type Mix } from './vocalDynamics'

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

function fromTrack(track: Point[], fps: number, duration: number, mixed: boolean): VocalNote[] {
  if (!track.length) return []
  const origin = track[0][0]
  const grid = new Float32Array(Math.ceil((duration - origin) * fps)).fill(NaN)
  const weights = new Float32Array(grid.length)
  for (const [time, midi, confidence] of track) {
    if (confidence < 0.45) continue
    const i = Math.round((time - origin) * fps)
    grid[i] = midi
    weights[i] = confidence
  }
  return segmentPitches(grid, duration - origin, {
    fps,
    mixed,
    confidence: weights,
    silent: (i) => !weights[i],
  }).map((n) => ({
    start: n.start + origin,
    end: Math.min(duration, n.end + origin),
    midi: n.midi,
  }))
}

// A short octave detour in GAME may be the second harmonic. Only change
// register between two trusted neighbours if the independent track strongly
// supports the folded pitch. Preserve each attack and flag it for review.
function resolveOctaves(notes: VocalNote[], candidates: Map<VocalNote, number>) {
  for (let i = 1; i + 1 < notes.length; i++) {
    const note = notes[i]
    const pitch = candidates.get(note)
    if (pitch === undefined || pitch < 0 || pitch > 127) continue
    const a = notes[i - 1],
      b = notes[i + 1]
    if (note.start - a.end > 0.04 || b.start - note.end > 0.04) continue
    if ([a, b].every((n) => (n.confidence ?? 0) >= 0.65 && Math.abs(n.midi - pitch) <= 3)) {
      note.midi = pitch
      note.confidence = 0.6
    }
  }
}

// Move only contiguous transitions. Limit the cost of a distant pitch so
// isolated harmonics cannot drag a boundary across a consonant or rest.
// "notes" contains private copies of the sorted, calibrated GAME events.
function alignTransitions(notes: VocalNote[], points: Point[], fps: number) {
  let at = 0
  for (let i = 1; i < notes.length; i++) {
    const left = notes[i - 1],
      right = notes[i]
    const a = Math.round(left.midi),
      b = Math.round(right.midi)
    if (a === b || Math.abs(a - b) > 7 || Math.abs(right.start - left.end) > 1e-5) continue
    const join = right.start
    const span = Math.min(0.12, (join - left.start) / 3, (right.end - join) / 3)
    if (span < 2.5 / fps) continue
    while (at < points.length && points[at][0] < join - 1e-6) at++
    let best = join,
      strength = 1.5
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
          confidence < 0.3
        )
          break
        const benefit = dir * (Math.min(Math.abs(midi - b), 1.6) - Math.min(Math.abs(midi - a), 1.6))
        // A small penalty per moved frame prefers the shorter move on slides.
        gain += confidence * benefit - 0.12
        previous = time
        count = benefit > 0.2 ? count + 1 : 0
        if (count >= 3 && gain > strength) {
          best = boundary
          strength = gain
        }
      }
    }
    if (best === join) continue
    // A sustained single pitch over the entire adjacent event is a
    // disagreement about the note itself, not evidence for a later onset.
    const later = best > join
    const other = later ? right : left
    let held = 0
    for (let j = later ? at : at - 1; j >= 0 && j < points.length; j += later ? 1 : -1) {
      const [time, midi, confidence] = points[j]
      if (time < other.start || time >= other.end) break
      if (confidence >= 0.65 && Math.abs(midi - (later ? a : b)) < 0.45) held++
    }
    if (held < 0.9 * (other.end - other.start) * fps) left.end = right.start = best
  }
}

// The middle of a sustained vowel is more informative than its attack
// and release. Only discount observed edges. Gaps never count as evidence.
function reviewMixedNote(note: VocalNote, points: Point[], first: number, end: number, fps: number) {
  const length = note.end - note.start
  const edge = Math.min(0.08, length * 0.2)
  let observed = 0,
    edges = 0,
    centerSupport = 0,
    edgeSupport = 0,
    conflict = 0,
    longest = 0
  for (let j = first; j < end; j++) {
    const [t, pitch, weight] = points[j]
    if (t < note.start || t >= note.end) continue
    const distance = Math.abs(pitch - note.midi)
    const support = weight * unit((0.9 - distance) / 0.6)
    observed++
    if (t < note.start + edge || t >= note.end - edge) {
      edges++
      edgeSupport += support
    } else centerSupport += support
    if (j > first && t - points[j - 1][0] > 1.5 / fps) conflict = 0
    conflict = weight >= 0.55 && distance > 0.65 ? conflict + 1 : 0
    longest = Math.max(longest, conflict)
  }
  const expected = Math.max(observed, length * fps)
  const discount = length >= 0.16 && observed - edges >= 6 ? 0.7 : 0
  const score = (centerSupport + (1 - discount) * edgeSupport) / (expected - discount * edges)
  note.confidence = Math.min(note.confidence ?? 1, Math.round(1e6 * score) / 1e6)
  if (longest >= Math.max(4, 0.06 * fps, 0.2 * expected)) {
    note.review = 'pitch'
    note.confidence = Math.min(0.64, note.confidence)
  } else if (
    note.confidence < 0.65 &&
    edges &&
    centerSupport > 0.5 * (expected - edges) &&
    edgeSupport < 0.45 * edges
  )
    note.review = 'boundary'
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
  audio?: Mix & { lead?: Float32Array; deferOctaves?: boolean },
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
  const octaves = new Map<VocalNote, number>()
  const ordered = notes
    .filter((n) => Number.isFinite(n.start) && Number.isFinite(n.end) && Number.isFinite(n.midi))
    .map((n) => ({ ...n, midi: n.midi + shift }))
    .sort((a, b) => a.start - b.start || b.end - a.end)
  if (mode === 'mix' && unique.length) alignTransitions(ordered, unique, fps)
  let frame = 0
  let previousEnd = 0
  for (const n of ordered.length ? ordered : fromTrack(unique, fps, duration, mode === 'mix')) {
    const start = Math.max(previousEnd, n.start)
    const end = Math.min(duration, n.end)
    const midi = Math.round(n.midi)
    if (midi < 0 || midi > 127 || end - start < 0.02 - 1e-8) continue
    previousEnd = end
    const note: VocalNote = { start, end, midi }
    if (n.confidence !== undefined && Number.isFinite(n.confidence))
      note.confidence = unit(n.confidence)
    if (unique.length) {
      // Unvoiced and absent frames contribute no evidence. Octave decisions
      // wait until support for both neighbouring events is available.
      while (frame < unique.length && unique[frame][0] < start) frame++
      const first = frame
      const neighbour = midi + Math.sign(n.midi - midi)
      let support = 0,
        alternative = 0,
        octave = 0,
        voiced = 0
      const middle: number[] = []
      const edge = 0.15 * (end - start)
      while (frame < unique.length && unique[frame][0] < end) {
        const [time, pitch, weight] = unique[frame++]
        voiced += weight
        if (weight >= 0.65 && time >= start + edge && time < end - edge) middle.push(pitch)
        support += weight * unit((0.9 - Math.abs(pitch - midi)) / 0.6)
        alternative += weight * unit((0.9 - Math.abs(pitch - neighbour)) / 0.6)
        const distance = pitch - midi
        if (Math.abs(Math.abs(distance) - 12) < 0.45) octave += weight * Math.sign(distance)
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
      if (
        mode === 'mix' &&
        ordered.length &&
        end - start <= 0.32 &&
        expected >= 6 &&
        Math.abs(octave) >= 0.75 * expected &&
        support < 0.1 * expected
      )
        octaves.set(note, midi + Math.sign(octave) * 12)
      // Stabilise the display threshold for nominal values such as 0.65.
      if (mode === 'mix' && ordered.length) reviewMixedNote(note, unique, first, frame, fps)
      else
        note.confidence = Math.min(note.confidence ?? 1, Math.round((1e6 * support) / expected) / 1e6)
    }
    result.push(note)
  }
  // If the track failed throughout, keep GAME's output for manual review.
  const supported =
    unsupported.size && unsupported.size < result.length
      ? result.filter((note) => !unsupported.has(note))
      : result
  // A complete mixed run can verify octave candidates against the waveform
  // and retain the unmodified events for undo during the second pass.
  if (octaves.size && !audio?.deferOctaves) resolveOctaves(supported, octaves)
  if (!audio || (mode === 'mix' && !audio.lead)) return supported
  const original = levels(audio.left, 44100, audio.right)
  if (mode === 'dry' || !audio.lead) return articulate(supported, original)
  const separated = levels(audio.lead, 16000)
  return articulate(supported, separated, backingFrames(separated, original, true))
}
