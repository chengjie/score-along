import { readHarmony, transposeHarmony } from './scoreMarks'

export type Marking = {
  chord?: number[]
  fingering?: number
  harmony?: string
  lyric?: string
  dynamic?: string
  expression?: string
  tempo?: number
  ornament?: string
  grace?: number
}
export type Step = Marking & {
  bar: string
  start: number
  length: number
  offset: number
  midi: number | null
  name: string
  tieIn: boolean
  tieOut: boolean
  slur: string
  unit: number
  beats?: number
  fifths?: number
  chordNames?: string[]
  clef?: 'treble' | 'bass' | 'alto' | 'tenor'
  tuplet?: number
}

export function slurStart(mark?: string) {
  return mark === '连奏起' || mark === '连奏止起'
}
export function slurStop(mark?: string) {
  return mark === '连奏止' || mark === '连奏止起'
}

// A new rest breaks a slur. Deleting an interior note just shortens it.
// A shared endpoint can still belong to the slur on its other side.
export function trimSlur(left?: string, mark?: string, right?: string, rest = true) {
  const split = rest && mark === '连奏'
  if (split || slurStop(mark)) left = left === '连奏' || slurStop(left) ? '连奏止' : undefined
  if (split || slurStart(mark)) right = right === '连奏' || slurStart(right) ? '连奏起' : undefined
  return { left, right }
}

// Split a written note across barlines without starting a new slur at each tie.
export function fragmentSlur(mark: string, continued: boolean, split: boolean) {
  if (mark === '连奏止起' && (continued || split)) return !continued ? '连奏止' : split ? '' : '连奏起'
  if ((continued && mark === '连奏起') || (split && mark === '连奏止')) return '连奏'
  return mark
}

// A chord is one event. Its slur endpoints may be on any of its heads.
function readSlur(el: Element, previous: string | undefined, chord = false) {
  const start = !!el.querySelector('slur[type="start"]') || (chord && slurStart(previous))
  const stop = !!el.querySelector('slur[type="stop"]') || (chord && slurStop(previous))
  if (start) return stop ? '连奏止起' : '连奏起'
  if (stop) return '连奏止'
  return previous === '连奏' || slurStart(previous) ? '连奏' : ''
}

const natural: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
function numberOf(el: Element, path: string, fallback: number) {
  const raw = el.querySelector(path)?.textContent?.trim()
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!raw || !Number.isFinite(n)) throw Error('谱面数值无效')
  return n
}
export function pitch(step: string, alter: number, octave: number) {
  if (
    !Object.hasOwn(natural, step) ||
    !Number.isInteger(alter) ||
    Math.abs(alter) > 2 ||
    !Number.isInteger(octave)
  )
    throw Error('音符缺少有效音高或使用微分音')
  const midi = 12 * (octave + 1) + natural[step] + alter
  if (midi < 0 || midi > 127) throw Error('音符超出 MIDI 范围')
  return { midi, name: step + ['𝄫', '♭', '', '♯', '𝄪'][alter + 2] + octave }
}
// A spelling is valid only for the pitch it describes. Edits and old archives
// can contain the MIDI value alone, so always have a deterministic fallback.
export function writtenPitch(midi: number, name?: string) {
  const match = /^([A-G])(𝄫|♭|♮|♯|𝄪)?(-?\d+)$/.exec(name ?? '')
  if (match) {
    const [, step, mark, number] = match
    const alter = mark ? ['𝄫', '♭', '♮', '♯', '𝄪'].indexOf(mark) - 2 : 0
    const octave = Number(number)
    if (12 * (octave + 1) + natural[step] + alter === midi)
      return { step, alter, octave, explicit: mark === '♮' }
  }
  const step = 'CCDDEFFGGAAB'[midi % 12]
  return {
    step,
    alter: (midi % 12) - natural[step],
    octave: Math.floor(midi / 12) - 1,
    explicit: false,
  }
}
type Transposition = { semitones: number; degrees: number }
function transposition(el: Element): Transposition {
  const semitones = numberOf(el, 'chromatic', NaN)
  const degrees = numberOf(el, 'diatonic', semitones === 0 ? 0 : NaN)
  const octaves = numberOf(el, 'octave-change', 0)
  if (el.querySelector('double') || ![degrees, semitones, octaves].every(Number.isSafeInteger))
    throw Error('移调谱需要完整的整数音级与半音数，暂不支持八度叠奏。请导出实音谱。')
  return { semitones: semitones + 12 * octaves, degrees: degrees + 7 * octaves }
}
const accidentals = new Map([
  ['sharp', 1],
  ['flat', -1],
  ['natural', 0],
  ['double-sharp', 2],
  ['sharp-sharp', 2],
  ['flat-flat', -2],
  ['natural-sharp', 1],
  ['natural-flat', -1],
])
function readPitch(el: Element, move: Transposition) {
  const step = el.querySelector('pitch > step')?.textContent?.trim() ?? ''
  const octave = numberOf(el, 'pitch > octave', NaN)
  const alter = numberOf(el, 'pitch > alter', 0)
  const written = pitch(step, alter, octave)
  const mark = el.querySelector('accidental')?.textContent?.trim()
  if (mark && accidentals.get(mark) !== alter)
    throw Error('升降记号与实际音高不一致或暂不支持，请检查音符的 alter 和 accidental。')

  // Convert both coordinates. Semitones alone cannot distinguish e.g. a
  // sounding B-flat from A-sharp when transposing a clarinet part.
  const letters = 'CDEFGAB'
  const degree = letters.indexOf(step) + move.degrees
  const letter = letters[((degree % 7) + 7) % 7]
  const register = octave + Math.floor(degree / 7)
  const delta = written.midi + move.semitones - 12 * (register + 1) - natural[letter]
  const note = pitch(letter, delta, register)
  if (mark === 'natural' && delta === 0) note.name = letter + '♮' + register
  return note
}

