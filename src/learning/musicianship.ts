import { label } from '../music'
import type { Item } from './shelf'
export const earTypes = [
  '十二音',
  '八度定位',
  '上行音程',
  '下行音程',
  '和声音程',
  '三和弦',
  '七和弦',
  '调式听辨',
  '节奏听写',
] as const
export const intervals = [
  '小二度',
  '大二度',
  '小三度',
  '大三度',
  '纯四度',
  '三全音',
  '纯五度',
  '小六度',
  '大六度',
  '小七度',
  '大七度',
  '纯八度',
]
const triads = [
  [0, 4, 7],
  [0, 3, 7],
  [0, 3, 6],
  [0, 4, 8],
]
const sevenths = [
  [0, 4, 7, 11],
  [0, 3, 7, 10],
  [0, 4, 7, 10],
  [0, 3, 6, 10],
  [0, 3, 6, 9],
]
export function earTask(mode: number, seed: number) {
  const root = 60 + (Math.floor(seed / 60) % 6)
  let labels: string[] = [],
    notes: number[] = [],
    base = 60,
    pattern: number[] = []
  if (mode === 0) {
    labels = Array.from({ length: 12 }, (_, i) => label(i + 60, false))
    notes = [60 + (seed % 12)]
  }
  if (mode === 1) {
    labels = ['第 2 组', '第 3 组', '第 4 组', '第 5 组', '第 6 组']
    base = root
    notes = [root + ((seed % 5) - 2) * 12]
  }
  if (mode >= 2 && mode <= 4) {
    labels = intervals
    base = root
    notes = [root + (mode === 3 ? -1 : 1) * ((seed % 12) + 1)]
    if (mode === 4) notes.unshift(root)
  }
  if (mode === 5) {
    labels = ['大三和弦', '小三和弦', '减三和弦', '增三和弦']
    notes = triads[seed % 4].map((v) => root + v)
  }
  if (mode === 6) {
    labels = ['大七', '小七', '属七', '半减七', '减七']
    notes = sevenths[seed % 5].map((v) => root + v)
  }
  if (mode === 7) {
    labels = ['大调', '自然小调']
    base = root
    notes = [root + (seed % 2 ? 3 : 4)]
  }
  if (mode === 8) {
    pattern = Array.from({ length: 8 }, (_, i) => (i === 0 || (seed >> (i - 1)) & 1 ? 1 : 0))
  }
  return {
    labels,
    notes,
    base,
    pattern,
    answer: mode === 8 ? pattern.join('') : labels[seed % labels.length],
  }
}
export function tapMatch(pattern: number[], taps: number[], period: number) {
  const expected = pattern.flatMap((v, i) => (v ? [i * period] : []))
  const hits = new Set<number>()
  for (const t of taps) {
    const i = expected.findIndex((v) => Math.abs(t - v) <= Math.min(120, period * 0.35))
    if (i >= 0) hits.add(i)
  }
  return Math.round((100 * hits.size) / Math.max(1, taps.length, expected.length))
}
export type EarRow = Item & {
  kind: 'ear'
  mode: number
  seed: number
  score: number
  duration: number
  choice: string
}
export type VoiceFrame = { ms: number; midi: number | null; db: number }
export const singing = ['音域测试', '音阶模唱', '气息与起音', '颤音分析']
export const scales = [
  [0, 2, 4, 5, 7, 9, 11, 12],
  [0, 2, 3, 5, 7, 8, 10, 12],
  Array.from({ length: 13 }, (_, i) => i),
]
export type VoiceRow = Item & {
  kind: 'singing'
  mode: number
  score: number | null
  duration: number
  low: number
  high: number
  comfortable?: [number, number] | null
  onsetCents?: number | null
  onset: number
  voiced: number
  spread: number
  levelSpread: number
  rate: number | null
  amplitude: number | null
  root: number
  scale: number
  hits: number[]
}
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / Math.max(1, v.length)
const dev = (v: number[]) => {
  const m = avg(v)
  return Math.sqrt(avg(v.map((x) => (x - m) ** 2)))
}
export function vibrato(series: VoiceFrame[]) {
  const end = series.at(-1)?.ms ?? 0,
    start = series[0]?.ms ?? 0
  if (end - start < 1300) return null
  const f = series.map((p) => p.midi! * 100)
  const center = avg(f)
  const amp = (Math.max(...f) - Math.min(...f)) / 2
  if (amp < 8 || amp > 160) return null
  const rises: number[] = []
  let below = false
  for (let i = 0; i < f.length; i++) {
    if (f[i] < center - amp * 0.25) below = true
    if (below && f[i] > center + amp * 0.25) {
      rises.push(series[i].ms)
      below = false
    }
  }
  const periods = rises.slice(1).map((t, i) => t - rises[i])
  if (periods.length < 4 || dev(periods) > avg(periods) * 0.25) return null
  const rate = 1000 / avg(periods)
  return rate >= 2.5 && rate <= 10
    ? { rate: Math.round(rate * 10) / 10, amplitude: Math.round(amp) }
    : null
}
export function vocalReport(
  frames: VoiceFrame[],
  mode: number,
  root: number,
  scale: number,
  duration: number,
  tolerance: number,
): VoiceRow | null {
  let voiced = 0,
    good = 0,
    span = 0,
    note = -1
  const steady = new Set<number>()
  let stable = 0
  let seriesStart = 0
  let onset: number | undefined
  let onsetCents: number | null = null
  const range: number[] = [],
    deltas: number[] = [],
    db: number[] = []
  const hits = scales[scale].map(() => 0)
  let run: VoiceFrame[] = [],
    longest: VoiceFrame[] = []
  for (let i = 1; i < frames.length; i++) {
    const p = frames[i],
      a = frames[i - 1],
      dt = p.ms - a.ms
    if (a.midi === null || p.midi === null || dt > 120 || dt <= 0) {
      run = []
      span = stable = 0
      continue
    }
    if (!run.length) seriesStart = a.ms
    run.push(p)
    if (run.length > longest.length) longest = run
    voiced += dt
    const nearest = Math.round(p.midi)
    if (nearest !== note) {
      span = stable = 0
      note = nearest
    }
    span += dt
    if (onset === undefined && run.length >= 2 && p.ms - run[0].ms >= 80) {
      onset = seriesStart
      onsetCents = Math.round((avg(run.map((v) => v.midi!)) - root) * 100)
    }
    if (Math.abs(p.midi - note) * 100 <= tolerance && Math.abs(a.midi - note) * 100 <= tolerance)
      stable += dt
    else stable = 0
    if (stable >= 450 && note >= 36 && note <= 98) steady.add(note)
    if (span >= 200 && note >= 36 && note <= 98) range.push(note)
    const index = Math.min(hits.length - 1, Math.floor(a.ms / 1000))
    const target = root + (mode === 1 ? scales[scale][index] : 0)
    const cents = (p.midi - target) * 100
    if (Math.abs(cents) <= tolerance && Math.abs(a.midi - target) * 100 <= tolerance) {
      good += dt
      hits[index] += dt
    }
    deltas.push(cents)
    db.push(p.db)
  }
  if (voiced < Math.min(1000, duration * 0.4) || (mode === 0 && !range.length)) return null
  const osc = mode === 3 ? vibrato(longest) : null
  const score = mode === 0 || mode === 3 ? null : Math.round(Math.min(100, (100 * good) / duration))
  return {
    id: crypto.randomUUID(),
    kind: 'singing',
    time: Date.now(),
    mode,
    score,
    duration,
    root,
    scale,
    low: range.length ? Math.min(...range) : root,
    high: range.length ? Math.max(...range) : root,
    onset: Math.round(onset ?? frames.find((v) => v.midi !== null)?.ms ?? 0),
    onsetCents,
    comfortable: mode === 0 && steady.size ? [Math.min(...steady), Math.max(...steady)] : null,
    voiced: Math.round(voiced),
    spread: Math.round(dev(deltas)),
    levelSpread: Math.round(dev(db) * 10) / 10,
    rate: osc?.rate ?? null,
    amplitude: osc?.amplitude ?? null,
    hits: hits.map((t) => Math.min(100, Math.round(t / 10))),
  }
}
