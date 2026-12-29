import { tr } from '../i18n'
import { barRangeLabel } from './scoreGuide'
import { vibrato, type VoiceFrame } from './musicianship'
import { atBeat, type Step } from './score'
import { pitchDistance } from './vocalShift'
import { minimumInput } from './trace'

// All times from here on are absolute seconds in the score, including rests.
type Word = { start: number; text: string }
export type LyricLine = Word & { words?: Word[] }
export type Phrase = LyricLine & { end: number; left: number; right: number }
export type VocalFrame = { time: number; midi: number | null }
export type VocalGrade = {
  score: number | null
  pitch: number
  rhythm: number
  coverage: number
  duration: number
  stability: number
  bias: number
  tips: string[]
  onsetMs?: number
  earlyMs?: number
  vibratoHz?: number
  slideCents?: number
}

function milliseconds(m: RegExpMatchArray) {
  return Number(m[1]) * 60_000 + Number(m[2]) * 1000 + Number((m[3] ?? '').padEnd(3, '0'))
}

function enhanced(body: string, line: number) {
  const tags = [...body.matchAll(/<(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?>/g)]
  const words: Word[] = []
  let from = 0,
    start = line
  for (const tag of tags) {
    const text = body.slice(from, tag.index)
    if (text) words.push({ start, text })
    const time = milliseconds(tag)
    if (time < start) throw Error(tr('vocal.wordTimestampsMustIncreaseInOrder'))
    start = time
    from = tag.index! + tag[0].length
  }
  if (body.slice(from)) words.push({ start, text: body.slice(from) })
  return words
}

// Standard LRC offset is in milliseconds, positive to display earlier.
// Multiple stamps repeat a line with the same relative word timings.
export function parseLyrics(raw: string): LyricLine[] {
  if (raw.length > 200_000) throw Error(tr('vocal.lyricsFileTooLargeImportIt'))
  const offset = Number(raw.match(/\[offset:\s*([+-]?\d+)\s*\]/i)?.[1] ?? 0)
  if (!Number.isSafeInteger(offset) || Math.abs(offset) > 3_600_000)
    throw Error(tr('vocal.invalidLyricsOffset'))
  const lines: LyricLine[] = []
  let units = 0
  for (const row of raw.split(/\r\n?|\n/)) {
    const text = row.trim()
    const stamps: number[] = []
    const tag = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]\s*/y
    let end = 0
    for (let m = tag.exec(text); m; m = tag.exec(text)) {
      stamps.push(milliseconds(m))
      end = tag.lastIndex
    }
    const body = text.slice(end).trim()
    if (!stamps.length || !body) continue
    if (body.length > 4096) throw Error(tr('vocal.thisLineIsTooLongBreak'))
    const parts = enhanced(body, stamps[0])
    const plain = parts.map((p) => p.text).join('')
    if (!plain.trim()) continue
    units += stamps.length * body.length
    if (lines.length + stamps.length > 5000 || units > 1024 * 1024)
      throw Error(tr('vocal.lyricsTooLongImportInSections'))
    for (const stamp of stamps) {
      const line: LyricLine = { start: (stamp - offset) / 1000, text: plain }
      if (plain !== body)
        line.words = parts.map((w) => ({
          start: (stamp - offset + w.start - stamps[0]) / 1000,
          text: w.text,
        }))
      lines.push(line)
    }
  }
  if (!lines.length) throw Error(tr('vocal.noTimedLyricsFoundImportAn'))
  lines.sort((a, b) => a.start - b.start)
  // Duplicated stamps (e.g. a second translation) must not double-score the line.
  return lines.filter((line, i) => !i || line.start !== lines[i - 1].start)
}

function scorePhrases(steps: Step[], period: number): Phrase[] {
  const phrases: Phrase[] = []
  let left = -1,
    right = -1,
    bars = 0
  let words: Word[] = []
  function endLine() {
    if (left < 0) return
    const last = steps[right]
    const line: Phrase = {
      left,
      right,
      start: steps[left].start * period,
      end: (last.start + last.length) * period,
      text: words.length ? words.map((w) => w.text).join('') : barRangeLabel(steps[left].bar, last.bar),
    }
    if (words.length) line.words = words
    phrases.push(line)
    words = []
    left = -1
    bars = 0
  }
  for (const [i, s] of steps.entries()) {
    if (s.midi === null) continue
    if (left >= 0 && !s.tieIn) {
      const pause = (s.start - steps[right].start - steps[right].length) * period
      const newBar = s.offset === 0 || s.bar !== steps[right].bar
      const span = (s.start - steps[left].start) * period
      const punctuated = /[。！？.!?；;，,]$/u.test(words.at(-1)?.text ?? '')
      if (pause >= 0.35 || (newBar && bars >= 2) || (span >= 1 && punctuated) || span >= 12) endLine()
      else if (newBar) bars++
    }
    if (left < 0) {
      left = i
      bars = 1
    }
    right = i
    const text = s.lyric?.trim()
    if (text) {
      const space =
        /[\p{Script=Latin}\d]$/u.test(words.at(-1)?.text ?? '') && /^[\p{Script=Latin}\d]/u.test(text)
      words.push({ start: s.start * period, text: (space ? ' ' : '') + text })
    }
  }
  endLine()
  return phrases
}

