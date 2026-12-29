import type { NoteResult, ScoringPitch } from './follow'
import { validHarmonicaShift } from './harmonicaShift'
import type { Step } from './score'
import type { Sheet } from './scoreFiles'
import type { ScoreInstrument } from './scoreGuide'
import { validVocalSettings } from './vocalShift'

// A separate document keeps old, unversioned performance logs out of comparisons.
// Only an explicitly saved recording can be linked, and it can expire independently.
export type PracticeReview = ScoringPitch & {
  kind: 'practiceReview'
  id: string
  time: number
  sheet: string
  version: string
  instrument: ScoreInstrument
  mode: '标准跟谱' | '智能提速'
  left: number
  right: number
  bpm: number
  a4: number
  tolerance: number
  topD: boolean
  score: number
  notes: NoteResult[]
  tape?: string
}

// Use a stable order and numeric pitches. A rename, bookmark, reed preference
// or breath mark must not reset progress. The first part is always the active one.
function written(s: Step) {
  return [
    s.bar,
    s.start,
    s.offset,
    s.length,
    s.unit,
    s.beats,
    s.fifths,
    s.tempo,
    s.midi,
    s.chord,
    s.tieIn,
    s.tieOut,
    s.slur,
    s.tuplet,
    s.clef,
    s.lyric,
    s.fingering,
    s.harmony,
    s.dynamic,
    s.expression,
    s.ornament,
    s.grace,
  ]
}

export async function scoreVersion(sheet: Sheet): Promise<string> {
  const content = JSON.stringify([
    sheet.bpm,
    sheet.steps.map(written),
    (sheet.parts ?? []).map((p) => [p.name, p.bpm, p.steps.map(written)]),
  ])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}

const fields = new Set([
  'id',
  'kind',
  'time',
  'sheet',
  'version',
  'instrument',
  'mode',
  'left',
  'right',
  'bpm',
  'a4',
  'tolerance',
  'topD',
  'score',
  'notes',
  'tape',
  'register',
  'transpose',
  'harmonicaShift',
])
const noteFields = new Set(['index', 'score', 'issues', 'delay', 'cents', 'duration'])
const issues = new Set(['错音', '偏高', '偏低', '拖拍', '抢拍', '时值短', '时值长', '漏音', '多奏'])
const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 128
const score = (n: number) => Number.isInteger(n) && n >= 0 && n <= 100

function validNote(n: NoteResult, index: number) {
  if (
    !n ||
    n.index !== index ||
    !score(n.score) ||
    !Object.keys(n).every((k) => noteFields.has(k)) ||
    !Array.isArray(n.issues) ||
    !Number.isSafeInteger(n.duration) ||
    n.duration < 0
  )
    return false
  for (const issue of n.issues) if (!issues.has(issue)) return false
  // Rests and missed notes have no measurements. Extra attacks can appear
  // on either one, including multiple times on the same written event.
  if (n.cents === null || n.delay === null)
    return (
      n.cents === null &&
      n.delay === null &&
      n.duration === 0 &&
      n.issues.every((i) => i === '漏音' || i === '多奏')
    )
  return (
    Number.isSafeInteger(n.cents) &&
    Number.isSafeInteger(n.delay) &&
    n.duration > 0 &&
    !n.issues.includes('漏音')
  )
}

function validNotes({ notes, left, right }: PracticeReview) {
  if (!Array.isArray(notes) || notes.length !== right - left + 1) return false
  // Visit empty slots too. JSON storage would turn them into invalid nulls.
  for (let i = 0; i < notes.length; i++) if (!validNote(notes[i], left + i)) return false
  return true
}

export function validPracticeReview(value: unknown): value is PracticeReview {
  if (!value || typeof value !== 'object') return false
  const r = value as PracticeReview
  return (
    r.kind === 'practiceReview' &&
    Object.keys(r).every((k) => fields.has(k)) &&
    id(r.id) &&
    id(r.sheet) &&
    r.id !== r.sheet &&
    (r.tape === undefined || (id(r.tape) && r.tape !== r.id && r.tape !== r.sheet)) &&
    Number.isInteger(r.time) &&
    r.time >= 0 &&
    r.time <= 253402300799999 &&
    typeof r.version === 'string' &&
    /^[a-f0-9]{64}$/.test(r.version) &&
    ['harmonica', 'voice', 'piano', 'guitar'].includes(r.instrument) &&
    validVocalSettings(r) &&
    (r.harmonicaShift === undefined ||
      (r.instrument === 'harmonica' && validHarmonicaShift(r.harmonicaShift))) &&
    (r.mode === '标准跟谱' || r.mode === '智能提速') &&
    typeof r.topD === 'boolean' &&
    Number.isFinite(r.bpm) &&
    r.bpm >= 30 &&
    r.bpm <= 200 &&
    Number.isFinite(r.a4) &&
    r.a4 >= 400 &&
    r.a4 <= 480 &&
    Number.isFinite(r.tolerance) &&
    r.tolerance >= 1 &&
    r.tolerance <= 100 &&
    Number.isInteger(r.left) &&
    Number.isInteger(r.right) &&
    r.left >= 0 &&
    r.right >= r.left &&
    r.right < 5000 &&
    score(r.score) &&
    validNotes(r)
  )
}
