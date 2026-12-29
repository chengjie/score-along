import { tr } from '../i18n'
import { pitch, writtenPitch, type Step } from './score'
import type { ScoreInstrument } from './scoreGuide'
import { midiToNoteLabel } from '../utils/noteUtils'

// The unmarked tonic is always written in octave 4. Octave 5 is accepted
// only as a fallback for legacy data that cannot be lowered losslessly.
export function harmonicaOffset(instrument?: ScoreInstrument, tonicOctave: 4 | 5 = 4): 0 | 12 {
  return instrument === 'harmonica' && tonicOctave === 4 ? 12 : 0
}

// An octave change preserves accidentals, including explicit naturals.
export function performanceName(name: string, offset: number) {
  return name.replace(/-?\d+$/, (n) => String(Number(n) + offset / 12))
}

// Preserve explicit accidentals for octave changes. For other intervals the
// new spelling depends on the transposed key, even when the score modulates.
export function soundingName(midi: number, name: string, offset: number, fifths = 0) {
  if (offset % 12 === 0) return performanceName(name, offset)
  const actual = midi + offset
  if (actual < 0 || actual > 127) return midiToNoteLabel(actual).label
  return pitchName(actual, keyFor(fifths * 7 + offset))
}

// Keep out-of-range pitches visible to fingering and scoring checks.
export function performanceSteps(steps: Step[], offset: number): Step[] {
  if (!offset) return steps
  return steps.map((s) =>
    s.midi === null && s.grace === undefined && !s.chord?.length
      ? s
      : {
          ...s,
          midi: s.midi === null ? null : s.midi + offset,
          name: s.midi === null ? s.name : soundingName(s.midi, s.name, offset, s.fifths),
          ...(s.chord && { chord: s.chord.map((m) => m + offset) }),
          ...(s.chordNames && {
            chordNames: s.chordNames.map((n, i) => {
              const midi = s.chord?.[i]
              return midi === undefined ? n : soundingName(midi, n, offset, s.fifths)
            }),
          }),
          ...(s.grace !== undefined && { grace: s.grace + offset }),
        },
  )
}

// Major key for 1 (relative major for minor scores).
export const signature = [
  'Cb',
  'Gb',
  'Db',
  'Ab',
  'Eb',
  'Bb',
  'F',
  'C',
  'G',
  'D',
  'A',
  'E',
  'B',
  'F#',
  'C#',
]
const letters = 'CDEFGAB'
const natural = [0, 2, 4, 5, 7, 9, 11]
const mod = (n: number, d: number) => ((n % d) + d) % d
export const keyFor = (root: number) => [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][mod(root, 12)]
function alteration(letter: string, fifths: number) {
  return (fifths < 0 ? 'BEADGCF' : 'FCGDAEB').slice(0, Math.abs(fifths)).includes(letter)
    ? Math.sign(fifths)
    : 0
}
function tonicIndex(fifths: number) {
  return letters.indexOf((signature[7 + fifths] ?? 'C')[0])
}

// The octave belongs to the tonic's written letter. C♭4 is MIDI 59, not 71.
export function writtenTonic(fifths = 0, octave: 4 | 5 = 4) {
  const i = tonicIndex(fifths)
  return pitch(letters[i], alteration(letters[i], fifths), octave)
}

// Only choose an enharmonic spelling for unspelled input. A supplied
// MusicXML spelling is authoritative if it agrees with the sounding MIDI.
export function pitchName(midi: number, fifths = 0) {
  const pc = mod(midi, 12)
  let index = natural.findIndex((n, i) => mod(n + alteration(letters[i], fifths), 12) === pc)
  if (index < 0) index = letters.indexOf((fifths < 0 ? 'CDDEEFGGAABB' : 'CCDDEFFGGAAB')[pc])
  const alter = mod(pc - natural[index] + 6, 12) - 6
  return pitch(letters[index], alter, (midi - natural[index] - alter) / 12 - 1).name
}

export function degreeName(midi: number, fifths: number, degree: number) {
  const index = (tonicIndex(fifths) + degree - 1) % 7
  const alter = mod(midi - natural[index] + 6, 12) - 6
  return pitch(letters[index], alter, (midi - natural[index] - alter) / 12 - 1).name
}

type Tone = { digit: string; accidental: string; oct: number }
function tone(midi: number, name: string | undefined, fifths: number, tonicOctave: number): Tone {
  const p = writtenPitch(midi, name ?? pitchName(midi, fifths))
  const distance = letters.indexOf(p.step) - tonicIndex(fifths)
  const delta = p.alter - alteration(p.step, fifths)
  return {
    digit: String(1 + mod(distance, 7)),
    accidental: (delta < 0 ? '♭' : '♯').repeat(Math.abs(delta)),
    oct: p.octave - tonicOctave + Math.floor(distance / 7),
  }
}