export function vocalPhrases(
  steps: Step[],
  bpm: number,
  lyrics: LyricLine[] = [],
  offset = 0,
): Phrase[] {
  if (!steps.length || !Number.isFinite(bpm) || bpm <= 0 || !Number.isFinite(offset)) return []
  const period = 60 / bpm
  if (!lyrics.length) return scorePhrases(steps, period)
  const last = steps[steps.length - 1]
  const total = (last.start + last.length) * period
  const result: Phrase[] = []
  for (const [i, line] of lyrics.entries()) {
    const start = Math.max(0, line.start + offset)
    const end = Math.min(total, i + 1 < lyrics.length ? lyrics[i + 1].start + offset : total)
    if (!(end > start)) continue
    const left = atBeat(steps, start / period + 1e-9)
    const right = atBeat(steps, end / period - 1e-9)
    // A title over an instrumental intro should not lower a singer's score.
    let first = left
    while (first <= right && steps[first].midi === null) first++
    if (first > right) continue
    const phrase: Phrase = { start, end, left, right, text: line.text }
    if (line.words?.length) {
      phrase.words = line.words.map((w) => ({ start: Math.max(start, w.start + offset), text: w.text }))
      if (phrase.words.some((w) => w.start >= end)) delete phrase.words
    }
    result.push(phrase)
  }
  return result
}

type Goal = { start: number; end: number; midi: number; carry: boolean }
function targets(steps: Step[], phrase: Phrase, period: number, shift: number) {
  const notes: Goal[] = []
  for (let i = phrase.left; i <= phrase.right; i++) {
    const s = steps[i]
    if (!s || s.midi === null) continue
    const start = Math.max(phrase.start, s.start * period)
    const end = Math.min(phrase.end, (s.start + s.length) * period)
    if (!(end > start)) continue
    const prior = notes.at(-1)
    if (s.tieIn && prior && Math.abs(prior.end - start) < 1e-8 && prior.midi === s.midi + shift)
      prior.end = end
    else
      notes.push({
        start,
        end,
        midi: s.midi + shift,
        carry: s.tieIn || start > s.start * period + 1e-8,
      })
  }
  return notes
}
const clamp = (value: number) => Math.max(0, Math.min(100, value))
const points = (value: number) => Math.round(clamp(value))
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / Math.max(1, values.length)
const valid = (midi: number | null): midi is number =>
  midi !== null && Number.isFinite(midi) && midi >= 0 && midi <= 127

// Input timestamps increase monotonically. Seek into a complete take without
// rescanning earlier phrases. Never prolong sound over unobserved intervals.
function intervals(frames: VocalFrame[], start: number, end: number) {
  let lo = 0,
    hi = frames.length
  while (lo < hi) {
    const i = (lo + hi) >>> 1
    if (frames[i].time < start) lo = i + 1
    else hi = i
  }
  const out: { start: number; end: number; midi: number | null }[] = []
  let prior: VocalFrame | undefined
  for (let i = Math.max(0, lo - 1); i < frames.length; i++) {
    const f = frames[i]
    if (!Number.isFinite(f.time) || (prior && f.time <= prior.time)) continue
    if (prior && f.time - prior.time <= 0.1200001) {
      out.push({
        start: prior.time,
        end: f.time,
        midi: valid(prior.midi) && valid(f.midi) ? prior.midi : null,
      })
    }
    if (f.time >= end) break
    prior = f
  }
  return out
}
type Intervals = ReturnType<typeof intervals>
function cents(midi: number, goal: number, free: boolean) {
  return 100 * pitchDistance(midi, goal, free)
}
function pitchPoints(error: number) {
  return clamp(100 - (Math.max(0, Math.abs(error) - 25) * 100) / 90)
}

