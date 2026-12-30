// Metrics only. Inputs share an origin, with seconds and absolute (possibly fractional) MIDI.
const epsilon = 1e-9
const onset = 0.05 + epsilon
const semitone = 0.5 + epsilon
const ratio = (n, d) => (d ? n / d : 0)

function sortedNotes(notes) {
  for (const { start, end, midi } of notes) {
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start ||
      !Number.isFinite(midi) ||
      midi < 0 ||
      midi > 127
    ) {
      throw RangeError('Expected voiced notes with valid start, end and MIDI')
    }
  }
  return notes.toSorted((a, b) => a.start - b.start || a.end - b.end || a.midi - b.midi)
}

// Maximum-cardinality bipartite matching. Find an augmenting path when a
// nearby onset already owns a candidate. Repeat independently for offsets.
function matches(ref, pred, withOffset) {
  const first = new Int32Array(ref.length)
  let lo = 0
  for (const [i, note] of ref.entries()) {
    while (lo < pred.length && pred[lo].start < note.start - onset) lo++
    first[i] = lo
  }
  const partner = new Int32Array(ref.length).fill(-1)
  const owner = new Int32Array(pred.length).fill(-1)
  const previous = new Int32Array(pred.length)
  const seen = new Int32Array(pred.length)
  let hits = 0
  for (let root = 0; root < ref.length; root++) {
    const queue = [root]
    search: for (const i of queue) {
      const a = ref[i]
      const limit = Math.max(0.05, (a.end - a.start) * 0.2) + epsilon
      for (let j = first[i]; j < pred.length && pred[j].start <= a.start + onset; j++) {
        const b = pred[j]
        if (
          seen[j] === root + 1 ||
          Math.abs(a.midi - b.midi) > semitone ||
          (withOffset && Math.abs(a.end - b.end) > limit)
        )
          continue
        seen[j] = root + 1
        previous[j] = i
        if (owner[j] !== -1) {
          queue.push(owner[j])
          continue
        }
        for (let k = j; k !== -1;) {
          const left = previous[k]
          const old = partner[left]
          owner[k] = left
          partner[left] = k
          k = old
        }
        hits++
        break search
      }
    }
  }
  return hits
}

// Sample the centre of every 10 ms frame. Only note boundaries can change
// the state, so long rests and sustains need no per-frame allocations.
const frameIndex = (t) => Math.ceil(t * 100 - 0.5 - epsilon)
function pitchAt(notes) {
  let next = 0
  const active = []
  return (frame) => {
    while (next < notes.length && frameIndex(notes[next].start) <= frame) active.push(notes[next++])
    while (active.length && frameIndex(active.at(-1).end) <= frame) active.pop()
    // A monophonic label may overlap its neighbour. Use the latest active onset.
    return active.at(-1)?.midi
  }
}
function frames(ref, pred) {
  const boundaries = [
    ...new Set([...ref, ...pred].flatMap((n) => [frameIndex(n.start), frameIndex(n.end)])),
  ].sort((a, b) => a - b)
  const truth = pitchAt(ref),
    guess = pitchAt(pred)
  let refFrames = 0,
    predFrames = 0,
    voicedFrames = 0,
    pitchFrames = 0,
    octaveFrames = 0
  for (let j = 1; j < boundaries.length; j++) {
    const i = boundaries[j - 1],
      count = boundaries[j] - i
    const a = truth(i),
      b = guess(i)
    if (a !== undefined) refFrames += count
    if (b !== undefined) predFrames += count
    if (a === undefined || b === undefined) continue
    voicedFrames += count
    const delta = Math.abs(a - b)
    if (delta <= semitone) pitchFrames += count
    else if (Math.abs(delta - 12 * Math.round(delta / 12)) <= semitone) octaveFrames += count
  }
  return {
    refFrames,
    predFrames,
    voicedFrames,
    pitchFrames,
    octaveFrames,
    framePitch: ratio(pitchFrames, refFrames),
    frameRecall: ratio(voicedFrames, refFrames),
    framePrecision: ratio(voicedFrames, predFrames),
    octaveRate: ratio(octaveFrames, refFrames),
  }
}