export function numbered(s: Step, tonicOctave = 4) {
  if (s.midi === null) return { text: '0', oct: 0 }
  const { digit, accidental, oct } = tone(s.midi, s.name, s.fifths ?? 0, tonicOctave)
  return { text: accidental + digit, oct }
}

// Lengths are in quarter notes everywhere, independent of the denominator.
// Apply the 3:2 ratio only to the written value, never to the playback time.
const values = [1, 2, 4, 8, 16, 32, 64, 128].flatMap((base) =>
  [0, 1, 2].map((dots) => ({ base, dots, length: (4 / base) * (2 - 1 / 2 ** dots) })),
)
function writtenQuarters(s: Step, length = s.length) {
  return length * (s.tuplet === 3 ? 1.5 : 1)
}
export function duration(s: Step) {
  const value = writtenQuarters(s)
  const best = values.reduce((a, b) =>
    Math.abs(a.length - value) <= Math.abs(b.length - value) ? a : b,
  )
  return { base: best.base, dots: best.dots, quantized: Math.abs(value - best.length) > 0.0001 }
}

export function fullRest(s: Step) {
  return (
    s.midi === null &&
    s.tuplet !== 3 &&
    s.offset === 0 &&
    Math.abs(s.length - (s.beats ?? 4) * s.unit) < 1e-7
  )
}

// Keep common non-binary values such as 1/3 readable without implying
// that the timing engine rounded a MIDI event to the displayed glyph.
export function writtenLength(length: number) {
  for (const denominator of [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 480, 960]) {
    const units = Math.round(length * denominator)
    if (Math.abs(units - length * denominator) < 1e-7 && units > 0) {
      if (Number(length.toFixed(3)) === length) return String(length)
      return units + '/' + denominator
    }
  }
  return '≈' + length.toPrecision(4)
}

function extensionCount(s: Step) {
  const value = writtenQuarters(s)
  const whole = Math.round(value)
  return whole >= 2 && whole <= 8 && Math.abs(whole - value) < 0.0001 ? whole - 1 : 0
}

// Index the digit (0) and its dashes from the written onset, not the bar's
// metronome pulses. The cursor can remain on the last note at the exact end.
export function heldQuarter(s: Step, position: number) {
  if (s.midi === null) return
  const extra = extensionCount(s)
  if (!extra) return
  const elapsed = Math.max(0, position - s.start + 1e-9)
  return Math.min(extra, Math.floor(writtenQuarters(s, elapsed)))
}

export function figureRhythm(s: Step) {
  const extra = extensionCount(s)
  if (extra) return { bars: 0, dots: 0, extra, override: '' }
  const { base, dots, quantized } = duration(s)
  if (quantized || base < 4)
    return { bars: 0, dots: 0, extra: 0, override: writtenLength(s.length) + '♩' }
  return { bars: Math.log2(base / 4), dots, extra: 0, override: '' }
}

export function figuresFor(steps: Step[], start = 0, count = steps.length - start, tonicOctave = 4) {
  let first = start
  while (first > 0 && steps[first].offset > 0 && steps[first - 1].offset < steps[first].offset) first--
  const state = new Set<string>()
  const rows = []
  for (let i = first; i < start + count; i++) {
    const s = steps[i]
    if (!i || !s.offset || s.offset <= steps[i - 1].offset || s.fifths !== steps[i - 1].fifths)
      state.clear()
    const pitches =
      s.midi === null
        ? []
        : [
            { midi: s.midi, name: s.name },
            ...(s.chord ?? []).map((midi, j) => ({ midi, name: s.chordNames?.[j] })),
          ]
    const tones = pitches
      .sort((a, b) => b.midi - a.midi)
      .map(({ midi, name }) => {
        const t = tone(midi, name, s.fifths ?? 0, tonicOctave)
        const key = t.digit + '/' + t.oct
        if (t.accidental) state.add(key)
        else if (state.delete(key)) t.accidental = '♮'
        return t
      })
    if (i < start) continue
    if (!tones.length) tones.push({ digit: '0', accidental: '', oct: 0 })
    const rhythm = figureRhythm(s)
    const bottom = tones[tones.length - 1]
    const above =
      tones.slice(0, -1).reduce((n, t) => n + 22 + 5 * Math.abs(t.oct), 0) +
      Math.max(9, bottom.oct * 5 + 1)
    const below = Math.max(14, 3 * rhythm.bars + 5 * Math.max(0, -bottom.oct) + 2)
    rows.push({ tones, ...rhythm, above, below })
  }
  return rows
}

export function describeFigure(figure: ReturnType<typeof figuresFor>[number]) {
  return figure.tones
    .map(
      ({ oct, digit, accidental }) =>
        (oct ? tr(oct > 0 ? 'staffView.higher' : 'staffView.lower', { count: Math.abs(oct) }) : '') +
        accidental +
        digit,
    )
    .join(tr('staffView.listSeparator'))
}
