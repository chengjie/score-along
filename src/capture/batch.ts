import { tr } from '../i18n'
import { slot, layers, pack, unpack, type Entry } from './bank'
import { analyze, quiet } from './process'
import { harp, reference } from '../music'
export function parseSlot(name: string) {
  const m =
    /^(0?[1-9]|1[0-2])[-_](吹|吸|blow|draw)[-_](按|松|in|out)[-_](自然|轻柔|重音|normal|soft|accent)(?:[-_]\d+)?\.[a-z0-9]+$/i.exec(
      name.toLowerCase().replace('輕柔', '轻柔'),
    )
  if (!m) throw Error(tr('batch.unrecognizedFilename'))
  const reed = { hole: +m[1], draw: ['吸', 'draw'].includes(m[2]), slide: ['按', 'in'].includes(m[3]) }
  const layer = layers[['自然', '轻柔', '重音', 'normal', 'soft', 'accent'].indexOf(m[4]) % 3]
  return { reed, key: slot(reed, layer) }
}
export async function readReed(
  name: string,
  audio: Float32Array,
  rate: number,
  topD: boolean,
  a4: number,
) {
  const { reed, key } = parseSlot(name)
  if (audio.length > rate * 12) throw Error(tr('batch.label12SecondLimit'))
  const target = reference(harp(reed, topD), a4)
  // Files may be trimmed to the first attack. For those use a silent lead-in;
  // reject any sustained noise that fails pitch and clarity checks.
  const pad = new Float32Array(audio.length + Math.round(rate * quiet))
  pad.set(audio, pad.length - audio.length)
  const r = analyze(pad, rate, target)
  if (!r.take) throw Error(r.error)
  const entry = { ...r.take, key }
  await unpack(pack({ id: 'test', name: 'test', topD, slots: [key] }, [entry]))
  return entry
}
export function groupReeds(items: Entry[]) {
  const out = new Map<number, Entry>()
  for (const e of items) {
    const { key, ...t } = e
    const first = out.get(key)
    if (!first) out.set(key, { key, ...t, variations: [] })
    else if (first.variations!.length < 3) first.variations!.push(t)
    else throw Error(tr('batch.upToFourTakesForEach'))
  }
  return [...out.values()]
}

export type PendingReed = { name: string; entry: Entry }
export function reviewBatch(
  files: PendingReed[],
  existing: Map<number, number>,
  excluded: Set<number>,
) {
  const counts = new Map<number, number>()
  const accepted: Entry[] = []
  const conflicts: number[] = []
  for (const [i, file] of files.entries()) {
    if (excluded.has(i)) continue
    const { key } = file.entry
    const n = (counts.get(key) ?? existing.get(key) ?? 0) + 1
    counts.set(key, n)
    if (n > 4) conflicts.push(i)
    else accepted.push(file.entry)
  }
  return { entries: conflicts.length ? [] : groupReeds(accepted), conflicts, total: accepted.length }
}

// Keep the highest transposition gaps first, then step forward through the
// remainder. Never toggle between the first two priority reeds forever.
export function nextReed<T extends { i: number; filled: boolean; priority: boolean }>(
  cells: T[],
  current: number,
) {
  const missing = cells.filter((c) => !c.filled)
  const priority = missing.filter((c) => c.priority)
  const ordinary = missing.filter((c) => !c.priority)
  // The initial C4 is selected when the page opens.
  const ordered = [
    ...priority,
    ...ordinary.filter((c) => c.i !== 0),
    ...ordinary.filter((c) => c.i === 0),
  ]
  const at = ordered.findIndex((c) => c.i === current)
  if (!ordered.length || (at !== -1 && ordered.length === 1)) return undefined
  return ordered[(at + 1) % ordered.length]
}