function readClef(el: Element): Step['clef'] {
  const sign = el.querySelector('sign')?.textContent?.trim()
  const line = numberOf(el, 'line', sign === 'G' ? 2 : sign === 'F' ? 4 : 3)
  if (numberOf(el, 'clef-octave-change', 0) !== 0)
    throw Error('暂不支持八度谱号，请导出常规谱号的实音谱。')
  if (sign === 'G' && line === 2) return 'treble'
  if (sign === 'F' && line === 4) return 'bass'
  if (sign === 'C' && line === 3) return 'alto'
  if (sign === 'C' && line === 4) return 'tenor'
  throw Error('暂不支持该谱号或线位，请使用高音、低音、中音或次中音谱号。')
}

function sameChord(a: Step, b: Step) {
  const pitches = (s: Step) => [...(s.chord ?? [])].sort((x, y) => x - y).join(',')
  return pitches(a) === pitches(b)
}

function readTuplet(note: Element) {
  const ratio = note.querySelector('time-modification')
  if (!ratio && !note.querySelector('notations > tuplet')) return 1
  if (ratio && numberOf(ratio, 'actual-notes', 0) === 3 && numberOf(ratio, 'normal-notes', 0) === 2)
    return 3
  throw Error('暂只支持三个音占两个音时值的三连音，请检查连音比例。')
}
export function parseMusicXML(xml: string): Step[] {
  if (xml.length > 2_000_000 || /<!ENTITY|<!DOCTYPE[^>]*\[/i.test(xml))
    throw Error('不支持大型谱面或自定义实体')
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement
  if (root.localName !== 'score-partwise' || root.querySelector('parsererror'))
    throw Error('请选择未压缩的 score-partwise MusicXML')
  if (
    root.querySelectorAll('part').length !== 1 ||
    root.querySelector('backup') ||
    new Set([...root.querySelectorAll('note > voice')].map((v) => v.textContent?.trim())).size > 1
  )
    throw Error('暂不支持多声部或和弦，请单独导出一条旋律声部。')
  if (root.querySelector('unpitched')) throw Error('暂不支持无固定音高的打击乐谱。')
  if (root.querySelector('repeat, ending, measure-repeat')) throw Error('请先展开反复记号。')
  if (root.querySelector('octave-shift')) throw Error('暂不支持八度移位线，请导出实音谱。')
  const result: Step[] = []
  let marks: Marking = {}
  let start = 0,
    div = 0,
    ordinal = 0,
    beats = 4,
    writtenFifths = 0,
    move = { semitones: 0, degrees: 0 },
    fifths = 0,
    clef: Step['clef'] = 'treble',
    unit = 1
  for (const measure of root.querySelectorAll('part > measure')) {
    const offset = start
    const first = result.length
    // Resolve symbols by position after reading the measure. MusicXML offsets
    // may point backwards, and an offset between attacks must not drift to the
    // next note. Quantize only for floating-point divisions, not to a beat.
    const symbols = new Map<number, string>()
    const at = (time: number) => Math.round(time * 1e8)
    ordinal++
    const bar =
      measure.getAttribute('number')?.trim() ||
      (ordinal === 1 && measure.getAttribute('implicit') === 'yes' ? '0' : String(ordinal))
    for (const el of measure.children) {
      if (el.localName === 'attributes') {
        div = numberOf(el, 'divisions', div)
        if (el.querySelector('divisions') && div <= 0) throw Error('divisions 必须为正数')
        if (['time', 'key', 'clef', 'transpose'].some((tag) => el.querySelectorAll(tag).length > 1))
          throw Error('同一谱表有多个拍号、调号、谱号或移调设置，请分声部导出。')
        const key = el.querySelector('key')
        if (key) {
          writtenFifths = numberOf(key, 'fifths', NaN)
          if (
            !Number.isInteger(writtenFifths) ||
            Math.abs(writtenFifths) > 7 ||
            key.querySelector('key-step, key-octave')
          )
            throw Error('暂只支持七个升降号以内的常规调号。')
        }
        const transpose = el.querySelector('transpose')
        if (transpose) move = transposition(transpose)
        // One fifth is seven semitones and four diatonic steps. Octave
        // changes therefore cancel out of the key-signature calculation.
        fifths = writtenFifths + 7 * move.semitones - 12 * move.degrees
        if (Math.abs(fifths) > 7) throw Error('移调后超出七个升降号，请换用等音调号或导出实音谱。')
        const time = el.querySelector('time')
        if (time) {
          if (
            time.querySelectorAll('beats').length !== 1 ||
            time.querySelectorAll('beat-type').length !== 1 ||
            time.querySelector('senza-misura, interchangeable') ||
            time.querySelector('beats')?.textContent?.includes('+')
          )
            throw Error('暂不支持混合或自由拍号，请分段导出单一拍号。')
          beats = numberOf(time, 'beats', NaN)
          const denominator = numberOf(time, 'beat-type', NaN)
          if (
            !Number.isInteger(beats) ||
            beats < 1 ||
            beats > 64 ||
            ![1, 2, 4, 8, 16, 32, 64].includes(denominator)
          )
            throw Error('拍号无效，请检查每小节拍数和拍号分母。')
          unit = 4 / denominator
        }
        const sign = el.querySelector('clef')
        if (sign) clef = readClef(sign)
        continue
      }
      if (el.localName === 'harmony') {
        const h = readHarmony(el)
        if (h && (!h.offset || div > 0)) {
          const symbol = transposeHarmony(h.name, move.semitones, fifths)
          if (symbol) symbols.set(at(start - offset + (h.offset ? h.offset / div : 0)), symbol)
        }
        continue
      }
      if (el.localName === 'direction' || el.localName === 'sound') {
        const words = el.querySelector('words')?.textContent?.trim(),
          dyn = el.querySelector('dynamics')?.firstElementChild?.localName
        const tempo = Number(
          el.getAttribute('tempo') ||
            el.querySelector('sound')?.getAttribute('tempo') ||
            el.querySelector('per-minute')?.textContent,
        )
        if (words) marks.expression = words.slice(0, 64)
        if (dyn) marks.dynamic = dyn
        if (tempo >= 10 && tempo <= 400) marks.tempo = tempo
        continue
      }
      if (el.localName !== 'note' && el.localName !== 'forward') continue
      if (el.querySelector('grace')) {
        if (marks.grace !== undefined || el.querySelector('chord, rest'))
          throw Error('暂不支持连续倚音或倚音和弦，请先展开装饰音。')
        marks.grace = readPitch(el, move).midi
        continue
      }
      const length = numberOf(el, 'duration', 0) / div
      if (!(div > 0 && length >= 1e-7 && length <= 256)) throw Error('时值或 divisions 无效')
      const silent = el.localName === 'forward' || !!el.querySelector('rest')
      if (silent && el.querySelector('pitch')) throw Error('同一音符不能同时包含音高和休止符。')
      const data = silent ? { name: '休止', midi: null } : readPitch(el, move)
      const tieIn = !!el.querySelector('tie[type="stop"], tied[type="stop"], tied[type="continue"]')
      const tieOut = !!el.querySelector('tie[type="start"], tied[type="start"], tied[type="continue"]')
      const tuplet = readTuplet(el)
      const prev = result.at(-1)
      if (el.querySelector('chord')) {
        if (
          !prev ||
          result.length === first ||
          prev.midi === null ||
          !el.querySelector('pitch') ||
          data.midi === null ||
          prev.bar !== bar ||
          Math.abs(prev.length - length) > 1e-6
        )
          throw Error('暂不支持多声部中缺少首音或时值不等的和弦。')
        if (tieIn !== prev.tieIn || tieOut !== prev.tieOut)
          throw Error('暂不支持和弦中只有部分音延音，请拆分声部。')
        if (el.querySelector('time-modification') && tuplet !== prev.tuplet)
          throw Error('同一和弦内的连音比例必须相同。')
        prev.chord ??= []
        if (prev.chord.length >= 11) throw Error('和弦超过 12 音')
        prev.chord.push(data.midi)
        prev.chordNames ??= []
        prev.chordNames.push(data.name)
        prev.slur = readSlur(el, prev.slur, true)
        continue
      }
      if (!silent) {
        const finger = el
          .querySelector(
            'notations > technical > fingering:not([alternate="yes"]):not([substitution="yes"])',
          )
          ?.textContent?.trim()
        if (finger && /^[1-5]$/.test(finger)) marks.fingering = Number(finger)
      }
      const lyric = el.querySelector('lyric > text')?.textContent
      if (lyric) marks.lyric = lyric.slice(0, 64)
      const ornament = el.querySelector('ornaments')?.firstElementChild?.localName
      if (ornament) marks.ornament = ornament
      if (
        (silent && tieOut) ||
        !!prev?.tieOut !== tieIn ||
        (tieIn && (data.midi === null || prev?.midi !== data.midi))
      )
        throw Error('延音线的音高或起止位置不匹配')
      result.push({
        ...data,
        ...marks,
        bar,
        offset: start - offset,
        start,
        length,
        tieIn,
        tieOut,
        slur: readSlur(el, prev?.slur),
        unit,
        beats,
        fifths,
        clef,
        tuplet,
      })
      marks = {}
      start += length
      if (result.length > 5000) throw Error('请分段导入，每段不超过 5000 个音符')
    }
    let triplet = 0
    for (let i = first; i < result.length; i++) {
      const note = result[i]
      const symbol = symbols.get(at(note.offset))
      if (symbol) note.harmony = symbol
      if (note.tieIn && !sameChord(result[i - 1], note))
        throw Error('延音线两端的和弦音高不一致，请拆分声部。')
      if (note.tuplet === 3) triplet = (triplet + 1) % 3
      if (triplet && (note.tuplet !== 3 || i === result.length - 1))
        throw Error('当前仅支持小节内连续三个音符或休止符组成的三连音。')
    }
  }
  if (!result.length || result.at(-1)?.tieOut) throw Error('谱面为空或延音线未结束')
  return result
}
export function advance(
  beat: number,
  ms: number,
  bpm: number,
  from: number,
  to: number,
  loop: boolean,
) {
  if (to <= from) return from
  const next = beat + (ms * bpm) / 60000
  return next < to ? next : loop ? from + ((next - from) % (to - from)) : to
}
export function atBeat(steps: Step[], beat: number) {
  let lo = 0,
    hi = steps.length
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (steps[mid].start <= beat) lo = mid
    else hi = mid
  }
  return lo
}

// The right edge is exclusive. On stop, keep the last occupied beat highlighted.
export function beatNumber(s: Step, position: number) {
  const elapsed = Math.min(Math.max(0, position - s.start), s.length)
  const units = (s.offset + elapsed) / s.unit
  if (elapsed >= s.length - 1e-9) return Math.max(1, Math.ceil(units - 1e-9))
  return Math.floor(units + 1e-9) + 1
}
