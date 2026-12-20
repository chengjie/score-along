import { clamp } from './studio'
export const meters = ['2/4', '3/4', '4/4', '6/8', '9/8', '12/8']
export const patterns: Record<string, number[]> = {
  基本拍: [0],
  二等分: [0, 0.5],
  四等分: [0, 0.25, 0.5, 0.75],
  三连音: [0, 1 / 3, 2 / 3],
  附点: [0, 0.75],
  切分: [0, 0.25, 0.75],
  后半拍: [0.5],
  休止交替: [0],
}

// The position of a stroke within a beat is independent of the number
// of strokes. A dotted pair, for example, lands in slots 1 and 4 of 4.
export function rhythmGrid(pattern: string) {
  const offsets = patterns[pattern]
  const divisions = [1, 2, 3, 4].find((n) => offsets.every((t) => Number.isInteger(t * n)))!
  const slots = Array.from({ length: divisions }, (_, i) => offsets.includes(i / divisions))
  const hits = slots.flatMap((hit, i) => (hit ? [i + 1] : []))
  const guide =
    pattern === '休止交替'
      ? '奇数拍拍击，偶数拍休止'
      : divisions === 1
        ? '每拍开始时拍击一次'
        : '每拍 ' + divisions + ' 格 · 拍第 ' + hits.join('、') + ' 格'
  return { divisions, slots, guide }
}
export const rhythmBars = [1, 2, 4, 8, 12, 16, 32, 64]
export const rhythmRamps = [-4, -2, 0, 2, 4]
export const rhythmGaps = [0, 1, 2, 4, 8]
export const maxTaps = 32768
export type RhythmPattern = {
  meter: string
  pattern: string
  bpm: number
  bars: number
  gap: number
  ramp: number
  accent: number[]
  pickup: boolean
}
export type RhythmSettings = RhythmPattern & {
  source: '键盘' | '麦克风' | 'MIDI'
  strength: number
  latencyMs: number
  port?: { id: number; name: string }
}
// Persist the actual scoring decisions, not raw input or a reference
// to the mutable practice preferences. Times use the start of the lead bar.
export type RhythmTake = {
  version: 1
  settings: RhythmSettings
  offsets: (number | null)[]
  extraMs: number[]
}
function beatsPerBar(meter: string) {
  return Number(meter.split('/')[0]) / (meter.endsWith('/8') ? 3 : 1)
}

export function validRhythmPattern(d: RhythmPattern) {
  return (
    !!d &&
    meters.includes(d.meter) &&
    typeof d.pattern === 'string' &&
    Object.hasOwn(patterns, d.pattern) &&
    Number.isInteger(d.bpm) &&
    d.bpm >= 30 &&
    d.bpm <= 240 &&
    rhythmBars.includes(d.bars) &&
    rhythmRamps.includes(d.ramp) &&
    rhythmGaps.includes(d.gap) &&
    typeof d.pickup === 'boolean' &&
    Array.isArray(d.accent) &&
    d.accent.length <= beatsPerBar(d.meter) &&
    d.accent.every((n) => Number.isInteger(n) && n >= 0 && n < beatsPerBar(d.meter)) &&
    new Set(d.accent).size === d.accent.length
  )
}

export function rhythmName(s: RhythmPattern) {
  return s.meter + ' ' + s.pattern + ' ' + s.bpm + ' BPM'
}

