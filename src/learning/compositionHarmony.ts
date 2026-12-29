import { tr } from '../i18n'
import { compositionLayout, type Melody, type Note } from './composition'
import { degreeName, pitchName } from './notation'
import { pitch, type Step } from './score'
import { validHarmony } from './scoreMarks'

export const harmonyKinds = [
  { suffix: '', label: '大三', intervals: [0, 4, 7] },
  { suffix: 'm', label: '小三', intervals: [0, 3, 7] },
  { suffix: '7', label: '属七', intervals: [0, 4, 7, 10] },
  { suffix: 'maj7', label: '大七', intervals: [0, 4, 7, 11] },
  { suffix: 'm7', label: '小七', intervals: [0, 3, 7, 10] },
]

export function harmonyRoots(fifths = 0) {
  return Array.from({ length: 12 }, (_, i) => pitchName(60 + i, fifths).slice(0, -1))
}

// Use the same spelling as a printed MusicXML symbol. Tertian chords need
// every other letter, e.g. the third of C♯ major must read E♯, not F.
export function harmonyCandidate(name?: string) {
  if (!name || !validHarmony(name)) return
  const root = name.slice(0, name[1] === '♯' || name[1] === '♭' ? 2 : 1)
  const suffix = name.slice(root.length)
  const kind = harmonyKinds.find((k) => k.suffix === suffix)
  if (!kind) return
  const alter = root[1] === '♭' ? -1 : root[1] === '♯' ? 1 : 0
  const base = 48 + (pitch(root[0], alter, 3).midi % 12)
  const midis = kind.intervals.map((n) => base + n)
  const letter = 'CDEFGAB'.indexOf(root[0])
  const tones = midis.map((n, i) => degreeName(n, 0, 1 + ((letter + 2 * i) % 7)).slice(0, -1))
  return { name, root, suffix, tones, midis }
}

export function hasHarmony(notes: readonly Note[]) {
  return notes.some((n) => n.harmony || n.tieMarks?.some((mark) => mark.harmony))
}

// A symbol belongs to a visible onset, even when that onset is the second
// fragment of one long event. Keep the offset relative to that event so the
// symbol follows it through insertions, transpositions and changes of meter.
export function markHarmony(
  music: Melody,
  stepIndex: number,
  name?: string,
  plan = compositionLayout(music),
): Melody {
  const { steps, first, origins } = plan
  const step = steps[stepIndex]
  if (!step) throw Error(tr('compositionHarmony.enterANoteOrRestFirst'))
  if (step.harmony === name) return music
  if (name !== undefined) {
    if (step.harmony && !harmonyCandidate(step.harmony))
      throw Error(tr('compositionHarmony.thisChordCanBeKeptBut'))
    if (!harmonyCandidate(name)) throw Error(tr('compositionHarmony.chooseASupportedChord'))
  }
  const index = origins[stepIndex]
  const notes = music.notes.slice()
  const note = { ...notes[index] }
  if (stepIndex === first[index]) {
    if (name === undefined) delete note.harmony
    else note.harmony = name
  } else {
    const tick = Math.round((step.start - steps[first[index]].start) * 960)
    const marks = (note.tieMarks ?? []).filter((mark) => mark.tick !== tick)
    if (name !== undefined || step.fingering !== undefined) {
      marks.push({ tick, fingering: step.fingering, harmony: name })
      marks.sort((a, b) => a.tick - b.tick)
    }
    if (marks.length) note.tieMarks = marks
    else delete note.tieMarks
  }
  notes[index] = note
  return { ...music, notes }
}

export type HarmonySpan = { begin: number; end: number; midis: number[] }

function startsBar(steps: readonly Step[], i: number) {
  return i === 0 || steps[i].bar !== steps[i - 1].bar || steps[i].offset <= steps[i - 1].offset
}

// Both times use quarter notes relative to the selected range. A written
// chord occupies its own time, but does not erase the current bar's symbol.
export function harmonySpans(
  steps: readonly Step[],
  left = 0,
  right = steps.length - 1,
): HarmonySpan[] {
  if (!steps[left] || !steps[right] || left > right) return []
  const startTick = Math.round(steps[left].start * 960)
  let first = left
  while (!steps[first].harmony && !startsBar(steps, first)) first--
  let midis: number[] | undefined
  let active: HarmonySpan | undefined
  const spans: HarmonySpan[] = []
  for (let i = first; i <= right; i++) {
    const s = steps[i]
    if (s.harmony || startsBar(steps, i)) {
      midis = harmonyCandidate(s.harmony)?.midis
      active = undefined
    }
    if (!midis || i < left || s.chord?.length) {
      active = undefined
      continue
    }
    const tick = Math.round(s.start * 960) - startTick
    const begin = tick / 960
    const end = (tick + Math.round(s.length * 960)) / 960
    if (active && active.end === begin) active.end = end
    else {
      active = { begin, end, midis }
      spans.push(active)
    }
  }
  return spans
}
