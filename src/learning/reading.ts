import type { ScoreInstrument } from './scoreGuide'

export const readingKey = 'studio.score.reading.v1'
export const zoomLevels = [80, 90, 100, 110, 120, 135, 150, 175, 200]

const defaults = {
  harmonica: [false, true, true],
  voice: [false, true, true],
  piano: [true, false, true],
  guitar: [true, false, true],
}
function settings(raw: string | null) {
  try {
    const data = JSON.parse(raw ?? 'null')
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {
    /* An invalid preference should not block the score. */
  }
  return {}
}

export function readInstrument(raw: string | null): ScoreInstrument {
  const i = settings(raw).instrument
  return typeof i === 'string' && Object.hasOwn(defaults, i) ? (i as ScoreInstrument) : 'harmonica'
}
export function storeInstrument(raw: string | null, instrument: ScoreInstrument) {
  return JSON.stringify({ ...settings(raw), instrument })
}

// Keep the old top-level settings for harmonica. Other instruments take
// independent profiles so a reader's choice need not follow a voice change.
export function readDisplay(raw: string | null, instrument?: ScoreInstrument) {
  const root = settings(raw)
  const data = instrument && instrument !== 'harmonica' ? root[instrument] : root
  const fallback = instrument ? defaults[instrument] : [true, true]
  // Two-layer harmonica profiles predate the tab switch. Preserve both
  // notation choices and enable the new layer until explicitly turned off.
  const saved = data?.lines
  const selected =
    Array.isArray(saved) &&
    (saved.length === 3 || (saved.length === 2 && (!instrument || instrument === 'harmonica'))) &&
    saved.every((v) => typeof v === 'boolean')
      ? saved.slice(0, fallback.length)
      : []
  const lines: boolean[] = selected.some(Boolean) ? selected : fallback.slice()
  if (instrument === 'harmonica' && lines.length === 2) lines.push(true)
  return { zoom: zoomLevels.includes(data?.zoom) ? Number(data.zoom) : 100, lines }
}

export function readLyrics(raw: string | null) {
  return settings(raw).voice?.lyrics !== false
}
// The mini instrument is separate from the notation layers. Keep the original
// piano preference and the top-level harmonica profile in existing libraries.
export function readMiniGuides(raw: string | null) {
  const root = settings(raw)
  return {
    piano: root.piano?.keyboard !== false,
    guitar: root.guitar?.fretboard !== false,
    harmonica: root.miniHarmonica !== false,
  }
}
export function storeMiniGuide(
  raw: string | null,
  instrument: Exclude<ScoreInstrument, 'voice'>,
  visible: boolean,
) {
  const root = settings(raw)
  if (instrument === 'harmonica') root.miniHarmonica = visible
  else if (instrument === 'guitar') root.guitar = { ...root.guitar, fretboard: visible }
  else root.piano = { ...root.piano, keyboard: visible }
  return JSON.stringify(root)
}

export function storeDisplay(
  raw: string | null,
  instrument: ScoreInstrument,
  data: ReturnType<typeof readDisplay>,
  lyrics: boolean,
) {
  const root = settings(raw)
  if (instrument === 'harmonica') Object.assign(root, data)
  else if (instrument === 'voice') root.voice = { ...data, lyrics }
  else root[instrument] = { ...root[instrument], ...data }
  return JSON.stringify(root)
}

export type LineBox = { top: number; bottom: number }

// First true index of a monotone predicate, or length. Index-based so a
// live HTMLCollection doesn't have to be copied on every scroll event.
export function firstIndex(length: number, matches: (index: number) => boolean) {
  let low = 0
  let high = length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (matches(mid)) high = mid
    else low = mid + 1
  }
  return low
}

export function rowForNote(rows: readonly { start: number; end: number }[], note: number) {
  const i = firstIndex(rows.length, (i) => rows[i].end >= note)
  return rows[i]?.start <= note ? i : -1
}

function firstVisibleLine(boxes: LineBox[], top: number) {
  return firstIndex(boxes.length, (i) => boxes[i].bottom > top + 1)
}

// Keep partially visible lines mounted, but don't count a sliver of less
// than 18 px as a readable line in the toolbar or as the scroll anchor.
export function visibleLines(boxes: LineBox[], top: number, height: number) {
  const bottom = top + height
  const first = Math.min(firstVisibleLine(boxes, top), Math.max(0, boxes.length - 1))
  const last = Math.max(first, firstIndex(boxes.length, (i) => boxes[i].top >= bottom - 1) - 1)
  const start = first < last && boxes[first].bottom - top < 18 ? first + 1 : first
  const end = last > start && bottom - boxes[last].top < 18 ? last - 1 : last
  return { first, last, start, end }
}

// A short final page cannot be aligned to the top of its first system.
function bounded(boxes: LineBox[], scroll: number, height: number) {
  return Math.max(0, Math.min(scroll, boxes[boxes.length - 1].bottom - height))
}

// Hold the paper still while this line and the next fit. When they no longer
// do, advance by whole lines, keeping the previous line too if space permits.
export function readingOffset(boxes: LineBox[], active: number, scroll: number, height: number) {
  const row = boxes[active]
  if (!row || height <= 0) return scroll
  const top = bounded(boxes, scroll, height)
  const next = boxes[active + 1]
  const bottom = next && next.bottom - row.top <= height ? next.bottom : row.bottom
  if (row.top >= top - 1 && bottom <= top + height + 1) return top
  const prior = boxes[active - 1]
  const keepPrior = row.top >= top && prior && bottom - prior.top <= height
  return bounded(boxes, keepPrior ? prior.top : row.top, height)
}

export function pageOffset(boxes: LineBox[], scroll: number, height: number, direction: -1 | 1) {
  if (!boxes.length) return 0
  if (height <= 0) return scroll
  const top = bounded(boxes, scroll, height)
  const edge = top + height * direction
  let index = firstVisibleLine(boxes, top)
  if (index === boxes.length) return bounded(boxes, edge, height)

  // Keep one complete line as a landmark. A zoomed line can be taller
  // than the viewport, so neither direction may skip more than a screen.
  if (direction > 0) {
    index++
    while (index + 1 < boxes.length && boxes[index + 1].bottom <= edge + 1) index++
    return bounded(boxes, Math.min(edge, boxes[index]?.top ?? edge), height)
  }
  const row = boxes[index]
  if (row.top >= top - 1) {
    index--
    while (index > 0 && row.bottom - boxes[index - 1].top <= height + 1) index--
  }
  return Math.max(edge, boxes[index]?.top ?? 0)
}
