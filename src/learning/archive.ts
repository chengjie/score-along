import { tr } from '../i18n'
import { focusNames } from './instrumentNames'
import { validHarmonicaShift } from './harmonicaShift'
import { validVocalSettings } from './vocalShift'
import {
  type SongSetup,
  validSongSetup,
  validVocalResult,
  lastVocalSong,
  vocalMinutes,
} from './vocalSession'
import { invoke } from '@tauri-apps/api/core'
import { list, mergeItems } from './shelf'
import { listBanks, exportBank, mergeBanks } from '../capture/library'
import { unpack } from '../capture/bank'
import type { Tape } from './tape'
import { validSongTake } from './songHistory'
import { validIntroduction, type Sheet } from './scoreFiles'
import { validEarReview, type EarReview } from './earReview'
import { validPracticeReview, type PracticeReview } from './practiceReview'
import { normalizeArchive } from './registerMigration'
import { loopCounts, restTimes } from './scoreModes'
import { validHarmony, validFinger } from './scoreMarks'
import type { NewLog } from './path'
import { rhythmKey } from './scorePlayback'
import { validRhythmTake } from './rhythm'
import { readingKey } from './reading'
import { earTypes, singing, scales } from './musicianship'
import type { Attempt } from './session'
import type { Preferences } from './preferences'

