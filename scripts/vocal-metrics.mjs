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
  const sorted = sortedNotes(notes)
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i - 1].end > sorted[i].start + epsilon) throw RangeError('Overlapping melody notes')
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
