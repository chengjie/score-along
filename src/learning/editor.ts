import { tr } from '../i18n'
import {
  fragmentSlur,
  slurStart,
  slurStop,
  trimSlur,
  writtenPitch,
  type Step,
  type Marking,
} from './score'
import { harmonyXML, transposeHarmony, validFinger } from './scoreMarks'
import { keyFor, pitchName, degreeName } from './notation'
import { label } from '../music'

export function beatLabel(value: number | string) {
  const singular = Number(value) === 1 || value === '¼' || value === '½' || value === '¾'
  return tr(singular ? 'composer.beatSingular' : 'composer.beats5', { v0: value })
}
export type Draft = Marking & {
  midi: number | null
  length: number
  clef?: Step['clef']
  spelling?: string
  tuplet?: number
  tieIn?: boolean
  slur?: string
  chordNames?: string[]
  // Preserve changes of symbol or finger within a merged barline tie.
  tieMarks?: (Pick<Marking, 'fingering' | 'harmony'> & { tick: number })[]
}
const white = [0, 2, 4, 5, 7, 9, 11]

// DOM selection offsets refer to the untouched UTF-16 input. The displayed
// column, in contrast, should count a supplementary character only once.
export class NumberInputError extends Error {
  constructor(
    source: string,
    readonly start: number,
    readonly end: number,
    reason: string,
  ) {
    const lines = source.slice(0, start).split(/\r\n?|\n/)
    super(
      tr('editor.inputError', { line: lines.length, column: [...lines.at(-1)!].length + 1, reason }),
    )
  }
}

function normalizeDashes(text: string) {
  return text.replace(/[\u2010-\u2015−﹣－]/g, '-')
}

export function isExtensionDash(key: string) {
  return key.length === 1 && normalizeDashes(key) === '-'
}

export function extensionBeats(text: string) {
  const compact = normalizeDashes(text).replace(/\s/g, '')
  return /^-+$/.test(compact) ? compact.length : 0
}

