import { tr } from '../i18n'
import { vibrato as detectVibrato } from './musicianship'
import { pitchError, reference } from '../music'
import type { Reading } from '../detector'
import type { Plan, TrainingRecord } from './harpTraining'
import { minimumInput } from './trace'

export type Frame = Reading & { ms: number }
const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
const avg = (v: number[]) => sum(v) / Math.max(1, v.length)
const points = (n: number) => Math.max(0, Math.min(100, Math.round(n)))
const voiced = (f: Frame) => f.signal === 'voiced' && f.hz !== null && Number.isFinite(f.hz) && f.hz > 0
const overlap = (a: number, b: number, start: number, end: number) =>
  Math.max(0, Math.min(b, end) - Math.max(a, start))

// Integrate only intervals observed at both ends. A stale frame is never extended through a gap.
function slices(frames: Frame[]) {
  const result = []
  let a: Frame | undefined
  for (const b of frames) {
    if (!Number.isFinite(b.ms) || (a && b.ms <= a.ms)) continue
    if (a && b.ms - a.ms <= 120 && a.signal !== 'reference' && b.signal !== 'reference') {
      const sound = voiced(a) && voiced(b)
      result.push({
        from: a.ms,
        to: b.ms,
        quiet: a.signal === 'quiet' && b.signal === 'quiet',
        hz: sound ? Math.sqrt(a.hz! * b.hz!) : null,
        db: (a.db + b.db) / 2,
      })
    }
    a = b
  }
  return result
}
type Slices = ReturnType<typeof slices>
function measure(p: Plan, i: number, list: Slices) {
  const step = p.steps[i],
    { start, soundEnd, end } = step
  const goal = reference(step.midi, p.a4)
  const length = soundEnd - start
  // Allow the analyser to settle after a pitch change. Timing still uses the full transition.
  const grace = Math.min(135, length * 0.22)
  const weight = length - grace
  let voicedMs = 0,
    good = 0,
    total = 0,
    square = 0,
    sustain = 0,
    quiet = 0,
    unclear = 0
  let onset: number | null = null
  const threshold = Math.min(145, p.period * 0.25)
  const search = start - Math.min(320, p.period * 0.45)
  let last = 0,
    hold = 0
  for (const s of list) {
    if (s.to < search || s.from >= end) continue
    const cents = s.hz === null ? null : pitchError(s.hz, goal)
    if (cents !== null && Math.abs(cents) <= Math.max(50, p.tolerance) && s.from >= search) {
      if (last !== s.from) hold = 0
      last = s.to
      hold += s.to - s.from
      if (hold >= 45 && onset === null && s.to <= soundEnd) onset = Math.round(s.to - hold - start)
    }
    if (s.quiet) quiet += overlap(s.from, s.to, soundEnd, end)
    const dt = overlap(s.from, s.to, start, soundEnd)
    if (cents === null) {
      if (!s.quiet) unclear += dt
      continue
    }
    voicedMs += dt
    const w = overlap(s.from, s.to, start + grace, soundEnd)
    if (Math.abs(cents) <= p.tolerance + 1e-9) good += w
    sustain += w
    total += w * cents
    square += w * cents * cents
  }
  const mean = total / Math.max(1, sustain)
  const spread = Math.sqrt(Math.max(0, square / Math.max(1, sustain) - mean ** 2))
  const stability = points(((100 * sustain) / weight) * Math.max(0, 1 - spread / 55))
  const attack =
    onset === null ? 0 : points(100 - (Math.max(0, Math.abs(onset) - threshold) * 100) / threshold)
  const rest = p.rest ? points((100 * quiet) / (end - soundEnd)) : null
  return {
    voicedMs,
    unclear,
    pitch: points((100 * good) / weight),
    onset,
    stability,
    rest,
    rhythm: rest === null ? attack : Math.min(attack, rest),
    cents: sustain ? Math.round(mean) : null,
    spread: sustain ? Math.round(spread) : null,
  }
}
function dynamics(p: Plan, list: Slices, coverage: number) {
  const levels = Array.from({ length: 6 }, (_, i) => {
    let total = 0,
      ms = 0
    for (const s of list) {
      if (s.hz === null) continue
      const dt = overlap(s.from, s.to, (i * p.duration) / 6, ((i + 1) * p.duration) / 6)
      total += s.db * dt
      ms += dt
    }
    return ms >= p.duration / 12 ? total / ms : null
  })
  const change = levels[0] === null || levels[5] === null ? null : Math.round(levels[5] - levels[0])
  const ramp = p.variant === 1 ? 1 : p.variant === 2 ? -1 : 0
  const adjusted = levels.flatMap((v, i) => (v === null ? [] : [v - (ramp * 8 * i) / 5]))
  const center = avg(adjusted)
  const deviation = Math.sqrt(avg(adjusted.map((v) => (v - center) ** 2)))
  const score = points(coverage * (adjusted.length / 6) * Math.max(0, 100 - deviation * 17))
  return { levels, change, score }
}
export function assess(p: Plan, frames: Frame[]) {
  const list = slices(frames)
  const observed = sum(list.map((s) => overlap(s.from, s.to, 0, p.duration)))
  if (observed < p.duration * 0.8)
    return { error: '输入不连续，本次未计分。请检查麦克风后重试。' } as const
  const steps = p.steps.map((_, i) => measure(p, i, list))
  const voicedMs = sum(steps.map((s) => s.voicedMs))
  const expected = p.duration * (p.rest ? 0.5 : 1)
  if (voicedMs < expected * minimumInput)
    return { error: '有效单音不足 40%，本次未计分。请检查电平并靠近麦克风。' } as const
  const pitch = points(avg(steps.map((s) => s.pitch)))
  const rhythm = steps.length > 1 ? points(avg(steps.map((s) => s.rhythm))) : null
  const vibrato = p.skill === 'train-art' && p.variant === 2
  const stable = vibrato ? null : points(avg(steps.map((s) => s.stability)))
  const air = p.skill === 'train-breath' ? dynamics(p, list, voicedMs / expected) : null
  const quietMs = sum(list.filter((s) => s.quiet).map((s) => overlap(s.from, s.to, 0, p.duration)))
  const legato = p.skill === 'train-art' && (p.variant === 1 || p.variant === 3)
  const secondary = air?.score ?? rhythm ?? stable ?? pitch
  const score = points(
    Math.min(
      pitch * 0.6 + secondary * 0.4,
      pitch + 12,
      // The drill's defining action cannot be offset by an accurate held note.
      secondary + 12,
      legato ? 100 - (quietMs * 250) / p.duration : 100,
    ),
  )
  return {
    result: {
      steps,
      score,
      pitch,
      rhythm,
      stable,
      air,
      voicedMs: Math.round(voicedMs),
      quietMs: Math.round(quietMs),
      clarity: points((100 * voicedMs) / (voicedMs + sum(steps.map((s) => s.unclear)))),
    },
  } as const
}
export type Analysis = NonNullable<ReturnType<typeof assess>['result']>
export function guidance(p: Plan, r: Analysis, i: number) {
  const step = r.steps[i]
  if (step.cents === null) return '这个音的有效输入不足，先慢练并保持清晰的单音。'
  if (step.pitch < 75 && Math.abs(step.cents) > p.tolerance)
    return Math.abs(step.cents) > 75
      ? '核对孔位、吹吸和推键，再试听目标音。'
      : step.cents > 0
        ? '这个音偏高，请对照参考音调整。'
        : '这个音偏低，请对照参考音调整。'
  if (r.air && r.air.score < 75)
    return p.variant === 0
      ? '尝试让六段的音量更均匀。'
      : '保持麦克风距离不变，逐拍' + (p.variant === 1 ? '增加' : '降低') + '音量，首尾相差约 8 dB。'
  if (step.rest !== null && step.rest < 75) return '后半拍仍有声音。缩短发音，再等下一拍起音。'
  if (r.rhythm !== null && step.rhythm < 75 && step.onset !== null)
    return step.onset < 0 ? '起音偏早，等拍点再换音。' : '起音偏晚，试着降低练习速度。'
  if (p.skill === 'train-art' && p.variant === 1 && r.quietMs > p.duration * 0.1)
    return '连接时出现停顿，请放慢换孔，保持气流。'
  if (step.pitch < 75 || (r.stable !== null && step.stability < 75))
    return '尝试延长稳定发声时间，减少音高波动。'
  return r.score >= 75 ? '本轮达标。可以检查其他音或提高速度。' : '选中其他音查看偏差，降低速度后再试。'
}
export function makeRecord(p: Plan, r: Analysis | null, rating: number | null): TrainingRecord {
  if ((!r && rating === null) || (rating !== null && ![0, 50, 75, 100].includes(rating)))
    throw Error(tr('harpAnalysis.noValidSelfAssessment'))
  const score = r?.score ?? rating!
  return {
    kind: 'exercise',
    instrument: 'harmonica',
    skill: p.skill,
    reed: p.steps[0].reed,
    target: p.steps[0].midi,
    time: Date.now(),
    sessionId: crypto.randomUUID(),
    id: crypto.randomUUID(),
    topD: p.topD,
    a4: p.a4,
    tolerance: p.tolerance,
    score,
    passed: score >= 75,
    scoringVersion: 1,
    duration: Math.round(p.duration),
    answer: {
      type: 'training',
      bpm: p.bpm,
      variant: p.variant,
      voicedMs: r?.voicedMs ?? null,
      rating,
      metrics: [
        r?.pitch ?? null,
        r?.rhythm ?? null,
        r?.stable ?? null,
        p.skill === 'train-move' ? rating : null,
        p.skill === 'train-slide' ? rating : null,
        r?.air?.score ?? null,
      ],
    },
  }
}

