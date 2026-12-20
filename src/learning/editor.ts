import { writtenPitch, type Step, type Marking } from './score'
import { harmonyXML, transposeHarmony, validFinger } from './scoreMarks'
import { keyFor, pitchName, degreeName } from './notation'
import { label } from '../music'
export type Draft = Marking & {
  midi: number | null
  length: number
  clef?: Step['clef']
  spelling?: string
  tuplet?: number
  tieIn?: boolean
  chordNames?: string[]
  // The editor merges a tie chain into a single duration. Keep any original
  // changes of symbol or finger at their offsets within that duration.
  tieMarks?: (Pick<Marking, 'fingering' | 'harmony'> & { tick: number })[]
}
const white = [0, 2, 4, 5, 7, 9, 11]
export function readNumbers(s: string, root: number) {
  const raw = s
    .trim()
    .split(/[\s|｜]+/)
    .filter(Boolean)
  if (!raw.length || raw.length > 2500) throw Error('请输入 1～2500 个音符。')
  const out: Draft[] = []
  for (const text of raw) {
    if (text === '-' && out.length) {
      out[out.length - 1].length++
      continue
    }
    const match = /^([#b♯♭]?)([0-7])([',]*)(?::(\d*\.?\d+))?$/.exec(text)
    if (!match) throw Error('无法读取 ' + text.slice(0, 16))
    const [, a, v, oct, d] = match
    if (+v === 0 && (a || oct)) throw Error('休止符不能带升降或八度记号。')
    const midi =
      +v === 0
        ? null
        : root +
          white[+v - 1] +
          (a ? ('b♭'.includes(a) ? -1 : 1) : 0) +
          [...oct].reduce((n, c) => n + (c === "'" ? 12 : -12), 0)
    const length = Number(d ?? 1)
    if ((midi !== null && (midi < 0 || midi > 127)) || length < 0.0625 || length > 32)
      throw Error('音域或时值超限')
    const spelling = midi === null ? undefined : degreeName(midi, keyFor(root), +v)
    out.push({ midi, length, spelling })
  }
  return out
}
export function pdfNumbers(text: string) {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => /^[0-7\s|｜#b♯♭',.:–-]+$/.test(s) && /[0-7]/.test(s) && /[\s|｜]/.test(s))
    .join(' ')
    .replaceAll('–', '-')
}
export function flatten(steps: Step[]) {
  const out: Draft[] = []
  for (const s of steps) {
    if (s.tieIn && out.length && s.tuplet !== 3 && out.at(-1)?.tuplet !== 3) {
      const first = out[out.length - 1]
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
export function layout(draft: Draft[], width: number, shift: number, fifths = 0) {
  if (
    !Number.isInteger(width) ||
    width < 2 ||
    width > 12 ||
    !Number.isInteger(shift) ||
    Math.abs(shift) > 24
  )
    throw Error('请检查拍号与移调。')
  const result: Step[] = []
  let time = 0
  for (const d of draft) {
    const midi = d.midi === null ? null : d.midi + shift
    if (midi !== null && (!Number.isInteger(midi) || midi < 0 || midi > 127))
      throw Error('移调后超出 MIDI 范围。')
    const duration = Math.round(d.length * 960)
    let rest = duration,
      markIndex = 0,
      tieIn = false
    if (!Number.isFinite(rest) || rest < 1 || rest > 256 * 960) throw Error('无效时值')
    if (d.tieIn) {
      const previous = result.at(-1)
      if (
        !previous ||
        midi === null ||
        previous.midi !== midi ||
        (previous.chord ?? []).join() !== (d.chord ?? []).map((n) => n + shift).join()
      )
        throw Error('请检查三连音延音线两端的音高。')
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
          throw Error('附加音超出 MIDI 范围')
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
        ...(!tieIn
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
        slur: '',
      })
      if (result.length > 5000) throw Error('最多 5000 个事件。')
      time += ticks
      rest -= ticks
      tieIn = tieOut
    }
  }
  let triplet = 0
  for (const s of result) {
    if (triplet && (!s.offset || s.tuplet !== 3)) throw Error('请检查三连音分组，避免在组内换小节。')
    if (s.tuplet === 3) triplet = (triplet + 1) % 3
  }
  if (triplet) throw Error('三连音分组不完整。')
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