export function readNumbers(s: string, root: number) {
  // Each replacement preserves UTF-16 offsets so attached dashes and
  // slurs can be selected in the original text when reporting errors.
  const tokens = normalizeDashes(s)
    .replaceAll('（', '(')
    .replaceAll('）', ')')
    .replaceAll('～', '~')
    .matchAll(/[()~-]|[^\s|｜()~-]+/g)
  const out: Draft[] = []
  let count = 0
  let tie: number | undefined
  let open = -1
  let openAt = -1
  for (const token of tokens) {
    const text = token[0]
    const invalid = (reason: string) =>
      new NumberInputError(s, token.index, token.index + text.length, reason)
    if (text === '~') {
      if (tie !== undefined || out.at(-1)?.midi == null)
        throw invalid(tr('editor.aTieNeedsANoteBefore'))
      tie = token.index
      continue
    }
    if (text === '(') {
      if (open >= 0) throw invalid(tr('editor.nestedSlursArenTSupported'))
      open = out.length
      openAt = token.index
      continue
    }
    if (text === ')') {
      if (open < 0 || out.length - open < 2 || tie !== undefined)
        throw invalid(tr('editor.useMatchingParenthesesToSlurAt'))
      out[out.length - 1].slur = '连奏止'
      open = -1
      continue
    }
    if (++count > 2500) throw invalid(tr('editor.insertUpTo2500Notes'))
    if (text === '-') {
      const previous = out.at(-1)
      if (!previous || tie !== undefined || open === out.length)
        throw invalid(tr('editor.putADurationDashAfterA'))
      if (previous.length + 1 > 256) throw invalid(tr('scoreEditor.aNoteCanTExceed256'))
      previous.length++
      continue
    }
    const match = /^([#b♯♭]?)([0-7])([',]*)(?::(\d*\.?\d+))?$/.exec(text)
    if (!match) throw invalid(tr('editor.canTRead') + text.slice(0, 16))
    const [, a, v, oct, d] = match
    if (+v === 0 && (a || oct)) throw invalid(tr('editor.restsCanTHaveAccidentalsOr'))
    const midi =
      +v === 0
        ? null
        : root +
          white[+v - 1] +
          (a ? ('b♭'.includes(a) ? -1 : 1) : 0) +
          [...oct].reduce((n, c) => n + (c === "'" ? 12 : -12), 0)
    const length = Number(d ?? 1)
    if ((midi !== null && (midi < 0 || midi > 127)) || length < 0.0625 || length > 32)
      throw invalid(tr('editor.pitchOrDurationOutOfRange'))
    const spelling = midi === null ? undefined : degreeName(midi, keyFor(root), +v)
    if (tie !== undefined && (midi === null || midi !== out.at(-1)?.midi))
      throw invalid(tr('editor.aTieCanOnlyConnectTwo'))
    if (open >= 0 && midi === null) throw invalid(tr('editor.aSlurCanTContainRests'))
    const note: Draft = { midi, length, spelling }
    if (tie !== undefined) note.tieIn = true
    if (open >= 0) note.slur = open === out.length ? '连奏起' : '连奏'
    out.push(note)
    tie = undefined
  }
  if (tie !== undefined) throw new NumberInputError(s, tie, tie + 1, tr('editor.aTieMustLeadToA'))
  if (open >= 0)
    throw new NumberInputError(s, openAt, openAt + 1, tr('editor.missingClosingParenthesisForASlur'))
  if (!out.length) throw Error(tr('editor.enter12500Notes'))
  return out
}
export function pdfNumbers(text: string) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(
      (s) => /^[0-7\s|｜#b♯♭',.:()（）~～–-]+$/.test(s) && /[0-7]/.test(s) && /[\s|｜~～]/.test(s),
    )
    .join(' ')
    .replaceAll('–', '-')
}
export function draftWidth(first?: Step) {
  const beats = first?.beats ?? 4
  return first?.unit === 1 && [2, 3, 4, 5, 6].includes(beats) ? beats : 4
}

export function flatten(steps: Step[]) {
  const out: Draft[] = []
  const barTicks = draftWidth(steps[0]) * 960
  for (const s of steps) {
    const first = out.at(-1)
    // Only merge ties that reflow will recreate on its fixed grid.
    // A pickup bar, meter change or slur may require both written notes.
    if (
      s.tieIn &&
      first &&
      !s.offset &&
      Math.round(s.start * 960) % barTicks === 0 &&
      !s.slur &&
      !first.slur &&
      // Only fingering and harmony have offsets in a merged draft.
      s.clef === first.clef &&
      s.lyric === undefined &&
      s.tempo === undefined &&
      s.dynamic === undefined &&
      s.expression === undefined &&
      s.ornament === undefined &&
      s.grace === undefined &&
      s.tuplet !== 3 &&
      first.tuplet !== 3
    ) {
      if (s.fingering || s.harmony) {
        first.tieMarks ??= []
        first.tieMarks.push({
          tick: Math.round(first.length * 960),
          fingering: s.fingering,
          harmony: s.harmony,
        })
      }
      first.length += s.length
    } else {
      const { midi, length, chord, grace, dynamic, lyric, tempo, expression, ornament } = s
      out.push({
        midi,
        length,
        chord,
        fingering: s.fingering,
        harmony: s.harmony,
        tuplet: s.tuplet === 3 ? 3 : undefined,
        tieIn: s.tieIn || undefined,
        slur: s.slur || undefined,
        grace,
        dynamic,
        lyric,
        tempo,
        expression,
        ornament,
        clef: s.clef,
        chordNames: s.chordNames,
        spelling:
          midi !== null && (s.name !== label(midi) || s.name !== pitchName(midi, s.fifths))
            ? s.name
            : undefined,
      })
    }
  }
  return out
}
function samePitches(a: Draft, b: Draft, shift = 0) {
  if (a.midi === null || b.midi === null || a.midi !== b.midi + shift) return false
  const shifted = (b.chord ?? []).map((n) => n + shift)
  return [...(a.chord ?? [])].sort().join() === shifted.sort().join()
}

// Edit one event without mutating the previous draft kept for undo.
export function spliceDraft(notes: Draft[], i: number, remove: 0 | 1, note?: Draft) {
  const data = notes.slice()
  const prev = data[i - 1]
  const current = data[i]
  const next = data[i + remove]
  const keepTie = remove && current && (note ? samePitches(current, note) : current.tieIn)
  if (next?.tieIn && !keepTie) data[i + remove] = { ...next, tieIn: undefined }
  const inside = current?.slur === '连奏' || slurStop(current?.slur)
  const mark = remove ? current?.slur : inside ? '连奏' : undefined
  if (note) {
    note = {
      ...note,
      tieIn: keepTie ? current.tieIn : undefined,
      slur: note.midi === null ? undefined : mark,
    }
  }
  if (!note || note.midi === null) {
    const { left, right } = trimSlur(prev?.slur, mark, next?.slur, !!note)
    if (prev && left !== prev.slur) data[i - 1] = { ...prev, slur: left }
    if (next && right !== next.slur) data[i + remove] = { ...data[i + remove], slur: right }
  }
  data.splice(i, remove, ...(note ? [note] : []))
  return data
}

export function layout(draft: Draft[], width: number, shift: number, fifths = 0) {
  if (
    !Number.isInteger(width) ||
    width < 2 ||
    width > 12 ||
    !Number.isInteger(shift) ||
    Math.abs(shift) > 24
  )
    throw Error(tr('editor.checkTheTimeSignatureAndTransposition'))
  const result: Step[] = []
  let time = 0
  for (const d of draft) {
    const midi = d.midi === null ? null : d.midi + shift
    if (midi !== null && (!Number.isInteger(midi) || midi < 0 || midi > 127))
      throw Error(tr('editor.transpositionExceedsTheMidiRange'))
    const duration = Math.round(d.length * 960)
    let rest = duration,
      markIndex = 0,
      tieIn = false
    if (!Number.isFinite(rest) || rest < 1 || rest > 256 * 960)
      throw Error(tr('editor.invalidDuration'))
    if (d.tieIn) {
      const previous = result.at(-1)
      if (!previous || !samePitches(previous, d, shift))
        throw Error(tr('editor.checkThatTheTiedNotesHave'))
      previous.tieOut = tieIn = true
    }
    while (rest > 0) {
      const elapsed = duration - rest
      let marks: Marking | undefined = elapsed === 0 ? d : undefined
      if (elapsed && d.tieMarks?.[markIndex]?.tick === elapsed) marks = d.tieMarks[markIndex++]
      const next = d.tieMarks?.[markIndex]?.tick ?? duration
      const offset = time % (width * 960),
        ticks = Math.min(
          width * 960 - offset,
          rest,
          Number.isInteger(next) && next > elapsed ? next - elapsed : rest,
        ),
        tieOut = midi !== null && ticks < rest
      const move = (v: number) => {
        if (!Number.isInteger(v) || v + shift < 0 || v + shift > 127)
          throw Error(tr('editor.extraNoteOutsideTheMidiRange'))
        return v + shift
      }
      result.push({
        ...(d.chord?.length ? { chord: d.chord.map(move) } : {}),
        ...(marks
          ? {
              fingering:
                midi !== null && !(shift % 12) && validFinger(marks.fingering)
                  ? marks.fingering
                  : undefined,
              harmony: transposeHarmony(marks.harmony, shift, fifths),
            }
          : {}),
        ...(!elapsed
          ? {
              lyric: d.lyric,
              expression: d.expression,
              dynamic: d.dynamic,
              tempo: d.tempo,
              ornament: d.ornament,
              grace: d.grace === undefined ? undefined : move(d.grace),
            }
          : {}),
        bar: String(1 + Math.floor(time / 960 / width)),
        offset: offset / 960,
        start: time / 960,
        length: ticks / 960,
        unit: 1,
        beats: width,
        fifths,
        midi,
        clef: d.clef,
        tuplet: d.tuplet === 3 ? 3 : undefined,
        chordNames: d.chord?.map((m, i) =>
          !shift && d.chordNames?.[i] ? d.chordNames[i] : pitchName(move(m), fifths),
        ),
        name: midi === null ? '休止' : !shift && d.spelling ? d.spelling : pitchName(midi, fifths),
        tieIn,
        tieOut,
        slur: fragmentSlur(d.slur ?? '', elapsed > 0, ticks < rest),
      })
      if (result.length > 5000) throw Error(tr('editor.eventLimit', { v0: result.at(-1)!.bar }))
      time += ticks
      rest -= ticks
      tieIn = tieOut
    }
  }
  let triplet = 0
  for (const s of result) {
    if (triplet && (!s.offset || s.tuplet !== 3))
      throw Error(tr('editor.tripletAcrossBar', { v0: s.bar }))
    if (s.tuplet === 3) triplet = (triplet + 1) % 3
  }
  if (triplet) throw Error(tr('editor.incompleteTriplet', { v0: result.at(-1)!.bar }))
  return result
}
export function toXml(steps: Step[], bpm: number) {
  const esc = (s: string) =>
    s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
  const pitched = ({ step, alter, octave }: ReturnType<typeof writtenPitch>) => {
    return `<pitch><step>${step}</step><alter>${alter}</alter><octave>${octave}</octave></pitch>`
  }
  let xml =
    '<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Studio</part-name></score-part></part-list><part id="P1">'
  for (const [i, s] of steps.entries()) {
    if (!s.offset) {
      if (i) xml += '</measure>'
      xml += '<measure number="' + esc(s.bar) + '">'
    }
    const previous = steps[i - 1]
    const attrs = []
    if (!previous) attrs.push('<divisions>960</divisions>')
    if (!previous || s.fifths !== previous.fifths)
      attrs.push('<key><fifths>' + (s.fifths ?? 0) + '</fifths></key>')
    if (!previous || s.beats !== previous.beats || s.unit !== previous.unit)
      attrs.push(
        '<time><beats>' + (s.beats ?? 4) + '</beats><beat-type>' + 4 / s.unit + '</beat-type></time>',
      )
    if (!previous || s.clef !== previous.clef) {
      const [sign, line] = { treble: ['G', 2], bass: ['F', 4], alto: ['C', 3], tenor: ['C', 4] }[
        s.clef ?? 'treble'
      ]
      attrs.push('<clef><sign>' + sign + '</sign><line>' + line + '</line></clef>')
    }
    if (attrs.length) xml += '<attributes>' + attrs.join('') + '</attributes>'
    if (!i) xml += '<sound tempo="' + bpm + '"/>'
    if (s.dynamic && /^(ppp|pp|p|mp|mf|f|ff|fff|sfz)$/.test(s.dynamic))
      xml +=
        '<direction><direction-type><dynamics><' +
        s.dynamic +
        '/></dynamics></direction-type></direction>'
    if (s.expression)
      xml +=
        '<direction><direction-type><words>' +
        esc(s.expression) +
        '</words></direction-type></direction>'
    if (s.tempo && Number.isFinite(s.tempo)) xml += '<sound tempo="' + s.tempo + '"/>'
    xml += harmonyXML(s.harmony)
    if (s.grace !== undefined) xml += '<note><grace/>' + pitched(writtenPitch(s.grace)) + '</note>'
    for (const [j, n] of [s.midi, ...(s.chord ?? [])].entries()) {
      const pitch = n === null ? null : writtenPitch(n, j ? s.chordNames?.[j - 1] : s.name)
      const rest =
        !s.offset && s.length === (s.beats ?? 4) * s.unit ? '<rest measure="yes"/>' : '<rest/>'
      xml +=
        '<note>' +
        (j ? '<chord/>' : '') +
        (pitch ? pitched(pitch) : rest) +
        '<duration>' +
        Math.round(s.length * 960) +
        '</duration>' +
        (s.tieIn ? '<tie type="stop"/>' : '') +
        (s.tieOut ? '<tie type="start"/>' : '')
      if (pitch?.explicit) xml += '<accidental>natural</accidental>'
      if (s.tuplet === 3)
        xml +=
          '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
      // MusicXML separates ties used for playback from those printed on paper.
      let notations = (s.tieIn ? '<tied type="stop"/>' : '') + (s.tieOut ? '<tied type="start"/>' : '')
      if (!j) {
        if (slurStop(s.slur)) notations += '<slur type="stop"/>'
        if (slurStart(s.slur)) notations += '<slur type="start"/>'
        const ornament =
          s.ornament && /^(trill-mark|turn|mordent|inverted-mordent)$/.test(s.ornament)
            ? '<ornaments><' + s.ornament + '/></ornaments>'
            : ''
        const finger =
          n !== null && validFinger(s.fingering)
            ? '<technical><fingering>' + s.fingering + '</fingering></technical>'
            : ''
        notations += ornament + finger
      }
      if (notations) xml += '<notations>' + notations + '</notations>'
      if (!j && s.lyric) xml += '<lyric><text>' + esc(s.lyric) + '</text></lyric>'
      xml += '</note>'
    }
  }
  return xml + '</measure></part></score-partwise>'
}
