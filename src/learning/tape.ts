import { tr } from '../i18n'
import type { Item } from './shelf'
import type { SongPlayback, SongRange } from './musicTypes'
import { PitchDetector } from 'pitchy'
import { clamp } from './studio'
import { scriptInputClock } from '../inputClock'
export const rate = 22050,
  limit = 600
export type Tape = Item & {
  kind: 'tape'
  title: string
  audio: string
  star: boolean
  expires: number
  note: string
  sheet?: string
  song?: { id: string } & SongRange & Partial<SongPlayback>
  reviewId?: string
  harmonicaShift?: number
  bpm: number
  start: number
}

// Changing the alignment or the audio invalidates its original scored window.
// Library notes, a new title and the favourite flag do not.
export function retainedReview(saved: Tape | undefined, draft: Tape) {
  if (
    saved?.reviewId &&
    saved.id === draft.id &&
    saved.sheet === draft.sheet &&
    (saved.harmonicaShift ?? 0) === (draft.harmonicaShift ?? 0) &&
    saved.start === draft.start &&
    saved.bpm === draft.bpm &&
    saved.audio === draft.audio
  )
    return saved.reviewId
}

export function makeTape(
  data: Int16Array,
  title: string,
  bpm: number,
  sheet?: string,
  note = '',
): Tape {
  return {
    kind: 'tape',
    id: crypto.randomUUID(),
    title,
    time: Date.now(),
    audio: encodeAudio(data),
    expires: 0,
    star: false,
    note,
    sheet,
    bpm,
    start: 0,
  }
}
export function tapeUrl(data: Int16Array) {
  return URL.createObjectURL(new Blob([wave(data)], { type: 'audio/wav' }))
}

// Worklet timestamps and scheduled playback share the same audio clock.
// Write directly to the selected interval. Keep holes silent rather than
// splicing audio from opposite sides of a gap together.
export function copyInput(
  out: Int16Array,
  x: Float32Array,
  sampleRate: number,
  time: number,
  firstSample = 0,
) {
  const lo = Math.max(firstSample, 0, Math.ceil(time * rate - 1e-7))
  const hi = Math.min(out.length, Math.ceil((time + x.length / sampleRate) * rate - 1e-7))
  for (let i = lo; i < hi; i++) {
    const j = Math.max(0, Math.min(x.length - 1, Math.floor((i / rate - time) * sampleRate + 1e-7)))
    const n = Math.min(x.length, j + Math.max(1, Math.floor(sampleRate / rate)))
    let v = 0
    for (let k = j; k < n; k++) v += x[k]
    out[i] = Math.round(Math.max(-1, Math.min(1, v / (n - j))) * 32767)
  }
  return Math.max(0, hi)
}

