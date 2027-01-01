import { tr } from '../i18n'
import { reviewPhrases, reviewRisk } from './vocalReview'
import { vocalMeters, type Rhythm } from './vocalRhythm'
import type { Melody, Note, Song, SongSession, Version } from './musicTypes'
import type { analyzeVocal } from './vocalNative'
import { validSongPractice } from './songHistory'

export const coerceError = (error: unknown) =>
  error instanceof Error ? error.message : typeof error === 'string' ? error : tr('music.failed')
export const clone = <T>(data: T): T => JSON.parse(JSON.stringify(data))
export const bytesOf = (data: unknown) => new TextEncoder().encode(JSON.stringify(data))
export const activeVersion = (song: Song) => song.versions.find((v) => v.id === song.current)
export const recentVersion = (song: Song) =>
  song.versions.find((v) => v.id === song.lastVersion) ?? activeVersion(song)
export const supported = (song: Song) => song.bytes <= 64 * 1024 ** 2 && song.duration <= 600
export const cacheBytes = (song: Song) => song.versions.reduce((a, v) => a + v.leadBytes, 0)
export const resultBytes = (song: Song) => song.versions.reduce((a, v) => a + v.resultBytes, 0)

export function makeSession(
  result: Awaited<ReturnType<typeof analyzeVocal>>,
  estimate: Rhythm,
): SongSession {
  const { bpm, meter, downbeat, fifths } = estimate
  function start({ notes, beforeReview }: Pick<Melody, 'notes' | 'beforeReview'>): Melody {
    const first = notes.some((n) => n.risk) ? reviewPhrases(notes)[0] : undefined
    const index = first
      ? (first.pending.find((i) => reviewRisk(notes[i]) === 'high') ?? first.pending[0])
      : 0
    const note = notes[index]
    return {
      notes,
      baseline: clone(notes),
      beforeReview,
      highOnly: false,
      undo: [],
      draft: note ? { ...note } : { midi: 0, start: 0, end: 0 },
      index,
      position: note?.start ?? 0,
      timing: { bpm, meter, downbeat, fifths },
      standard: false,
    }
  }
  return {
    active: start(result),
    other: result.original ? start(result.original) : undefined,
    originalMode: false,
    detail: result.detail,
    estimate,
  }
}
export function summarize(session: SongSession) {
  const { notes, position, timing } = session.active
  return {
    notes: notes.length,
    pending: notes.filter((n) => reviewRisk(n) !== 'pass').length,
    high: notes.filter((n) => reviewRisk(n) === 'high').length,
    reviewed: notes.filter((n) => n.reviewed).length,
    original: session.originalMode,
    position,
    bpm: timing.bpm,
  }
}
export const stemBytes = ({ stems }: Pick<Song, 'stems'>) =>
  stems ? stems.vocalsBytes + stems.instrumentalBytes + (stems.harmonyBytes ?? 0) : 0

export function cacheStats(song: Song) {
  return song.bytes + cacheBytes(song) + resultBytes(song) + stemBytes(song)
}

