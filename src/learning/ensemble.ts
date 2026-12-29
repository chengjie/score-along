import { tr, uiLabel } from '../i18n'
import type { Sheet } from './scoreFiles'
import { positions, type Tuning } from './instruments'
import { label } from '../music'
export function chordName(keys: number[]) {
  const set = [...new Set(keys.map((n) => n % 12))]
  const forms: [number[], string][] = [
    [[0, 4, 7], '大三'],
    [[0, 3, 7], '小三'],
    [[0, 3, 6], '减三'],
    [[0, 4, 8], '增三'],
    [[0, 4, 7, 10], '属七'],
    [[0, 4, 7, 11], '大七'],
    [[0, 3, 7, 10], '小七'],
  ]
  for (const root of set)
    for (const [form, name] of forms) {
      if (form.length === set.length && form.every((n) => set.includes((root + n) % 12))) {
        const inv = form.indexOf((Math.min(...keys) - root + 120) % 12)
        return tr('ensemble.chordName', {
          root: label(root + 60, false),
          quality: uiLabel(name),
          inversion: uiLabel(['原位', '第一转位', '第二转位', '第三转位'][inv]),
        })
      }
    }
  return ''
}
export function keyboardEvents(s: Sheet, all: boolean) {
  const map = new Map<number, Set<number>>()
  for (const lane of [s, ...(all ? (s.parts ?? []) : [])])
    for (const n of lane.steps) {
      if (n.midi === null || n.tieIn) continue
      const tick = Math.round(n.start * 960)
      const set = map.get(tick) ?? new Set<number>()
      for (const midi of [n.midi, ...(n.chord ?? [])]) set.add(midi)
      map.set(tick, set)
    }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([t, set]) => ({ start: t / 960, notes: [...set].sort((a, b) => a - b) }))
}
export function guitarTab(s: Sheet, tuning: Tuning, shift: number) {
  const frets = positions(tuning)
  let last = 0
  return s.steps.map((n) => {
    if (n.midi === null) return []
    const group: ReturnType<typeof positions> = []
    for (const note of [n.midi, ...(n.chord ?? [])].sort((a, b) => b - a)) {
      const best = frets
        .filter((f) => f.midi === note + shift && !group.some((p) => f.string === p.string))
        .sort((a, b) => Math.abs(a.fret - last) - Math.abs(b.fret - last))[0]
      if (!best) return null
      group.push(best)
    }
    last = group[0].fret
    return group
  })
}
