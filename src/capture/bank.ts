import { tr } from '../i18n'
import { cell, position } from '../learning/harpDrills'
import { harp, pitchError, reference, type Reed } from '../music'
import type { Level } from '../samples'
import { analysisSignal, type Take } from './process'
import { PitchDetector } from 'pitchy'

export const layers: Level[] = ['normal', 'soft', 'accent']
export const slot = (r: Reed, level: Level) => cell(r) + 48 * layers.indexOf(level)
export type Bank = { id: string; name: string; topD: boolean; slots: number[] }
export type Entry = Take & { key: number; variations?: Take[] }
export const activeKey = 'studio.harpBank.v1'
export function selectSlot(bank: Bank, hz: number, level: Level, reed?: Reed) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440))
  for (const intensity of [level, 'normal'] as const) {
    for (const key of bank.slots) {
      if (layers[Math.floor(key / 48)] !== intensity) continue
      if (reed && cell(reed) !== key % 48) continue
      if (harp(position(key % 48), bank.topD) === midi) return key
    }
  }
}
export function asBuffer(ctx: BaseAudioContext, take: Take) {
  const buffer = ctx.createBuffer(1, take.pcm.length, take.rate)
  buffer.copyToChannel(
    Float32Array.from(take.pcm, (x) => x / 32768),
    0,
  )
  return buffer
}

function encode(pcm: Int16Array) {
  const b = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let s = ''
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192))
  return btoa(s)
}
export const packLimit = 192 * 1024 * 1024
export function pack(bank: Bank, entries: Entry[]) {
  return JSON.stringify({
    format: 'ScoreAlong.Harp',
    version: 1,
    name: bank.name,
    topD: bank.topD,
    entries: entries.map(({ key, rate, hz, loop, pcm, variations }) => ({
      key,
      rate,
      hz,
      loop,
      pcm: encode(pcm),
      variations: variations?.map(({ rate, hz, loop, pcm }) => ({ rate, hz, loop, pcm: encode(pcm) })),
    })),
  })
}
export async function unpack(text: string) {
  const bad = () => new Error(tr('bank.invalidSoundPackChooseAComplete'))
  if (text.length > packLimit) throw bad()
  const b = JSON.parse(text)
  if (
    (b?.format !== 'ScoreAlong.Harp' && b?.format !== 'MusicStudio.Harp') ||
    b.version !== 1 ||
    typeof b.topD !== 'boolean' ||
    typeof b.name !== 'string' ||
    !b.name.trim() ||
    b.name.length > 36 ||
    !Array.isArray(b.entries) ||
    b.entries.length > 144
  )
    throw bad()
  const entries: Entry[] = []
  const detector = PitchDetector.forFloat32Array(4096)
  for (const main of b.entries) {
    if (
      !main ||
      (main.variations !== undefined && (!Array.isArray(main.variations) || main.variations.length > 3))
    )
      throw bad()
    const key = main.key
    if (entries.some((e) => e.key === key)) throw bad()
    const copies: Take[] = []
    for (const { rate, hz, loop, pcm } of [main, ...(main.variations ?? [])]) {
      if (
        !Number.isInteger(key) ||
        key < 0 ||
        key >= 144 ||
        !Number.isInteger(rate) ||
        rate < 22050 ||
        rate > 48000 ||
        !Number.isFinite(hz) ||
        !Number.isInteger(loop) ||
        typeof pcm !== 'string' ||
        pcm.length > 300000
      )
        throw bad()
      const target = reference(harp(position(key % 48), b.topD), 440)
      if (!(Math.abs(pitchError(hz, target)) < 85)) throw bad()
      const raw = atob(pcm)
      const len = raw.length / 2
      if (
        !Number.isInteger(len) ||
        len < rate ||
        len > rate * 2.31 ||
        loop < rate * 0.2 ||
        loop > len - rate * 0.5
      )
        throw bad()
      const data = new Int16Array(Uint8Array.from(raw, (x) => x.charCodeAt(0)).buffer)
      if (data.some((x) => Math.abs(x) > 15000)) throw bad()
      const [f, c] = detector.findPitch(
        analysisSignal(
          Float32Array.from(data.subarray(loop, loop + 4096), (v) => v / 32768),
          rate,
        ),
        rate,
      )
      if (!(c > 0.8 && Math.abs(pitchError(f, hz)) < 65)) throw bad()
      copies.push({ hz, rate, loop, pcm: data })
    }
    entries.push({ key, ...copies[0], ...(copies.length > 1 ? { variations: copies.slice(1) } : {}) })
    if (entries.length % 8 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { name: b.name.trim() as string, topD: b.topD as boolean, entries }
}
