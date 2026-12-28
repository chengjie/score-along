import { positions, type Tuning } from './instruments'
import { pianoKey } from './piano'
import type { Reed } from '../music'

export const deskKey = 'studio.instrument.v1'
export const atlasKey = 'studio.atlas.v1'

function read(raw: string | null) {
  try {
    return JSON.parse(raw ?? 'null') ?? {}
  } catch {
    return {}
  }
}
const index = (v: number, max: number) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0)
const tuningOf = (v: unknown): Tuning => (v === 'dropD' || v === 'openG' ? v : 'standard')

function restoreTarget(midi: number) {
  return pianoKey(midi) ? midi : 60
}

export function restoreDesk(raw: string | null) {
  const v = read(raw)
  const instrument = index(v.instrument, 2)
  const tuning = tuningOf(v.tuning)
  const r = v.reed
  const reed: Reed =
    r && index(r.hole, 12) && typeof r.draw === 'boolean' && typeof r.slide === 'boolean'
      ? { hole: r.hole, draw: r.draw, slide: r.slide }
      : { hole: 1, draw: false, slide: false }
  const midi = restoreTarget(v.other)
  const other =
    (instrument !== 1 && midi < 36) ||
    (instrument === 2 && !positions(tuning).some((p) => p.midi === midi))
      ? 60
      : midi
  return { instrument, tuning, reed, other }
}
export function restoreAtlas(raw: string | null) {
  const v = read(raw)
  return {
    instrument: index(v.instrument, 2),
    tonic: index(v.tonic, 11),
    tuning: tuningOf(v.tuning),
    // The atlas can compare a piano pitch even when the selected instrument can't play it.
    target: restoreTarget(v.target),
  }
}

export const labKey = 'studio.lab.v1'
export type LabPlace =
  | { type: 'ear'; mode: number; seed: number }
  | { type: 'echo'; mode: number; seed: number; length: number; delta: number }
  | { type: 'sing'; mode: number; root: number; scale: number }
  | { type: 'expression'; mode: number; root: number; level: number; subject: 'voice' | 'harmonica' }

export function readLab(raw: string | null, tab: number): LabPlace | undefined {
  const m = read(raw)
  if (!Number.isInteger(m.mode) || m.mode < 0) return
  if (tab === 5 && Number.isInteger(m.seed) && m.seed >= 0) {
    if (m.type === 'ear' && m.mode < 9 && m.seed < 600) return m
    if (
      m.type === 'echo' &&
      m.mode < 13 &&
      m.seed < 10000 &&
      [2, 4, 6, 8].includes(m.length) &&
      [5, 10, 15, 25, 40].includes(m.delta)
    )
      return m
  }
  if (tab === 6 && Number.isInteger(m.root) && m.root >= 36) {
    if (m.type === 'sing' && m.mode < 4 && m.root <= 76 && [0, 1, 2].includes(m.scale)) return m
    if (
      m.type === 'expression' &&
      m.mode < 10 &&
      m.root <= 92 &&
      Number.isInteger(m.level) &&
      m.level >= 0 &&
      m.level < 6 &&
      (m.subject === 'voice' || (m.subject === 'harmonica' && m.root >= 60))
    )
      return m
  }
}
