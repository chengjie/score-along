import { readLoopPrefs } from './scoreModes'
import type { Step } from './score'
import type { Mark, Sheet } from './scoreFiles'

export type Checkpoint = Omit<Mark, 'name' | 'memo' | 'difficult'> & { id: string; position: number }

export function readCheckpoint(source: string | Checkpoint | null, sheets: Sheet[]) {
  try {
    const m = typeof source === 'string' ? JSON.parse(source) : source
    const data = sheets.find((s) => s.id === m?.id)
    if (
      !data ||
      !Number.isInteger(m.left) ||
      !Number.isInteger(m.right) ||
      m.left < 0 ||
      m.left > m.right ||
      m.right >= data.steps.length ||
      !Number.isFinite(m.bpm) ||
      m.bpm < 30 ||
      m.bpm > 200 ||
      typeof m.loop !== 'boolean'
    )
      return
    // Pre-cursor versions only saved a range.
    const position =
      Number.isInteger(m.position) && m.position >= m.left && m.position <= m.right
        ? m.position
        : m.left
    const mark: Checkpoint = {
      id: data.id,
      left: m.left,
      right: m.right,
      bpm: m.bpm,
      loop: m.loop,
      ...(m.repeatCount !== undefined || m.restSeconds !== undefined ? readLoopPrefs(m) : {}),
      position,
    }
    return { data, mark }
  } catch {
    return
  }
}

// MusicXML bar labels may repeat or include pickup measures. Use the beat
// offset to locate actual measure boundaries instead of parsing the labels.
export function barAt(
  steps: Step[],
  index: number,
  delta: -1 | 0 | 1 = 0,
): { left: number; right: number } | undefined {
  if (!steps[index]) return
  let left = index
  while (left > 0 && steps[left].offset !== 0) left--
  let right = index
  while (right + 1 < steps.length && steps[right + 1].offset !== 0) right++
  if (delta === -1) return barAt(steps, left - 1)
  if (delta === 1) return barAt(steps, right + 1)
  return { left, right }
}
