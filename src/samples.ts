import bank from './sampleIndex.json'
import type { Tone } from './tones'
export const levels = { soft: '轻柔', normal: '自然', accent: '重音' } as const
export type Level = keyof typeof levels
export const readLevel = (value: unknown): Level =>
  value === 'soft' || value === 'accent' ? value : 'normal'
export const volume = { soft: 0.58, normal: 1, accent: 1.22 }
type Sample = (typeof bank)[number]
export function matchSample(tone: Tone, hz: number, level: Level) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440))
  if (!Number.isFinite(midi)) return
  let best: Sample | undefined
  for (const item of bank) {
    if (item.instrument !== tone || (item.layer !== level && item.layer !== 'normal')) continue
    const distance = Math.abs(midi - item.midi)
    if (distance > 4) continue
    if (
      !best ||
      distance < Math.abs(midi - best.midi) ||
      (distance === Math.abs(midi - best.midi) && item.layer === level && best.layer !== level)
    )
      best = item
  }
  if (best) return { ...best, rate: hz / best.hz }
}
const cache = new Map<string, Promise<AudioBuffer>>()
export async function loadSample(ctx: BaseAudioContext, file: string) {
  const key = ctx.sampleRate + '/' + file
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }
  const pending = (async () => {
    const res = await fetch('/samples/' + file)
    if (!res.ok) throw Error(file)
    const buf = await ctx.decodeAudioData(await res.arrayBuffer())
    if (buf.duration < 0.8) throw Error(file)
    return buf
  })()
  cache.set(key, pending)
  if (cache.size > 18) cache.delete(cache.keys().next().value!)
  try {
    return await pending
  } catch (error) {
    if (cache.get(key) === pending) cache.delete(key)
    throw error
  }
}