const keys = [
  'studio.vocal.live',
  'studio.listening.notes',
  'studio.theme',
  'studio.experience',
  'studio.echo.cards',
  'studio.routes.true',
  'studio.routes.false',
  'studio.rhythm.resume',
  'studio.score.resume',
  readingKey,
  rhythmKey,
  lastVocalSong,
  vocalMinutes,
  'studio.aim',
  'studio.planMinutes',
  'studio.goalText',
  'studio.goalSheet',
  'studio.deadline',
  'studio.goalTempo',
  'studio.harpBank.v1',
  'studio.topic',
  'studio.focus',
  'studio.target.0',
  'studio.target.1',
  'studio.target.2',
  'studio.harp.system',
  'studio.harp.training.v1',
  'studio.classroom.v1',
  'studio.daily',
  'studio.lastTask.v1',
  'studio.harp.round.v1',
  'studio.lastPage',
  'studio.instrument.v1',
  'studio.computerKeys',
  'studio.atlas.v1',
  'studio.lab.v1',
  'studio.todayTab',
]
export const maxArchive = 256 * 1024 * 1024
export type ArchiveItem = NewLog | Sheet | Tape | SongSetup | PracticeReview | EarReview
type Contents = {
  core: { version: 1; preferences: Preferences; attempts: Attempt[] }
  local: Record<string, string>
  items: ArchiveItem[]
  banks: { id: string; source: string }[]
}
function requireValid(test: unknown): asserts test {
  if (!test) throw Error(tr('archive.invalidBackupData'))
}
const int = (x: number, max: number) => Number.isInteger(x) && x >= 0 && x <= max
const text = (s: string) => typeof s === 'string'
const validId = (s: string) => text(s) && s.length > 0 && s.length <= 128
const score = (n: number) => int(n, 100)
type ValidateLegacy = typeof import('./legacyAssessment').validAssessment
function valid(r: ArchiveItem, validateLegacy?: ValidateLegacy): boolean {
  if (r.kind === 'earReview') return validEarReview(r)
  // Reviews refer to their original score version. A later revision can
  // legitimately have fewer notes, or a saved tape may have expired.
  if (r.kind === 'practiceReview') return validPracticeReview(r)
  if (!int(r.time, 253402300799999)) return false
  // A derived setup key can be three characters longer than its sheet ID.
  if (r.kind === 'vocalSetup') return validSongSetup(r) && r.id === 'vs-' + r.sheet
  if (!validId(r.id)) return false
  if (r.kind === 'tape')
    return (
      (r.song === undefined ||
        (validSongTake(r.song) && typeof r.song.id === 'string' && /^[a-f0-9]{64}$/.test(r.song.id))) &&
      (r.reviewId === undefined || validId(r.reviewId)) &&
      (r.harmonicaShift === undefined || validHarmonicaShift(r.harmonicaShift)) &&
      text(r.title) &&
      text(r.note) &&
      text(r.audio) &&
      r.audio.length <= 35280000 &&
      r.audio.length > 0 &&
      atob(r.audio).length % 2 === 0 &&
      r.start >= 0 &&
      Number.isFinite(r.start) &&
      Number.isFinite(r.expires) &&
      Number.isFinite(r.bpm) &&
      r.bpm >= 30 &&
      r.bpm <= 200
    )
  if (r.kind === 'activity')
    return (
      text(r.name) &&
      text(r.detail) &&
      text(r.target) &&
      (r.rhythm === undefined ||
        (r.target === 'rhythm' &&
          r.instrument === 'theory' &&
          validRhythmTake(r.rhythm, r.name, r.score))) &&
      (r.target === 'vocal'
        ? r.instrument === 'voice' && !!r.vocal && validVocalResult(r.vocal)
        : r.vocal === undefined) &&
      /^(vocal|rhythm|score|harpskills|piano|guitar|practical|journal|echo:([0-9]|1[0-2])|expression:[0-9]|listen:[0-5]|course:([0-9]|[12][0-9]|3[01]))$/.test(
        r.target,
      ) &&
      Object.hasOwn(focusNames, r.instrument) &&
      Number.isFinite(r.duration) &&
      (r.score === null || score(r.score))
    )
  if (r.kind === 'sheet') {
    const n = r.steps.length
    return (
      Array.isArray(r.steps) &&
      n > 0 &&
      n <= 5000 &&
      text(r.name) &&
      text(r.category) &&
      validIntroduction(r.introduction) &&
      (r.tonicOctave === undefined || r.tonicOctave === 4 || r.tonicOctave === 5) &&
      (r.tags === undefined || (Array.isArray(r.tags) && r.tags.every(text))) &&
      (r.parts === undefined ||
        (Array.isArray(r.parts) &&
          r.parts.length < 16 &&
          r.parts.every((part) =>
            valid({
              ...r,
              name: part.name,
              parts: undefined,
              steps: part.steps,
              bpm: part.bpm,
              marks: [],
              breaths: [],
              locks: {},
            }),
          ))) &&
      (r.breaths === undefined ||
        (Array.isArray(r.breaths) && r.breaths.every((i) => int(i, n - 1)))) &&
      (r.locks === undefined || (r.locks && Object.values(r.locks).every(text))) &&
      typeof r.star === 'boolean' &&
      r.bpm >= 30 &&
      r.bpm <= 200 &&
      r.steps.every(
        (s) =>
          (s.chord === undefined ||
            (Array.isArray(s.chord) && s.chord.length < 12 && s.chord.every((x) => int(x, 127)))) &&
          (s.chordNames === undefined ||
            (Array.isArray(s.chordNames) &&
              s.chordNames.length === s.chord?.length &&
              s.chordNames.every(text))) &&
          (s.fingering === undefined || (s.midi !== null && validFinger(s.fingering))) &&
          (s.harmony === undefined || validHarmony(s.harmony)) &&
          [s.lyric, s.expression, s.dynamic, s.ornament].every((x) => x === undefined || text(x)) &&
          (s.grace === undefined || int(s.grace, 127)) &&
          (s.tempo === undefined || Number.isFinite(s.tempo)) &&
          text(s.bar) &&
          text(s.name) &&
          Number.isFinite(s.start) &&
          s.start >= 0 &&
          Number.isFinite(s.offset) &&
          Number.isFinite(s.unit) &&
          s.unit > 0 &&
          Number.isFinite(s.length) &&
          s.length > 0 &&
          s.length <= 256 &&
          (s.midi === null || int(s.midi, 127)),
      ) &&
      Array.isArray(r.marks) &&
      r.marks.every(
        (m) =>
          text(m.name) &&
          (m.memo === undefined || (text(m.memo) && m.memo.length <= 180)) &&
          (m.difficult === undefined || typeof m.difficult === 'boolean') &&
          int(m.left, n - 1) &&
          int(m.right, n - 1) &&
          m.left <= m.right &&
          m.bpm >= 30 &&
          m.bpm <= 200 &&
          typeof m.loop === 'boolean' &&
          (m.repeatCount === undefined || loopCounts.includes(m.repeatCount)) &&
          (m.restSeconds === undefined || restTimes.includes(m.restSeconds)),
      )
    )
  }
  if (!Number.isFinite(r.duration) || r.duration < 0) return false
  if (r.kind === 'study' || r.kind === 'exam') return validateLegacy?.(r) ?? false
  if (r.kind === 'singing')
    return (
      (r.score === null || score(r.score)) &&
      (r.comfortable == null ||
        (Array.isArray(r.comfortable) &&
          r.comfortable.length === 2 &&
          r.comfortable.every((v) => int(v, 98) && v >= 36))) &&
      (r.onsetCents == null || Number.isFinite(r.onsetCents)) &&
      int(r.mode, singing.length - 1) &&
      int(r.scale, scales.length - 1) &&
      Array.isArray(r.hits) &&
      r.hits.every(Number.isFinite) &&
      [r.low, r.high, r.onset, r.voiced, r.spread, r.levelSpread, r.root].every(Number.isFinite) &&
      [r.rate, r.amplitude].every((v) => v === null || Number.isFinite(v))
    )
  if (!score(r.score)) return false
  if (r.kind === 'ear')
    return int(r.mode, earTypes.length - 1) && int(r.seed, Number.MAX_SAFE_INTEGER) && text(r.choice)
  if (r.kind === 'performance')
    return (
      validVocalSettings(r) &&
      text(r.name) &&
      validId(r.sheet) &&
      int(r.left, r.right) &&
      int(r.right, 4999) &&
      ['harmonica', 'voice', 'piano', 'guitar'].includes(r.instrument) &&
      r.bpm >= 30 &&
      r.bpm <= 200 &&
      Array.isArray(r.bars) &&
      Array.isArray(r.notes) &&
      r.notes.every(
        (n) =>
          int(n.index, r.right) &&
          n.index >= r.left &&
          Array.isArray(n.issues) &&
          n.issues.every(text) &&
          score(n.score),
      ) &&
      r.bars.every((b) => int(b.left, b.right) && int(b.right, r.right) && score(b.score))
    )
  return false
}
// Corruption check over the original JSON. Backup files are private, not signed releases.
const table = Array.from({ length: 256 }, (_, v) => {
  for (let i = 0; i < 8; i++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0)
  return v
})
function crc(s: string) {
  let c = -1
  for (const b of new TextEncoder().encode(s)) c = table[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}
export function encode(data: Contents) {
  const payload = JSON.stringify(data)
  const result = JSON.stringify({
    format: 'ScoreAlong.Full',
    version: 1,
    crc32: crc(payload),
    payload,
  })
  requireValid(new TextEncoder().encode(result).length <= maxArchive)
  return result
}
export async function decode(source: string) {
  const obj = JSON.parse(source)
  requireValid(
    (obj?.format === 'ScoreAlong.Full' || obj?.format === 'MusicStudio.Full') &&
      obj.version === 1 &&
      text(obj.payload) &&
      obj.crc32 === crc(obj.payload),
  )
  const data: Contents = JSON.parse(obj.payload)
  requireValid(
    data.core.version === 1 &&
      Array.isArray(data.core.attempts) &&
      Array.isArray(data.items) &&
      Array.isArray(data.banks),
  )
  requireValid(
    Object.entries(data.local).every(([k, v]) => keys.includes(k) && text(v) && v.length <= 1000000),
  )
  // Only old archives with coursework need the legacy answer sets.
  const validateLegacy = data.items.some((r) => r.kind === 'study' || r.kind === 'exam')
    ? (await import('./legacyAssessment')).validAssessment
    : undefined
  requireValid(
    data.items.every((r) => valid(r, validateLegacy)) &&
      new Set(data.items.map((r) => r.id)).size === data.items.length,
  )
  for (const k of ['studio.aim', 'studio.planMinutes', 'studio.goalTempo']) {
    const s = data.local[k]
    requireValid(s === undefined || int(Number(s), k === 'studio.aim' ? 5 : 200))
  }
  const focus = data.local['studio.focus']
  requireValid(focus === undefined || Object.hasOwn(focusNames, focus))
  for (const k of keys.filter((v) => v.startsWith('studio.target.'))) {
    const value = data.local[k]
    requireValid(value === undefined || (int(Number(value), 9999) && Number(value) > 0))
  }
  const lengths = new Map(
    data.items.filter((r) => r.kind === 'sheet').map((r) => [r.id, r.steps.length]),
  )
  for (const r of data.items)
    if (r.kind === 'performance') requireValid(r.right < (lengths.get(r.sheet) ?? 5000))
  const ids = new Set<string>(),
    banks = []
  for (const { id, source } of data.banks) {
    requireValid(validId(id) && !ids.has(id) && text(source))
    ids.add(id)
    banks.push({ id, ...(await unpack(source)) })
  }
  await normalizeArchive(data.items)
  return { ...data, banks }
}
export async function snapshot(preferences: Preferences, save?: (source: string) => Promise<string>) {
  const banks = []
  for (const bank of await listBanks()) banks.push({ id: bank.id, source: await exportBank(bank.id) })
  const local: Record<string, string> = {}
  for (const k of keys) {
    const v = localStorage.getItem(k)
    if (v !== null) local[k] = v
  }
  const attempts = await invoke<Attempt[]>('history')
  requireValid(new TextEncoder().encode(JSON.stringify(attempts)).length < 64 * 1024 * 1024 - 1024)
  const source = encode({
    core: { version: 1, attempts, preferences },
    local,
    items: (await list<ArchiveItem>()).filter(
      (r) => r.kind !== 'tape' || !r.expires || r.expires > Date.now(),
    ),
    banks,
  })
  if (save) return save(source)
  return invoke<string>('save_document', { source, report: false })
}
export async function restoreFull(
  source: string,
  prefs: Preferences,
  save?: (source: string) => Promise<string>,
) {
  const data = await decode(source)
  const before = await snapshot(prefs, save)
  // Native validation and transaction run first. Further imports are idempotent.
  const [count, p] = await invoke<[number, Preferences]>('restore_backup', {
    source: JSON.stringify(data.core),
  })
  await mergeBanks(data.banks)
  await mergeItems(data.items)
  const settings: Record<string, string> = {
    a4: String(p.a4),
    tolerance: String(p.tolerance),
    top: p.topD ? 'D7' : 'C7',
    'voice.low': String(p.low),
    'voice.high': String(p.high),
    'studio.minutes': String(p.minutes),
    'studio.referenceTone': p.tone,
    'studio.dynamics': p.dynamics,
  }
  for (const k of keys) if (!(k in data.local)) localStorage.removeItem(k)
  for (const [k, v] of Object.entries({ ...data.local, ...settings })) localStorage.setItem(k, v)
  return { before, count }
}