// Empty denominators yield zero. Counts make it possible to aggregate over
// several songs without weighting each song or segment equally.
export function noteMetrics(reference, estimate) {
  const ref = sortedNotes(reference),
    pred = sortedNotes(estimate)
  const tp = matches(ref, pred, false),
    tpOffset = matches(ref, pred, true)
  return {
    ref: ref.length,
    pred: pred.length,
    tp,
    tpOffset,
    precision: ratio(tp, pred.length),
    recall: ratio(tp, ref.length),
    f1: ratio(2 * tp, ref.length + pred.length),
    f1Offset: ratio(2 * tpOffset, ref.length + pred.length),
    ...frames(ref, pred),
  }
}

function melody(notes) {
  const sorted = sortedNotes(notes)
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i - 1].end > sorted[i].start + epsilon) throw RangeError('Overlapping melody notes')
  return sorted
}

// Timing only. With a fixed onset tolerance the earliest available match
// maximizes the count. Check the release of that same note independently of pitch.
function timing(source, estimate) {
  let next = 0,
    active = 0,
    matchedOnsets = 0,
    matchedOffsets = 0,
    uncoveredNotes = 0
  for (const a of source) {
    while (active < estimate.length && estimate[active].end <= a.start + epsilon) active++
    if (active === estimate.length || estimate[active].start >= a.end - epsilon) uncoveredNotes++
    while (next < estimate.length && estimate[next].start < a.start - onset) next++
    const b = estimate[next]
    if (!b || b.start > a.start + onset) continue
    next++
    matchedOnsets++
    if (Math.abs(a.end - b.end) <= Math.max(0.05, (a.end - a.start) * 0.2) + epsilon) matchedOffsets++
  }
  return { matchedOnsets, matchedOffsets, uncoveredNotes }
}

// Among maximum one-to-one matches prefer the least total displacement.
// Otherwise a removed short note can steal its neighbour's unchanged onset.
// Each row only visits candidates within 50 ms and extends earlier rows.
function onsetShifts(source, estimate) {
  const best = (a, b) => (!b || a.count > b.count || (a.count === b.count && a.cost <= b.cost) ? a : b)
  const ending = []
  let first = 0,
    prefix = { count: 0, cost: 0 }
  for (const [i, note] of source.entries()) {
    while (first < estimate.length && estimate[first].start < note.start - onset)
      prefix = best(prefix, ending[first++])
    let prev = prefix
    for (let j = first; j < estimate.length && estimate[j].start <= note.start + onset; j++) {
      const old = ending[j]
      const shift = Math.abs(estimate[j].start - note.start)
      ending[j] = best({ count: prev.count + 1, cost: prev.cost + shift, i, shift, prev }, old)
      prev = best(prev, old)
    }
  }
  const shifts = Array(source.length)
  for (let j = first; j < ending.length; j++) prefix = best(prefix, ending[j])
  for (let p = prefix; p.count; p = p.prev) shifts[p.i] = p.shift
  return shifts
}

// At 16 kHz compare adjacent 30 ms windows around the cut (±30 ms).
// Both RMS and first-difference RMS must rise. Skip incomplete windows.
function reattack(lead, start) {
  const at = Math.round(start * 100)
  const rms = [],
    high = []
  const end = Math.min(at + 6, Math.floor(lead.length / 160))
  for (let j = Math.max(0, at - 6); j < end; j++) {
    let energy = 0,
      change = 0
    for (let i = j * 160; i < (j + 1) * 160; i++) {
      energy += lead[i] ** 2
      change += (lead[i] - (lead[i - 1] ?? lead[i])) ** 2
    }
    rms.push(Math.sqrt(energy / 160))
    high.push(Math.sqrt(change / 160))
  }
  const sum = (x, j) => x[j] + x[j + 1] + x[j + 2]
  for (let j = 3; j + 3 <= rms.length; j++) {
    const level = sum(rms, j)
    if (level > 3 * 0.004 && level > 2.4 * sum(rms, j - 3) && sum(high, j) > 2 * sum(high, j - 3))
      return true
  }
  return false
}