export function rhythmSequence(s: RhythmPattern) {
  return sequence(s.meter, s.bpm, s.bars, s.pattern, s.ramp, s.gap, s.accent, s.pickup)
}
// Earlier rhythm attempts stored these three parameters as their display name.
export function rhythmReplay(name?: string) {
  if (!name) return
  const [meter, pattern, speed, unit, ...rest] = name.split(' ')
  const bpm = Number(speed)
  if (
    meters.includes(meter) &&
    Object.hasOwn(patterns, pattern) &&
    Number.isInteger(bpm) &&
    bpm >= 30 &&
    bpm <= 240 &&
    unit === 'BPM' &&
    !rest.length
  )
    return { meter, pattern, bpm }
}
export type Pulse = {
  time: number
  bar: number
  beat: number
  accent: boolean
  silent: boolean
  period: number
  hit: boolean
  slot?: number
}
export function sequence(
  meter: string,
  bpm: number,
  bars: number,
  pattern: string,
  ramp: number,
  gap: number,
  accent: number[],
  pickup: boolean,
) {
  const beats = beatsPerBar(meter)
  const grid = rhythmGrid(pattern)
  const pulses: Pulse[] = []
  const measures: { start: number; period: number }[] = []
  let time = 0
  for (let bar = 0; bar <= bars; bar++) {
    const period = 60000 / clamp(bpm + ramp * Math.max(0, bar - 1), 30, 240)
    measures.push({ start: time, period })
    for (let beat = 0; beat < beats; beat++) {
      const rests = pattern === '休止交替' && beat % 2 === 1
      // Keep the empty slots as visual cues only. Playback, matching and
      // the saved timing array still operate on the same targets as older saves.
      const slots = bar === 0 ? [true] : grid.slots
      for (const [i, hit] of slots.entries())
        pulses.push({
          time: time + (i / slots.length) * period,
          bar,
          beat,
          slot: i + 1,
          accent: i === 0 && accent.includes(beat),
          period,
          silent: bar > 0 && gap > 0 && Math.floor((bar - 1) / gap) % 2 === 1,
          hit: (bar > 0 && hit && !rests) || (pickup && bar === 0 && beat === beats - 1),
        })
      time += period
    }
  }
  return { pulses, time, beats, measures, grid }
}

export function rhythmInputWindow(seq: ReturnType<typeof sequence>, latencyMs: number) {
  const earliest = seq.pulses.find((p) => p.hit)!.time - 160
  // Capture the delayed tail, but never extend the *scored* duration.
  return {
    endAt: seq.time + latencyMs,
    tapAt(elapsed: number) {
      const t = elapsed - latencyMs
      return t >= earliest && t < seq.time ? t : null
    },
  }
}
function tolerance(expected: Pulse[], i: number) {
  const p = expected[i]
  const near = Math.min(
    expected[i + 1]?.time - p.time || Infinity,
    p.time - expected[i - 1]?.time || Infinity,
  )
  return Math.min(150, p.period * 0.32, near * 0.49)
}
export function rhythmReport(pulses: Pulse[], taps: number[]) {
  const expected = pulses.filter((p) => p.hit),
    used = new Set<number>()
  const offsets = expected.map((p, i) => {
    let diff = tolerance(expected, i),
      at = -1
    taps.forEach((t, k) => {
      if (!used.has(k) && Math.abs(t - p.time) <= diff) {
        at = k
        diff = Math.abs(t - p.time)
      }
    })
    if (at < 0) return null
    used.add(at)
    return Math.round(taps[at] - p.time)
  })
  return summarize(expected, offsets, taps.filter((_, i) => !used.has(i)).map(Math.round))
}

function summarize(expected: Pulse[], offsets: RhythmTake['offsets'], extraMs: number[]) {
  const hits = offsets.filter((t): t is number => t !== null)
  const mean = hits.reduce((a, b) => a + b, 0) / Math.max(1, hits.length)
  const spread = Math.sqrt(hits.reduce((s, t) => s + (t - mean) ** 2, 0) / Math.max(1, hits.length))
  const silent = expected.filter((p) => p.silent).length
  const silentHits = expected.filter((p, i) => p.silent && offsets[i] !== null).length
  return {
    expected,
    offsets,
    mean: Math.round(mean),
    spread: Math.round(spread),
    miss: expected.length - hits.length,
    extra: extraMs.length,
    extraMs,
    silent,
    silentHits,
    score: Math.round((100 * hits.length) / Math.max(1, hits.length + extraMs.length, expected.length)),
  }
}

export function rhythmSummary(r: ReturnType<typeof rhythmReport>) {
  const counts = '漏拍 ' + r.miss + ' · 多拍 ' + r.extra
  return r.miss === r.expected.length
    ? counts + ' · 未命中目标拍'
    : counts + ' · 偏移 ' + r.mean + ' ms · 波动 ' + r.spread + ' ms'
}

