import { unzipSync, strFromU8 } from 'fflate'
import { pitchName } from './notation'
import { scoreFingerings, type Reed } from '../music'
import { separate } from './parts'
import { type Step } from './score'
import type { Item } from './shelf'

export const introductionLimit = 500
export function validIntroduction(value: unknown) {
  return value === undefined || (typeof value === 'string' && value.length <= introductionLimit)
}

export type Mark = {
  name: string
  memo?: string
  difficult?: boolean
  left: number
  right: number
  bpm: number
  loop: boolean
  repeatCount?: number
  restSeconds?: number
}
export type Sheet = Item & {
  // Unmarked and current sheets use 4. Only the old harmonica format used 5.
  tonicOctave?: 4 | 5
  parts?: Part[]
  tags?: string[]
  introduction?: string
  locks?: Record<number, string>
  breaths?: number[]
  kind: 'sheet'
  name: string
  category: string
  star: boolean
  marks: Mark[]
  steps: Step[]
  bpm: number
}

// Introduction changes don't create a new musical edition or invalidate linked drafts.
export function withIntroduction(sheet: Sheet, text?: string): Sheet {
  const value = text?.trim() || undefined
  if (!validIntroduction(value)) throw Error('曲谱介绍不能超过 ' + introductionLimit + ' 字。')
  if (sheet.introduction === value) return sheet
  const copy = { ...sheet }
  if (value) copy.introduction = value
  else delete copy.introduction
  return copy
}