// Look for a largely monotonic glide into the sustained centre. Ignore a
// discontinuous leap and an oscillation that returns to its starting point.
function slide(series: VoiceFrame[], target: number, free: boolean) {
  if (series.length < 6 || series.at(-1)!.ms - series[0].ms < 250) return
  const first = cents(series[0].midi!, target, free)
  if (Math.abs(first) < 50 || Math.abs(first) > 300) return
  let path = 0,
    last = first
  for (const f of series) {
    const ms = f.ms - series[0].ms
    if (ms > 330) break
    const current = cents(f.midi!, target, free)
    if (Math.abs(current - last) > 65) return
    path += Math.abs(current - last)
    last = current
    if (
      ms >= 70 &&
      Math.abs(current) <= 30 &&
      Math.abs(first - current) >= 50 &&
      Math.abs(first - current) >= 0.8 * path
    )
      return Math.round(current - first)
  }
}

function measure(note: Goal, list: Intervals, index: number, free: boolean, earlyWindow: number) {
  const length = note.end - note.start
  const grace = Math.min(0.1, length * 0.2)
  let observed = 0,
    voiced = 0,
    weight = 0,
    sum = 0,
    sum2 = 0,
    credit = 0,
    longest = 0,
    held = 0
  let onset: number | undefined, lastEnd: number | undefined
  let run: VoiceFrame[] = [],
    longRun: VoiceFrame[] = []
  let previous: number | undefined, previousEnd: number | undefined
  let candidate: number | undefined
  for (let j = index; j < list.length; j++) {
    const s = list[j]
    if (s.start >= note.end) break
    const x = Math.max(note.start, s.start),
      y = Math.min(note.end, s.end)
    const dt = Math.max(0, y - x)
    observed += dt
    if (s.midi === null || s.start !== previousEnd) {
      run = []
      held = 0
      previous = undefined
      candidate = undefined
    }
    if (s.midi === null) continue
    const err = cents(s.midi, note.midi, free)
    // A lyric boundary may fall inside a sustained note. Do not require
    // a new syllable attack if that note continues through the boundary.
    if (note.carry && s.start <= note.start && dt > 0) onset = 0
    // A connected pitch change can mark a new syllable without a silence.
    // A held pitch through a repeated note does not create another attack.
    if (previous === undefined || (Math.abs(previous) > 65 && Math.abs(err) <= 65)) {
      candidate = s.start
    }
    if (
      candidate !== undefined &&
      candidate >= note.start - earlyWindow &&
      s.end - candidate >= Math.min(0.045, 0.35 * length) &&
      dt > 0
    ) {
      if (onset === undefined || Math.abs(candidate - note.start) < Math.abs(onset))
        onset = candidate - note.start
    }
    previous = err
    previousEnd = s.end
    if (!dt) continue
    lastEnd = y
    voiced += dt
    held += dt
    run.push({ ms: x * 1000, midi: s.midi, db: 0 })
    if (held > longest) {
      longest = held
      longRun = run
    }
    const w = Math.max(0, y - Math.max(x, note.start + grace))
    weight += w
    sum += err * w
    sum2 += err * err * w
    credit += pitchPoints(err) * w
  }
  const center = weight ? sum / weight : 0
  let spread = Math.sqrt(Math.max(0, weight ? sum2 / weight - center * center : 0))
  // A regular vibrato is judged by its centre. Uneven intonation still
  // affects stability, and neither expression earns credit for lost frames.
  const oscillation = longest >= 1.3 ? vibrato(longRun.slice(0, 4096)) : null
  if (oscillation) {
    credit = 0.2 * credit + 0.8 * pitchPoints(center) * weight
    spread = Math.max(0, spread - oscillation.amplitude / Math.SQRT2)
  }
  const tolerance = Math.min(0.08, length * 0.22)
  const attack =
    onset === undefined
      ? 0
      : clamp(100 - (100 * Math.max(0, Math.abs(onset) - tolerance)) / Math.min(0.2, length * 0.4))
  return {
    length,
    observed,
    voiced,
    weight,
    sum,
    onset,
    lastEnd,
    pitch: credit / (length - grace),
    stability: (clamp(100 - Math.max(0, spread - 10) * 1.4) * weight) / (length - grace),
    rhythm: attack,
    duration: (100 * longest) / length,
    vibratoHz: oscillation?.rate,
    slideCents:
      longRun.length && longRun[0].ms <= 1000 * (note.start + 0.08)
        ? slide(longRun, note.midi, free)
        : undefined,
  }
}