// Anchor transitions to stable pitches. No inference about the physical mechanism.
export function transitionReport(p: Plan, frames: Frame[]) {
  const continuous = slices(frames)
  const moves = p.steps.map((s, i) => {
    if (!i || p.rest) return ''
    const prev = p.steps[i - 1]
    if (s.midi === prev.midi) return ''
    const label =
      s.reed.slide !== prev.reed.slide ? '推键音' : s.reed.hole !== prev.reed.hole ? '换孔' : '吹吸'
    const region = continuous.filter((r) => r.from >= s.start - p.period * 0.5 && r.to < s.soundEnd)
    let last: number | undefined,
      hit: number | undefined,
      hold = 0,
      end = 0
    for (const f of region) {
      if (f.hz && Math.abs(pitchError(f.hz, reference(s.midi, p.a4))) <= 48) {
        if (end !== f.from) hold = 0
        end = f.to
        hold += f.to - f.from
        if (hold >= 45) {
          hit = end - hold
          break
        }
      } else {
        hold = 0
        if (f.hz && Math.abs(pitchError(f.hz, reference(prev.midi, p.a4))) <= 48) last = f.to
      }
    }
    if (hit === undefined) return label + ' · 未检测到稳定落点'
    const late = Math.round(hit - s.start)
    const known =
      last !== undefined &&
      last <= hit &&
      region
        .filter((f) => f.from >= last! && f.to <= hit! + 1)
        .reduce((n, r) => n + r.to - r.from, 0) >=
        hit - last - 1
    return (
      label +
      '落点 ' +
      (late >= 0 ? '晚 ' : '早 ') +
      Math.abs(late) +
      ' ms · ' +
      (known ? '音高过渡 ' + Math.round(hit - last!) + ' ms' : '前音数据不足') +
      ' · 以实测音高估计'
    )
  })
  let run: Frame[] = [],
    longest: Frame[] = []
  for (const f of frames) {
    if (f.ms < 0 || f.ms > p.duration) continue
    if (!voiced(f) || (run.length && f.ms - run.at(-1)!.ms > 100)) run = []
    if (voiced(f)) run.push(f)
    if (run.length > longest.length) longest = run
  }
  return {
    moves,
    osc:
      p.steps.length === 1
        ? detectVibrato(
            longest.map((f) => ({ db: f.db, ms: f.ms, midi: 69 + 12 * Math.log2(f.hz! / p.a4) })),
          )
        : null,
  }
}
