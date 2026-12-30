import type { VocalResult } from './vocalSession'
import type { RhythmTake } from './rhythm'
import type { Item } from './shelf'
import type { Instrument } from './session'
export type Activity = Item & {
  kind: 'activity'
  vocal?: VocalResult
  rhythm?: RhythmTake
  instrument: Instrument
  name: string
  target: string
  score: number | null
  duration: number
  detail: string
}
export function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(n) ? n : min))
}
export function prefs(key: string, initial: number, min: number, max: number) {
  const s = localStorage.getItem(key)
  return s === null ? initial : clamp(Number(s), min, max)
}
export const delayKey = (id: string) => 'studio.latency.' + id
export const latency = (id: string) => prefs(delayKey(id), 0, 0, 500)
export function clickSound(c: AudioContext, at: number, accent = false) {
  const b = c.createBuffer(1, Math.round(c.sampleRate * 0.024), c.sampleRate),
    data = b.getChannelData(0)
  for (let i = 0; i < data.length; i++)
    data[i] = (Math.random() * 2 - 1) * Math.exp((-i * 6) / data.length) * (accent ? 0.62 : 0.29)
  const s = c.createBufferSource()
  s.buffer = b
  s.connect(c.destination)
  s.start(at)
  return s
}