export type Part = { name: string; steps: Step[]; bpm: number; tonicOctave?: 4 | 5 }
function xmlFile(data: Uint8Array) {
  let bytes = 0,
    files = 0
  const entries = unzipSync(data, {
    filter: (e) => {
      if (++files > 128 || e.name.includes('..') || e.name.startsWith('/') || e.name === '__proto__')
        throw Error('压缩谱目录无效')
      if (!/\.(xml|musicxml)$/i.test(e.name)) return false
      bytes += e.originalSize
      if (bytes > 4_000_000 || e.originalSize > 2_000_000) throw Error('压缩谱过大')
      return true
    },
  })
  const container = entries['META-INF/container.xml']
  if (!container) throw Error('缺少 MXL 描述文件')
  const text = strFromU8(container)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw Error('MXL 描述无效')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const path = doc.querySelector('rootfile')?.getAttribute('full-path')
  if (!path || !Object.hasOwn(entries, path)) throw Error('未找到 MXL 主谱')
  return strFromU8(entries[path])
}
type Event = { on: number; off: number; note: number }
export function midiParts(data: Uint8Array): Part[] {
  let i = 0,
    limit = data.length
  const bad = (): never => {
    throw Error('MIDI 文件损坏，或使用不支持的时间格式。')
  }
  const byte = () => (i < limit ? data[i++] : bad())
  const word = () => byte() * 256 + byte()
  const long = () => word() * 65536 + word()
  const skip = (n: number) => {
    i += n
    if (i > limit) bad()
  }
  const variable = () => {
    let value = 0
    for (let j = 0; j < 4; j++) {
      const b = byte()
      value = value * 128 + (b & 127)
      if (b < 128) return value
    }
    return bad()
  }
  if (long() !== 0x4d546864 || long() !== 6) bad()
  const format = word(),
    tracks = word(),
    division = word()
  if (format > 1 || !tracks || tracks > 128 || !division || division >= 32768) bad()
  let bpm = 80,
    beats = 4,
    unit = 1
  const keys = new Map<number, number>()
  const channels = new Map<string, Event[]>()
  let events = 0
  for (let j = 0; j < tracks; j++) {
    limit = data.length
    if (long() !== 0x4d54726b) bad()
    const n = long()
    limit = i + n
    if (limit > data.length) bad()
    let t = 0,
      running = 0
    const down = new Map<number, number>()
    while (i < limit) {
      t += variable()
      const b = byte()
      if (b === 255) {
        running = 0
        const type = byte(),
          len = variable()
        if (!t && type === 81 && len === 3) {
          const us = word() * 256 + byte()
          if (us) bpm = Math.max(30, Math.min(200, Math.round(60000000 / us)))
        } else if (type === 89) {
          if (len !== 2) bad()
          const signed = byte()
          const f = signed < 128 ? signed : signed - 256
          if (Math.abs(f) > 7 || byte() > 1) bad()
          const position = t / division
          if (keys.has(position) && keys.get(position) !== f)
            throw Error('同一位置出现不同调号，请分别导出 MIDI 音轨。')
          keys.set(position, f)
        } else if (type === 88 && len === 4) {
          const count = byte(),
            power = byte()
          if (!count || power > 6 || count > 64) bad()
          if (t > 0 && (count !== beats || 4 / 2 ** power !== unit))
            throw Error('请先将变拍号 MIDI 分段导出。')
          beats = count
          unit = 4 / 2 ** power
          skip(2)
        } else skip(len)
        continue
      }
      if (b === 240 || b === 247) {
        running = 0
        skip(variable())
        continue
      }
      if (b >= 240) bad()
      if (b >= 128) running = b
      if (!running) bad()
      const ch = running & 15,
        kind = running >> 4,
        key = b < 128 ? b : byte()
      const value = kind === 12 || kind === 13 ? 0 : byte()
      if (key > 127 || value > 127) bad()
      if (ch === 9 || ![8, 9].includes(kind)) continue
      const id = ch * 128 + key
      if (kind === 9 && value > 0) {
        if (down.has(id)) throw Error('MIDI 同音重叠，请导出单声部。')
        down.set(id, t)
      } else if (down.has(id)) {
        const on = down.get(id)!
        down.delete(id)
        if (t <= on) continue
        if (++events > 10000) throw Error('MIDI 事件过多')
        const name = '音轨 ' + (j + 1) + ' · 通道 ' + (ch + 1)
        if (!channels.has(name)) channels.set(name, [])
        channels.get(name)!.push({ on: on / division, off: t / division, note: key })
      }
    }
    if (down.size) throw Error('MIDI 有未结束的按键')
  }
  const parts: Part[] = []
  const keyChanges = [...keys].sort(([a], [b]) => a - b)
  const width = beats * unit
  let count = 0
  for (const [name, notes] of channels) {
    notes.sort((a, b) => a.on - b.on)
    if (notes.some((n, index) => index > 0 && notes[index - 1].off > n.on)) continue
    let clock = 0,
      keyIndex = 0,
      fifths = 0
    const steps: Step[] = []
    function add(end: number, midi: number | null) {
      let tied = false
      while (end - clock > 1e-7) {
        if (++count > 10000 || steps.length >= 5000) throw Error('请分段导入 MIDI')
        const bar = Math.floor((clock + 1e-8) / width)
        while (keyIndex < keyChanges.length && keyChanges[keyIndex][0] <= clock + 1e-7)
          fifths = keyChanges[keyIndex++][1]
        const until = Math.min(end, (bar + 1) * width, keyChanges[keyIndex]?.[0] ?? Infinity)
        const next = midi !== null && until < end - 1e-7
        steps.push({
          bar: String(bar + 1),
          start: clock,
          length: until - clock,
          offset: Math.max(0, clock - bar * width),
          unit,
          beats,
          midi,
          fifths,
          name: midi === null ? '休止' : tied ? steps[steps.length - 1].name : pitchName(midi, fifths),
          tieIn: tied,
          tieOut: next,
          slur: '',
          clef: 'treble',
        })
        clock = until
        tied = next
      }
    }
    for (const e of notes) {
      add(e.on, null)
      add(e.off, e.note)
    }
    if (steps.length) parts.push({ name, steps, bpm })
  }
  if (!parts.length) throw Error('没有可用的单声部 MIDI 音轨。请分离和弦或鼓轨。')
  return parts
}
export function sheetFromPart(filename: string, parts: Part[], n: number): Sheet {
  const v = parts[n]
  return {
    id: crypto.randomUUID(),
    kind: 'sheet',
    time: Date.now(),
    name: filename + (parts.length > 1 ? ' · ' + v.name : ''),
    ...(v.tonicOctave === 5 ? { tonicOctave: 5 } : {}),
    category: '',
    star: false,
    marks: [],
    steps: v.steps,
    parts: parts.filter((_, i) => i !== n),
    bpm: v.bpm,
  }
}