// Categories can overlap, but all share a single assignment of onsets.
// BPM counts quarter notes. Strong pulses in 6/8 are dotted quarters.
export function protectedOnsets(before, after, lead, { bpm, meter, downbeat }) {
  if (!(lead instanceof Float32Array)) throw TypeError('Expected 16 kHz mono Float32Array')
  if (
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    !Number.isFinite(downbeat) ||
    downbeat < 0 ||
    !['2/4', '3/4', '4/4', '6/8'].includes(meter)
  )
    throw RangeError('Invalid beat grid')
  const period = (60 / bpm) * (meter === '6/8' ? 1.5 : meter === '3/4' ? 3 : 2)
  const old = melody(before),
    shifts = onsetShifts(old, melody(after))
  const group = () => ({ before: 0, kept: 0, exact: 0, lost: 0, maxShiftMs: 0 })
  const all = group(),
    same = group(),
    attack = group(),
    strong = group(),
    pause = group()
  function record(stats, shift) {
    stats.before++
    if (shift === undefined) {
      stats.lost++
      return
    }
    stats.kept++
    if (shift < 0.0001) stats.exact++
    stats.maxShiftMs = Math.max(stats.maxShiftMs, Math.round(shift * 1e9) / 1e6)
  }
  for (const [i, note] of old.entries()) {
    const shift = shifts[i],
      t = note.start - downbeat
    record(all, shift)
    if (i && old[i - 1].midi === note.midi) record(same, shift)
    if (reattack(lead, note.start)) record(attack, shift)
    if (Math.abs(t - Math.round(t / period) * period) <= 0.06 + epsilon) record(strong, shift)
    if (!i || note.start - old[i - 1].end > 0.0001) record(pause, shift)
  }
  return { all, same, attack, strong, pause }
}

// Compare changes, never treating the earlier rendition as ground truth.
// Count any auto-passed overlap once per old segment so a merge cannot hide
// a short pitch change. Use the same risk classification as the review UI.
export function melodyIntegrity(before, after, reference = []) {
  const old = melody(before),
    current = melody(after)
  const duration = (notes) => notes.reduce((sum, n) => sum + (n.end - n.start), 0)
  const beforeSeconds = duration(old),
    afterSeconds = duration(current)
  let first = 0,
    shared = 0,
    passSegments = 0,
    promotedSegments = 0,
    changedPassSegments = 0,
    passSeconds = 0,
    changedPassSeconds = 0
  for (const a of old) {
    while (first < current.length && current[first].end <= a.start) first++
    let passed = false,
      changed = false
    for (let i = first; i < current.length && current[i].start < a.end; i++) {
      const b = current[i]
      const seconds = Math.min(a.end, b.end) - Math.max(a.start, b.start)
      if (seconds <= epsilon) continue
      shared += seconds
      if (b.risk !== 'pass') continue
      passed = true
      passSeconds += seconds
      if (Math.abs(a.midi - b.midi) > semitone) {
        changed = true
        changedPassSeconds += seconds
      }
    }
    if (passed) passSegments++
    if (passed && (a.risk === 'check' || a.risk === 'high')) promotedSegments++
    if (changed) changedPassSegments++
  }
  const result = {
    beforeNotes: old.length,
    afterNotes: current.length,
    beforeSeconds,
    afterSeconds,
    lostSeconds: Math.max(0, beforeSeconds - shared),
    addedSeconds: Math.max(0, afterSeconds - shared),
    ...timing(old, current),
    passSegments,
    promotedSegments,
    changedPassSegments,
    passSeconds,
    changedPassSeconds,
  }
  if (reference?.length) {
    const ref = sortedNotes(reference)
    const compare = (notes) => {
      const rhythm = timing(ref, notes)
      return { ...rhythm, missedOnsets: ref.length - rhythm.matchedOnsets }
    }
    result.reference = { notes: ref.length, before: compare(old), after: compare(current) }
  }
  return result
}