export function pcm(input: Float32Array, hz: number) {
  const ratio = hz / rate
  const out = new Int16Array(Math.min(rate * limit, Math.floor((input.length * rate) / hz)))
  for (let i = 0; i < out.length; i++) {
    let sum = 0,
      n = 0
    for (
      let j = Math.floor(i * ratio);
      j < Math.max(((i + 1) * ratio) | 0, Math.floor(i * ratio) + 1);
      j++
    ) {
      sum += input[j]
      n++
    }
    out[i] = Math.round(32767 * clamp(sum / n, -1, 1))
  }
  return out
}
export function encodeAudio(input: Int16Array) {
  const bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
export function samples(s: string) {
  return new Int16Array(Uint8Array.from(atob(s), (v) => v.charCodeAt(0)).buffer)
}
export function wave(p: Int16Array) {
  const a = new Uint8Array(44 + p.byteLength),
    d = new DataView(a.buffer)
  for (const [o, str] of [
    [0, 'RIFF'],
    [8, 'WAVEfmt '],
    [36, 'data'],
  ] as const)
    a.set(new TextEncoder().encode(str), o)
  for (const [o, n] of [
    [4, 36 + p.byteLength],
    [16, 16],
    [24, rate],
    [28, rate * 2],
    [40, p.byteLength],
  ])
    d.setUint32(o, n, true)
  for (const [o, n] of [
    [20, 1],
    [22, 1],
    [32, 2],
    [34, 16],
  ])
    d.setUint16(o, n, true)
  a.set(new Uint8Array(p.buffer, p.byteOffset, p.byteLength), 44)
  return a
}
export function plot(p: Int16Array, a4: number) {
  const detector = PitchDetector.forFloat32Array(2048)
  const bins = Math.min(720, Math.ceil(p.length / 512)),
    frame = new Float32Array(2048)
  return Array.from({ length: bins }, (_, i) => {
    const start = Math.floor((i * p.length) / bins)
    let peak = 0
    for (let j = start; j < ((i + 1) * p.length) / bins; j++)
      peak = Math.max(peak, Math.abs(p[j]) / 32768)
    frame.fill(0)
    for (let j = 0; j < frame.length && start + j < p.length; j++) frame[j] = p[start + j] / 32768
    const [hz, c] = detector.findPitch(frame, rate)
    return {
      x: (i / bins) * 1000,
      peak,
      midi: peak > 0.008 && c > 0.88 && hz >= 60 && hz < 4400 ? 69 + 12 * Math.log2(hz / a4) : null,
    }
  })
}
export function measureDelay(actual: number[], expected: number[]) {
  const diffs = expected
    .map((e) => actual.find((t) => t >= e && t - e <= 500)! - e)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  if (diffs.length < 3) return null
  const mid = diffs[Math.floor(diffs.length / 2)]
  return diffs.filter((v) => Math.abs(v - mid) <= 24).length >= 3 ? Math.round(mid) : null
}
// A newly granted device may still be warming up. Don't start the score
// clock until the track is live. Cancellation must also release the waiter.
export function waitForUnmute(track: MediaStreamTrack) {
  let cancel!: () => void
  const ready = new Promise<void>((resolve) => {
    const timer = setTimeout(finish, 1800)
    function finish() {
      clearTimeout(timer)
      track.onunmute = null
      resolve()
    }
    track.onunmute = cancel = finish
  })
  return { ready, cancel }
}

// Load just the local processor, never a device. Reuse the result when a
// running practice reconnects instead of waiting for the same module again.
const inputModules = new WeakMap<AudioContext, Promise<boolean>>()
export function prepareInput(ctx: AudioContext) {
  let ready = inputModules.get(ctx)
  if (!ready) {
    ready = new Promise<boolean>((resolve) => {
      if (!ctx.audioWorklet) return resolve(false)
      const timer = setTimeout(() => resolve(false), 500)
      ctx.audioWorklet
        .addModule('/reed-input.js')
        .then(
          () => resolve(true),
          () => resolve(false),
        )
        .finally(() => clearTimeout(timer))
    }).catch(() => false)
    inputModules.set(ctx, ready)
  }
  return ready
}
export async function tapInput(
  ctx: AudioContext,
  input: MediaStream,
  consume: (a: Float32Array, t: number) => void,
  interrupted: () => void,
  outsideTake?: (from: number, to: number) => boolean,
) {
  const src = ctx.createMediaStreamSource(input)
  let next: number | undefined
  let active = true
  function fail() {
    if (!active) return
    active = false
    interrupted()
  }
  function receive(block: Float32Array, frame: number) {
    if (!active) return
    if (!Number.isSafeInteger(frame) || frame < 0 || !block.length) return fail()
    if (next !== undefined && frame !== next) {
      // A discontinuity wholly in the count-in or after the recorded interval
      // has no samples in the take. A gap crossing either boundary still fails.
      const from = Math.min(frame, next) / ctx.sampleRate
      const to = Math.max(frame, next) / ctx.sampleRate
      if (!outsideTake?.(from, to)) return fail()
    }
    next = frame + block.length
    consume(block, frame / ctx.sampleRate)
  }
  try {
    if (!(await prepareInput(ctx))) throw Error('Worklet unavailable')
    const w = new AudioWorkletNode(ctx, 'reed-input', {
      channelCount: 1,
      channelCountMode: 'explicit',
      outputChannelCount: [1],
    })
    w.onprocessorerror = fail
    w.port.onmessage = (e) => receive(e.data.block, e.data.frame)
    src.connect(w).connect(ctx.destination)
    return () => {
      active = false
      w.onprocessorerror = null
      w.port.onmessage = null
      w.port.close()
      w.disconnect()
      src.disconnect()
    }
  } catch {
    const fallback = ctx.createScriptProcessor(2048, 1, 1)
    const position = scriptInputClock(ctx)
    fallback.onaudioprocess = (e) => {
      const block = e.inputBuffer.getChannelData(0).slice()
      receive(block, position(e.playbackTime, block.length))
    }
    src.connect(fallback).connect(ctx.destination)
    return () => {
      active = false
      fallback.onaudioprocess = null
      fallback.disconnect()
      src.disconnect()
    }
  }
}

// Approximate pitch trouble spots only. Do not infer a wrong note from missing input.
export function flags(
  points: { midi: number | null; x: number }[],
  duration: number,
  steps: import('./score').Step[],
  bpm: number,
  start: number,
  tolerance: number,
) {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 200) return []
  const out: { index: number; from: number; to: number; description: string }[] = []
  let cursor = 0
  for (const [i, s] of steps.entries()) {
    if (s.midi === null) continue
    const at = start + (s.start * 60) / bpm,
      until = at + (s.length * 60) / bpm
    if (at >= duration) break
    const errors: number[] = []
    while (cursor < points.length) {
      const p = points[cursor],
        time = (p.x * duration) / 1000 + 1024 / rate
      if (time >= until) break
      if (p.midi !== null && time >= at + (until - at) * 0.2 && time <= until - (until - at) * 0.1)
        errors.push(Math.round((p.midi - s.midi) * 100))
      cursor++
    }
    if (errors.length < 2) continue
    const mid = errors.sort((a, b) => a - b)[Math.floor(errors.length / 2)]
    if (Math.abs(mid) > tolerance)
      out.push({
        index: i,
        from: Math.max(0, at - 0.22),
        to: Math.min(duration, until + 0.22),
        description: tr('tape.bar') + s.bar + ' · ' + s.name + ' ' + (mid > 0 ? '+' : '') + mid + ' ¢',
      })
  }
  return out
}