export function gradePhrase(
  steps: Step[],
  bpm: number,
  phrase: Phrase,
  frames: VocalFrame[],
  shift: number,
  free: boolean,
): VocalGrade {
  const result: VocalGrade = {
    score: null,
    pitch: 0,
    rhythm: 0,
    coverage: 0,
    duration: 0,
    stability: 0,
    bias: 0,
    tips: [],
  }
  const notes = targets(steps, phrase, 60 / bpm, shift)
  if (!notes.length) {
    result.tips.push(tr('vocal.thisPassageHasNoNotesTo'))
    return result
  }
  const list = intervals(frames, phrase.start - 0.35, phrase.end)
  let index = 0,
    weight = 0,
    sum = 0,
    expected = 0,
    voiced = 0,
    observed = 0
  let pitch = 0,
    rhythm = 0,
    duration = 0,
    stability = 0
  const attacks: number[] = []
  for (const [i, n] of notes.entries()) {
    // Keep the onset search shorter than half of the preceding note.
    const before = notes[i - 1]
    const early = before ? Math.min(0.24, (before.end - before.start) * 0.4) : 0.24
    while (index < list.length && list[index].end < n.start - early - 0.05) index++
    const m = measure(n, list, index, free, early)
    expected += m.length
    observed += m.observed
    voiced += m.voiced
    weight += m.weight
    sum += m.sum
    pitch += m.pitch * m.length
    stability += m.stability * m.length
    rhythm += m.rhythm
    duration += m.duration
    if (m.onset !== undefined) attacks.push(m.onset)
    if (m.vibratoHz) result.vibratoHz = m.vibratoHz
    if (m.slideCents && Math.abs(m.slideCents) > Math.abs(result.slideCents ?? 0))
      result.slideCents = m.slideCents
    if (
      i === notes.length - 1 &&
      m.lastEnd !== undefined &&
      n.end - m.lastEnd > 0.12 &&
      m.observed >= m.length * 0.95
    )
      result.earlyMs = Math.round(1000 * (n.end - m.lastEnd))
  }
  let sung = 0
  for (const s of list)
    if (s.midi !== null)
      sung += Math.max(0, Math.min(s.end, phrase.end) - Math.max(s.start, phrase.start))
  const leak = Math.max(0, sung - voiced)
  result.coverage = points((100 * voiced) / expected)
  if (observed < expected * 0.75 || voiced < expected * minimumInput || voiced < 0.06 || !weight) {
    result.tips.push(
      observed < expected * 0.75
        ? tr('vocal.micInputWasInterruptedNoScore')
        : tr('vocal.tooLittleSingingDetectedToScore'),
    )
    return result
  }
  result.pitch = points(pitch / expected)
  result.rhythm = points(rhythm / notes.length)
  result.duration = points(duration / notes.length - (100 * leak) / expected)
  result.stability = points(stability / expected)
  result.bias = Math.round(sum / weight)
  if (attacks.length) result.onsetMs = Math.round(mean(attacks) * 1000)
  result.score = Math.round(
    (45 * result.pitch +
      25 * result.rhythm +
      15 * result.coverage +
      10 * result.duration +
      5 * result.stability) /
      100,
  )
  const tips = result.tips
  if (!free && Math.abs(Math.abs(result.bias) - 1200) < 65)
    tips.push(tr(result.bias > 0 ? 'vocal.octaveAbove' : 'vocal.octaveBelow'))
  else if (Math.abs(result.bias) > 25)
    tips.push(tr(result.bias > 0 ? 'vocal.sharpBy' : 'vocal.flatBy', { n: Math.abs(result.bias) }))
  else if (result.pitch < 80) tips.push(tr('vocal.pitchVariedWidelyInThisPhrase'))
  if (result.onsetMs !== undefined && Math.abs(result.onsetMs) > 75)
    tips.push(
      tr(result.onsetMs > 0 ? 'vocal.lateBy' : 'vocal.earlyBy', { n: Math.abs(result.onsetMs) }),
    )
  else if (result.rhythm < 80) tips.push(tr('vocal.someAttacksWereUnclearCheckThe'))
  if (result.earlyMs)
    tips.push(tr('vocal.theFinalNoteEnded') + result.earlyMs + tr('vocal.msEarlyTryBreathingBeforeThe'))
  else if (leak > 0.18) tips.push(tr('vocal.thereWasStillSoundDuringA'))
  else if (result.duration < 75) tips.push(tr('vocal.aLongNoteBrokeOffOr'))
  if (result.slideCents)
    tips.push(
      tr(result.slideCents > 0 ? 'vocal.slideUp' : 'vocal.slideDown', {
        n: Math.abs(result.slideCents),
      }),
    )
  if (result.vibratoHz)
    tips.push(
      tr('vocal.theSustainedNoteHasRegularVibrato') +
        result.vibratoHz +
        tr('vocal.hzKeepThePitchCentered'),
    )
  else if (result.stability < 75 && result.coverage > 85)
    tips.push(tr('vocal.theLongNoteWaveredConsiderablySustain'))
  if (!tips.length) tips.push(tr('vocal.rhythmAndPitchAreBothSteady'))
  return result
}
