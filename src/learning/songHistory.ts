import type { SongAttempt, SongPlayback, SongPracticeSettings, SongRange } from './musicTypes'

export const songSpeeds = [0.75, 0.85, 1, 1.15, 1.25]
export const songHistoryLimit = 100
export const songIgnoredLimit = 500

function validPlayback({
  speed = 1,
  shift = 0,
  octave = 0,
  freeOctave = false,
}: Partial<SongPlayback>) {
  return (
    songSpeeds.includes(speed) &&
    Number.isInteger(shift) &&
    Math.abs(shift) <= 6 &&
    Number.isInteger(octave) &&
    Math.abs(octave) <= 1 &&
    typeof freeOctave === 'boolean' &&
    (!freeOctave || octave === 0)
  )
}

function validRange(r: SongRange) {
  return Number.isFinite(r?.start) && r.start >= 0 && Number.isFinite(r.end) && r.end > r.start
}

// Bounds describe the original song. The microphone stores actual elapsed
// time, which is shorter for a sped-up song and longer for a slowed one.
export function validSongTake(r: SongRange & Partial<SongPlayback>) {
  return validRange(r) && validPlayback(r) && (r.end - r.start) / (r.speed ?? 1) <= 600.001 + 1e-8
}

function validKey(key: string) {
  return typeof key === 'string' && key.length <= 256 && key.trim().length > 0
}

const attemptKeys = new Set([
  'at',
  'key',
  'start',
  'end',
  'speed',
  'shift',
  'octave',
  'freeOctave',
  'reference',
  'voiced',
  'toleranceCents',
  'inTune',
  'issue',
])

// Summary only. A score trace, audio buffer or per-frame diagnosis must never
// travel inside a song's history, including when restoring a music backup.
export function validSongAttempt(a: SongAttempt) {
  if (!validSongTake(a) || !validKey(a.key)) return false
  const { at, speed, shift, octave, reference, voiced, inTune, issue } = a
  return (
    Object.keys(a).every((field) => attemptKeys.has(field)) &&
    Number.isSafeInteger(at) &&
    at >= 0 &&
    at <= 253402300799999 &&
    speed !== undefined &&
    shift !== undefined &&
    octave !== undefined &&
    (a.toleranceCents === undefined || a.toleranceCents === 75) &&
    [reference, voiced, inTune].every(Number.isFinite) &&
    reference >= 1 - 1e-8 &&
    reference <= a.end - a.start + 0.001 &&
    voiced >= 0.6 * reference - 1e-8 &&
    voiced <= reference + 1e-8 &&
    inTune >= 0 &&
    inTune <= voiced + 1e-8 &&
    (issue === undefined ||
      (validRange(issue) &&
        issue.start >= a.start - 0.001 &&
        issue.end <= a.end + 0.001 &&
        (issue.direction === 'low' || issue.direction === 'high') &&
        Object.keys(issue).every((field) => ['start', 'end', 'direction'].includes(field))))
  )
}

export function validSongPractice(p: SongPracticeSettings) {
  return (
    typeof p?.lrc === 'string' &&
    p.lrc.length <= 200_000 &&
    Number.isFinite(p.offset) &&
    Math.abs(p.offset) <= 60 &&
    validPlayback(p) &&
    [p.vocalVolume, p.backingVolume, p.harmonyVolume].every(
      (gain) => gain === undefined || (Number.isFinite(gain) && gain >= 0 && gain <= 1),
    ) &&
    (p.range === undefined || validRange(p.range)) &&
    (p.ignored === undefined ||
      (Array.isArray(p.ignored) &&
        p.ignored.length <= songIgnoredLimit &&
        p.ignored.every(
          (r) =>
            validRange(r) &&
            validKey(r.key) &&
            Object.keys(r).every((field) => ['start', 'end', 'key'].includes(field)),
        ))) &&
    (p.history === undefined ||
      (Array.isArray(p.history) &&
        p.history.length <= songHistoryLimit &&
        p.history.every(validSongAttempt)))
  )
}