export function validate(condition: unknown): asserts condition {
  if (!condition) throw Error(tr('music.damaged'))
}
const nonnegative = (x: number) => Number.isFinite(x) && x >= 0
export function validateIndex(s: Song) {
  validate(s?.schema === 1 && typeof s.id === 'string' && /^[a-f0-9]{64}$/.test(s.id))
  validate(
    [s.title, s.artist, s.filename, s.type, s.original].every(
      (k) => typeof k === 'string' && k.length <= 1024,
    ),
  )
  validate(/^original\.(?:mp3|flac|wav|aac|ogg|opus|m4a|aiff|aif|caf|webm|mp4|bin)$/i.test(s.original))
  validate(
    Array.isArray(s.tags) &&
      s.tags.every((t) => typeof t === 'string') &&
      Array.isArray(s.links) &&
      s.links.every(
        (l) =>
          typeof l?.id === 'string' &&
          typeof l.version === 'string' &&
          typeof l.original === 'boolean' &&
          // Pickup rounding shifts at most 1/8 of a beat, or 250 ms at 30 BPM.
          (l.scoreOffset === undefined ||
            (Number.isFinite(l.scoreOffset) && Math.abs(l.scoreOffset) <= 0.25)),
      ),
  )
  validate(
    !s.cover || (s.cover.length < 200000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(s.cover)),
  )
  validate(
    s.duration > 0 &&
      Number.isFinite(s.duration) &&
      s.bytes > 0 &&
      s.bytes <= 128 * 1024 ** 2 &&
      [s.opened, s.created, s.removed ?? 0].every(nonnegative),
  )
  validate(
    Array.isArray(s.versions) &&
      new Set(s.versions.map((v) => v.id)).size === s.versions.length &&
      (s.versions.length ? !!activeVersion(s) : !s.current) &&
      typeof s.favorite === 'boolean' &&
      (!s.lastVersion || s.versions.some((v) => v.id === s.lastVersion)),
  )
  if (s.practice !== undefined) validate(validSongPractice(s.practice))
  if (s.libraryMix !== undefined) {
    const mix = s.libraryMix
    const volume = (v: number) => nonnegative(v) && v <= 1
    validate(
      mix &&
        volume(mix.vocalVolume) &&
        volume(mix.backingVolume) &&
        (mix.harmonyVolume === undefined || volume(mix.harmonyVolume)),
    )
  }
  const engines = ['lite', 'karaoke', 'hq', 'trio']
  if (s.job?.separation !== undefined)
    validate(s.job.separation === 'compare' || engines.includes(s.job.separation))
  if (s.stems !== undefined) {
    const stems = s.stems
    const validSize = (size: number) =>
      Number.isSafeInteger(size) && size > 42 && size <= 128 * 1024 ** 2
    validate(
      stems &&
        typeof stems.id === 'string' &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(stems.id) &&
        engines.includes(stems.engine) &&
        !Object.hasOwn(stems, 'alternate') &&
        nonnegative(stems.created) &&
        Number.isSafeInteger(stems.frames) &&
        stems.frames > 0 &&
        stems.frames <= 44100 * 600 &&
        validSize(stems.vocalsBytes) &&
        validSize(stems.instrumentalBytes) &&
        (stems.engine === 'trio'
          ? stems.harmonyBytes !== undefined && validSize(stems.harmonyBytes)
          : stems.harmonyBytes === undefined),
    )
    const { choices } = stems
    if (choices !== undefined)
      validate(
        stems.engine === 'trio' &&
          choices &&
          Object.keys(choices).length === 3 &&
          [choices.vocals, choices.harmony, choices.instrumental].every(
            (value) => value === 'hq' || value === 'karaoke',
          ),
      )
  }
  for (const v of s.versions) {
    validate(
      typeof v.id === 'string' &&
        /^[\da-f-]{36}$/.test(v.id) &&
        v.duration > 0 &&
        v.duration <= 600.001 &&
        ['native', 'lite'].includes(v.engine) &&
        ['mix', 'dry'].includes(v.mode),
    )
    validate(
      v.resultBytes > 0 &&
        v.resultBytes <= 32 * 1024 ** 2 &&
        v.a4 >= 300 &&
        v.a4 <= 600 &&
        nonnegative(v.leadBytes) &&
        (!v.leadBytes ||
          ([16000, 22050].includes(v.leadRate) &&
            Math.abs(v.leadBytes / 4 - v.duration * v.leadRate) <= 3)),
    )
    validate(
      [v.created, v.notes, v.position, v.pending, v.high, v.reviewed, v.bpm, v.elapsed].every(
        nonnegative,
      ),
    )
  }
}
export function readResult(bytes: Uint8Array, version: Version) {
  validate(bytes.length === version.resultBytes)
  const data = JSON.parse(new TextDecoder().decode(bytes)) as SongSession
  const validNote = (n: Note) =>
    Number.isInteger(n?.midi) &&
    n.midi >= 0 &&
    n.midi <= 127 &&
    nonnegative(n.start) &&
    n.end > n.start &&
    n.end <= version.duration + 0.001 &&
    (!n.risk || ['check', 'high', 'pass'].includes(n.risk))
  function melody(m: Melody) {
    for (const notes of [m.notes, m.baseline ?? [], m.beforeReview ?? []])
      validate(
        Array.isArray(notes) &&
          notes.length <= 10000 &&
          notes.every((n, i) => validNote(n) && (!i || n.start >= notes[i - 1].end - 0.00001)),
      )
    validate(
      Number.isInteger(m.index) &&
        m.index >= 0 &&
        m.index < Math.max(1, m.notes.length) &&
        nonnegative(m.position) &&
        m.position <= version.duration + 0.01,
    )
    const t = m.timing
    validate(
      t &&
        Number.isFinite(t.bpm) &&
        t.bpm >= 30 &&
        t.bpm <= 200 &&
        vocalMeters.includes(t.meter) &&
        nonnegative(t.downbeat) &&
        t.downbeat <= version.duration &&
        Number.isInteger(t.fifths) &&
        Math.abs(t.fifths) <= 7,
    )
    validate(
      (m.zoom === undefined || [2, 4, 8, 16].includes(m.zoom)) &&
        (m.rate === undefined || [0.5, 0.75, 0.85, 1].includes(m.rate)) &&
        (m.audition === undefined || ['song', 'voice', 'backing', 'melody'].includes(m.audition)) &&
        [m.timeOrder, m.autoListen, m.hearBeat].every(
          (x) => x === undefined || typeof x === 'boolean',
        ) &&
        typeof m.highOnly === 'boolean' &&
        typeof m.standard === 'boolean',
    )
    validate(m.draft && [m.draft.midi, m.draft.start, m.draft.end].every(Number.isFinite))
    for (const edits of [m.undo, m.redo ?? []])
      validate(
        Array.isArray(edits) &&
          edits.length <= 200 &&
          edits.every(
            (e) =>
              Array.isArray(e.removed) &&
              e.removed.every(validNote) &&
              [e.index, e.first, e.count].every((x) => Number.isInteger(x) && x >= 0 && x <= 10000),
          ),
      )
    if (m.loop)
      validate(
        Array.isArray(m.loop) &&
          m.loop.length === 2 &&
          nonnegative(m.loop[0]) &&
          m.loop[1] > m.loop[0] &&
          m.loop[1] <= version.duration + 0.05,
      )
  }
  validate(
    data &&
      typeof data.detail === 'string' &&
      typeof data.originalMode === 'boolean' &&
      (!data.originalMode || data.other),
  )
  validate(data.active)
  melody(data.active)
  if (data.other) melody(data.other)
  return data
}