export async function readScore(f: File) {
  if (!f.size || f.size > 2_000_000) throw Error('请选择不超过 2 MB 的谱面。')
  const data = new Uint8Array(await f.arrayBuffer())
  if (/\.midi?$/i.test(f.name)) return midiParts(data)
  let xml = ''
  try {
    xml = /\.mxl$/i.test(f.name) ? xmlFile(data) : strFromU8(data)
  } catch {
    throw Error('无法读取 MXL，请检查压缩谱及主谱文件。')
  }

  const tempo = Number(/<sound\b[^>]*\btempo=["']([\d.]+)["']/.exec(xml)?.[1])
  return separate(
    xml,
    f.name,
    Number.isFinite(tempo) ? Math.min(200, Math.max(30, Math.round(tempo))) : 80,
  )
}
// Select one physical route per sustained pitch, then minimize movement
// between runs. Rests and pitches without a reed split the path.
export function suggested(
  steps: Step[],
  topD: boolean,
  locks: Record<number, string> = {},
  habits: Record<number, string> = {},
  useFifthHole = false,
) {
  const result: (Reed | null)[] = Array(steps.length).fill(null)
  const byPitch = new Map<number, Reed[]>()
  const runs: { from: number; end: number; midi: number | null; all: Reed[]; lock?: Reed }[] = []
  for (let i = 0; i < steps.length;) {
    const midi = steps[i].midi
    if (midi !== null && !byPitch.has(midi)) {
      const reeds = scoreFingerings(midi, topD)
      // C practice fixes middle 1 to hole 5, even after a lower neighbouring
      // note. Keep all previous choices intact for original-key practice.
      byPitch.set(midi, useFifthHole && midi === 72 ? reeds.filter((r) => r.hole === 5) : reeds)
    }
    const all = midi === null ? [] : byPitch.get(midi)!
    // A lock can be stored on any fragment of a tie. The first valid one
    // wins, including when an older lock is invalid under the current tuning.
    let lock: Reed | undefined
    let end = i
    do {
      const key = locks[end]
      if (!lock && key) lock = all.find((r) => routeKey(r) === key)
      end++
    } while (
      end < steps.length &&
      steps[end].midi === midi &&
      (steps[end - 1].tieOut || steps[end].tieIn)
    )
    // Repeat the same fingering unless separate attacks were explicitly
    // locked to different reeds. Candidates share the per-pitch table above.
    const last = runs.at(-1)
    if (last && last.midi === midi && (!lock || !last.lock || last.lock === lock)) {
      last.end = end
      last.lock ??= lock
    } else runs.push({ from: i, end, midi, all, lock })
    i = end
  }
  const choices = runs.map(({ midi, all, lock }) => {
    if (midi === null) return []
    const preferred = lock ?? all.find((r) => routeKey(r) === habits[midi])
    return preferred ? [preferred] : all
  })
  let costs: number[] = []
  const previous: number[][] = []
  choices.forEach((group, i) => {
    previous.push([])
    costs = group.map((r, k) => {
      const paths = costs.map((v, j) => {
        const a = choices[i - 1][j]
        return (
          v +
          Math.abs(a.hole - r.hole) * 2 +
          Number(a.slide !== r.slide) +
          0.25 * Number(a.draw !== r.draw)
        )
      })
      const best = paths.length ? Math.min(...paths) : 0
      previous[i][k] = paths.indexOf(best)
      return best + 0.2 * Number(r.slide)
    })
    if (group.length && !choices[i + 1]?.length) {
      let k = costs.indexOf(Math.min(...costs))
      for (let n = i; n >= 0 && k >= 0; n--) {
        const { from, end } = runs[n]
        for (let j = from; j < end; j++) result[j] = { ...choices[n][k] }
        k = previous[n][k]
      }
    }
  })
  return result
}
export function routeKey(r: Reed) {
  return [r.hole, +r.draw, +r.slide].join('-')
}
export { numbered } from './notation'
