import { tr } from '../i18n'
import type { Step } from './score'
const signatures = [
  'C♭ / A♭m',
  'G♭ / E♭m',
  'D♭ / B♭m',
  'A♭ / Fm',
  'E♭ / Cm',
  'B♭ / Gm',
  'F / Dm',
  'C / Am',
  'G / Em',
  'D / Bm',
  'A / F♯m',
  'E / C♯m',
  'B / G♯m',
  'F♯ / D♯m',
  'C♯ / A♯m',
]
type Span = { left: number; right: number; bar: string }
export function inspect(steps: Step[]) {
  const signaturesFound: { left: number; bar: string; key: string; meter: string }[] = []
  const leaps: (Span & { interval: number })[] = []
  const motives = new Map<string, Span[]>()
  let notes = 0,
    rests = 0,
    high = -1,
    low = -1
  for (const [i, s] of steps.entries()) {
    const prior = steps[i - 1]
    if (!prior || prior.fifths !== s.fifths || prior.beats !== s.beats || prior.unit !== s.unit) {
      signaturesFound.push({
        left: i,
        bar: s.bar,
        key: s.fifths === undefined ? tr('analysis.noKeySignature') : signatures[7 + s.fifths],
        meter: (s.beats ?? 4) + '/' + 4 / s.unit,
      })
    }
    if (s.midi === null) {
      rests++
      continue
    }
    if (!s.tieIn) notes++
    if (high < 0 || s.midi > steps[high].midi!) high = i
    if (low < 0 || s.midi < steps[low].midi!) low = i
    if (prior?.midi != null && Math.abs(prior.midi - s.midi) >= 7)
      leaps.push({ left: i - 1, right: i, bar: s.bar, interval: Math.abs(prior.midi - s.midi) })
    const group = steps.slice(i, i + 4)
    if (group.length !== 4 || group.some((t) => t.midi === null || t.tieIn)) continue
    const pitch = s.midi
    const key = group.map((t) => [t.midi! - pitch, Math.round(t.length * 960)].join('/')).join(',')
    const match = motives.get(key) ?? []
    if (!match.length || match[match.length - 1].right < i)
      match.push({ left: i, right: i + 3, bar: s.bar })
    motives.set(key, match)
  }
  return {
    signatures: signaturesFound,
    notes,
    rests,
    leaps: leaps.sort((a, b) => b.interval - a.interval),
    high,
    low,
    motives: [...motives.values()]
      .filter((m) => m.length > 1)
      .sort((a, b) => Number(b[0].left === 0) - Number(a[0].left === 0) || b.length - a.length)
      .slice(0, 4),
  }
}
