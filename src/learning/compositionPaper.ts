import { paperRows } from './paperRows'
import { pitch, type Step } from './score'
import type { ScoreSpan } from './useScoreSelection'

// The visible fragments of a tied note belong to the same attack, including
// when the selection was made from the measure label on a later row.
export function completeTies(steps: Step[], { left, right }: ScoreSpan) {
  if (!steps[left] || !steps[right] || right < left) return
  while (left > 0 && steps[left].tieIn) left--
  while (right + 1 < steps.length && steps[right].tieOut) right++
  return { left, right }
}

type Column = { x: number; top: number; pad: number; numbers: number }

// Keep the chord strip outside the real note targets and the pitch grid.
// The same measured symbol width is used in the editor and on printed scores.
export const harmonyLane = 26
export function harmonyPosition(
  column: Pick<Column, 'x' | 'top'> & { size?: number; markScale?: number },
) {
  const width = column.size ?? 56
  const scale = column.markScale ?? Math.min(1, width / 56)
  return {
    left: column.x + 'px',
    top: column.top - harmonyLane + 'px',
    minWidth: Math.min(width, 30) + 'px',
    transform: 'translateX(-50%) scaleX(' + scale + ')',
  }
}

// Draw one continuous strip per system. Engraved note spacing varies with the
// clef, key, text and rhythm, so both boundaries use the actual column centres.
export function selectionStrip(columns: Column[], start: number, width: number, span?: ScoreSpan) {
  if (!span || span.right < start || span.left >= start + columns.length || !columns.length) return
  const first = span.left >= start
  const last = span.right < start + columns.length
  const i = Math.max(0, span.left - start)
  const j = Math.min(columns.length - 1, span.right - start)
  const a = columns[i],
    b = columns[j]
  const x = first ? Math.max(1, a.x - 20, ((columns[i - 1]?.x ?? 0) + a.x) / 2) : 1
  const end = last ? Math.min(width - 1, b.x + 20, ((columns[j + 1]?.x ?? width) + b.x) / 2) : width - 1
  return {
    class: { first, last },
    style: {
      left: x + 'px',
      top: a.top + 'px',
      width: end - x + 'px',
      height: a.pad + a.numbers + 'px',
    },
  }
}

// Only this disposable engraving contains spacer columns. A partial beat must
// occupy just its remaining time so the next full beat stays on the grid.
export function compositionRows(
  steps: Step[],
  beats: number,
  fifths: number,
  width: number,
  lines: readonly boolean[],
  minimumRows: number,
  gap = 0,
) {
  const last = steps.at(-1)
  const end = last ? Math.round((last.start + last.length) * 960) / 960 : 0
  const target = Math.round((end + gap) * 960) / 960
  const score = steps.slice()
  // Leave space for the insertion caret even after the last beat of a system.
  const bars = Math.max(minimumRows, Math.floor(target / (beats * 4)) + 1) * 4
  let insertion = steps.length
  for (let start = end; start < bars * beats; start = Math.floor(start) + 1) {
    if (start === target) insertion = score.length
    score.push({
      start,
      length: Math.floor(start) + 1 - start,
      bar: String(1 + Math.floor(start / beats)),
      offset: start % beats,
      beats,
      unit: 1,
      fifths,
      clef: last?.clef,
      midi: null,
      name: '',
      tieIn: false,
      tieOut: false,
      slur: '',
    })
  }
  // Reflow four measures at a time. Entering a new phrase must not move
  // earlier phrases to different rows. Dense measures can still wrap.
  const layout = []
  let first = 0
  for (let i = 1; i <= score.length; i++) {
    if (i < score.length && score[i].start % (4 * beats)) continue
    for (const row of paperRows(score.slice(first, i), width, lines))
      layout.push({ start: first + row.start, end: first + row.end })
    first = i
  }
  const lastRow = layout.findIndex((row) => row.end >= insertion)
  const rows = layout.slice(0, Math.max(minimumRows, lastRow + 1)).map(({ start, end }) => ({
    start,
    end,
    steps: score.slice(start, end + 1),
  }))
  return { rows, score, end, insertion }
}

export type StaffGrid = { bottom: number; spacing: number }

// Y coordinates are relative to the actual engraved column, before CSS zoom.
// The bottom line is E4 in treble clef. Each line or space moves one letter.
export function compositionPitch(
  y: number,
  grid: StaffGrid,
  fifths: number,
  clef: Step['clef'] = 'treble',
) {
  if (!grid.spacing) return
  const line = Math.round(((grid.bottom - y) * 2) / grid.spacing)
  if (line < -4 || line > 12) return
  const degree = { treble: 30, bass: 18, alto: 24, tenor: 22 }[clef] + line
  const letter = 'CDEFGAB'[degree % 7]
  const signature = (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths))
  const note = pitch(letter, signature.includes(letter) ? Math.sign(fifths) : 0, Math.floor(degree / 7))
  const ledger = []
  for (let n = 2; n <= Math.abs(line - 4) - 4; n += 2)
    ledger.push(((line - (line < 0 ? -n : 8 + n)) * grid.spacing) / 2)
  return { ...note, y: grid.bottom - (line * grid.spacing) / 2, ledger }
}