// Only transfer explicit confirmations and isolated pitch edits with a
// unique counterpart. Splits, new attacks and moved boundaries stay pending.
export function transferEdits(old: SongSession, candidate: SongSession) {
  const output = clone(candidate)
  let copied = 0,
    skipped = 0
  function transfer(source: Melody | undefined, target: Melody | undefined) {
    if (!source) return
    const marked = source.notes.filter((n) => n.reviewed)
    const baseline = source.baseline
    if (!target || !baseline) {
      skipped += marked.length
      return
    }
    for (const n of marked) {
      const same = (x: Note) => Math.abs(x.start - n.start) < 0.0001 && Math.abs(x.end - n.end) < 0.0001
      const was = baseline.find(same)
      const matches = target.notes.filter(
        (v) =>
          !v.reviewed &&
          v.midi === was?.midi &&
          Math.abs(v.start - n.start) <= 0.02 &&
          Math.abs(v.end - n.end) <= 0.02,
      )
      if (!was || matches.length !== 1 || reviewRisk(matches[0]) === 'high') {
        skipped++
        continue
      }
      const changed = matches[0]
      changed.midi = n.midi
      changed.reviewed = true
      if (changed === target.notes[target.index]) target.draft = { ...changed }
      copied++
    }
  }
  for (const original of [false, true])
    transfer(
      old.originalMode === original ? old.active : old.other,
      output.originalMode === original ? output.active : output.other,
    )
  return { output, copied, skipped }
}