export function rhythmAdvice(r: ReturnType<typeof rhythmReport>) {
  const hits = r.expected.length - r.miss
  if (!hits) return '先只听节拍，跟着预备小节数拍，再用基本拍慢练。'
  if (r.miss >= hits) return '先降低速度，按「只看漏拍」找出容易跳过的拍点。'
  if (r.extra >= hits) return '多拍较多。跟着分拍提示，留空的位置只数拍。'
  if (hits < 2) return '多练几拍后，再看整体抢拍、拖拍和稳定度。'
  if (r.spread > 65) return '抢拍和拖拍可能相互抵消。先慢练，尽量让每拍的间隔均匀。'
  if (Math.abs(r.mean) > 35)
    return r.mean < 0
      ? '整体偏早。等拍点到了再落手，留足上一拍。'
      : '整体偏晚。提前准备落手动作，让拍击和拍点同时到达。'
  if (r.miss) return '用「只看漏拍」找到容易跳过的位置，单独数清分拍。'
  if (r.extra) return '展开「多拍位置」，检查是否重复拍击。'
  return '拍点都已命中。可尝试静默小节，检查没有提示音时能否保持速度。'
}

export function rhythmReview(take: RhythmTake) {
  const { pulses, time, beats, measures } = rhythmSequence(take.settings)
  // Extra taps are unmatched events, distinct from the signed errors.
  // Label them against the preceding beat, including rests and tempo changes.
  let bar = 0
  const extras = take.extraMs.map((t) => {
    if (t >= Math.round(time)) return '结束后 ' + Math.round(t - time) + ' ms'
    while (bar + 1 < measures.length && t >= Math.round(measures[bar + 1].start)) bar++
    const { start, period } = measures[bar]
    const beat = Math.min(beats - 1, Math.floor((t - start + 0.5) / period))
    const delay = Math.round(t - start - beat * period)
    return (
      (bar ? bar + ' 小节' : '预备') +
      ' · ' +
      (beat + 1) +
      ' 拍' +
      (delay ? ' 后 ' + delay + ' ms' : '')
    )
  })
  return {
    ...summarize(
      pulses.filter((p) => p.hit),
      take.offsets,
      take.extraMs,
    ),
    extras,
  }
}

export function validRhythmTake(take: RhythmTake, name: string, score: number | null) {
  if (!take || take.version !== 1 || !validRhythmPattern(take.settings)) return false
  const { settings: s, offsets, extraMs } = take
  if (
    name !== rhythmName(s) ||
    !['键盘', '麦克风', 'MIDI'].includes(s.source) ||
    !Number.isFinite(s.strength) ||
    s.strength < 0.02 ||
    s.strength > 0.8 ||
    !Number.isFinite(s.latencyMs) ||
    s.latencyMs < 0 ||
    s.latencyMs > 500 ||
    (s.source !== '麦克风' && s.latencyMs !== 0) ||
    (s.source === 'MIDI'
      ? !s.port ||
        !Number.isInteger(s.port.id) ||
        s.port.id < 1 ||
        s.port.id > 0xffffffff ||
        typeof s.port.name !== 'string' ||
        s.port.name.length > 512
      : s.port !== undefined) ||
    !Array.isArray(offsets) ||
    !Array.isArray(extraMs) ||
    extraMs.length > maxTaps
  )
    return false
  const seq = rhythmSequence(s)
  const targets = seq.pulses.filter((p) => p.hit)
  if (
    offsets.length !== targets.length ||
    !offsets.every(
      (v, i) => v === null || (Number.isInteger(v) && Math.abs(v) <= Math.round(tolerance(targets, i))),
    ) ||
    !extraMs.every(
      (v, i) =>
        Number.isInteger(v) &&
        v >= Math.round(targets[0].time - 160) &&
        v <= seq.time + 351 &&
        (!i || v >= extraMs[i - 1]),
    )
  )
    return false
  const count = targets.length - offsets.filter((v) => v === null).length + extraMs.length
  return count > 0 && count <= maxTaps && score === summarize(targets, offsets, extraMs).score
}