function mean(samples) {
  let sum = 0
  for (const sample of samples) {
    if (!Number.isFinite(sample)) throw RangeError('Non-finite PCM sample')
    sum += sample
  }
  return sum / samples.length
}

// A frame contour is not a list of note attacks. Score the track and
// final editable notes independently, counting silence as missed pitch.
// MIR-1K's 40 ms windows start at zero, with 20 ms shifts.
export function contourMetrics(reference, notes, track) {
  const sorted = melody(notes)
  let last = -1
  for (const [time, pitch, confidence] of track ?? []) {
    if (
      !Number.isFinite(time) ||
      time < 0 ||
      time <= last ||
      !Number.isFinite(pitch) ||
      !Number.isFinite(confidence)
    )
      throw RangeError('Invalid pitch track')
    last = time
  }
  let j = 0,
    p = 0
  const count = () => ({ hits: 0, voiced: 0, falseVoiced: 0, octave: 0 })
  const note = count(),
    curve = count()
  let valid = 0
  function score(stats, truth, value) {
    if (value == null) return
    if (!truth) {
      stats.falseVoiced++
      return
    }
    stats.voiced++
    const delta = Math.abs(truth - value)
    if (delta <= semitone) stats.hits++
    else if (Math.abs(delta - 12) <= semitone) stats.octave++
  }
  for (const [i, truth] of reference.entries()) {
    if (!Number.isFinite(truth) || truth < 0 || truth > 127) throw RangeError('Invalid semitone label')
    if (truth) valid++
    const time = (i + 1) * 0.02
    while (j < sorted.length && sorted[j].end <= time + epsilon) j++
    const n = sorted[j]
    score(note, truth, n && n.start <= time + epsilon ? n.midi : null)
    if (track) {
      while (p < track.length && track[p][0] < time - epsilon) p++
      const frame = track[p]
      score(
        curve,
        truth,
        frame && Math.abs(frame[0] - time) < epsilon && frame[2] >= 0.45 ? frame[1] : null,
      )
    }
  }
  return { frames: reference.length, valid, note, curve: track ? curve : undefined }
}

// SI-SDR on sample-aligned, mono signals. Remove independent DC offsets.
// Null means that one side has no AC energy. Bound perfect projection or
// orthogonality at +/-120 dB so JSON can represent the result unambiguously.
export function separationMetrics(ref, est, mix, rate = 16000) {
  if (
    !Number.isSafeInteger(rate) ||
    rate <= 0 ||
    ref.length !== est.length ||
    ref.length !== mix.length
  ) {
    throw RangeError('Expected equal-length signals at the same positive sample rate')
  }
  const seconds = ref.length / rate
  if (!ref.length) return { seconds, siSdr: null, mixSiSdr: null, siSdri: null }
  const dc = mean(ref)
  let energy = 0
  for (const v of ref) energy += (v - dc) ** 2
  function score(samples) {
    const bias = mean(samples)
    if (!energy) return null
    let dot = 0
    for (let i = 0; i < ref.length; i++) dot += (samples[i] - bias) * (ref[i] - dc)
    const gain = dot / energy
    const target = energy * gain * gain
    let residual = 0
    for (let i = 0; i < ref.length; i++) residual += (samples[i] - bias - gain * (ref[i] - dc)) ** 2
    if (!target && !residual) return null
    return Math.min(120, Math.max(-120, 10 * Math.log10(target / residual)))
  }
  const siSdr = score(est),
    mixSiSdr = score(mix)
  const siSdri = siSdr === null || mixSiSdr === null ? null : siSdr - mixSiSdr
  return { seconds, siSdr, mixSiSdr, siSdri }
}
