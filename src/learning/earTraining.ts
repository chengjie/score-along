import { tr, uiLabel } from '../i18n'
import { label } from '../music'
import { intervals } from './musicianship'

export const earModes = { height: '听高低', degree: '听唱名', interval: '辨音程' }
export type EarMode = keyof typeof earModes
export const earLevels = {
  height: ['入门 · 4 个半音', '基础 · 2 个半音', '进阶 · 1 个半音'],
  degree: [
    '入门 · 1 3 5',
    '基础 · 五声音阶',
    '七声音阶',
    '跨八度',
    '升降音',
    '随机调性',
    '无参考音 · 听音名',
  ],
  interval: ['上行 · 三种音程', '下行 · 三种音程', '上行 · 全部音程', '下行 · 全部音程'],
}

// Height uses a direction (-1, 0, 1). All other choices are semitone distances,
// independent of the key, octave, instrument and the label on the button.
export type EarConfig = {
  mode: EarMode
  level: number
  tonic: number
  octave?: number
  choices: number[]
}
export type EarQuestion = { root: number; answer: number }
export type EarAnswer = EarQuestion & { choice: number }
export const earKeys = Array.from({ length: 12 }, (_, i) => i)
const major = [0, 2, 4, 5, 7, 9, 11]
const degreePools = [
  [0, 4, 7],
  [0, 2, 4, 7, 9],
  major,
  [-5, -3, -1, ...major, 12, 14, 16],
  earKeys,
  major,
  earKeys,
]
const degrees = ['1', '♯1', '2', '♭3', '3', '4', '♯4', '5', '♭6', '6', '♭7', '7']
const solfege = ['Do', 'Di', 'Re', 'Me', 'Mi', 'Fa', 'Fi', 'Sol', 'Le', 'La', 'Te', 'Si']
// The number keys and octave dots use the written degree, independent of the language pack.
export const degreeSymbol = (value: number) => degrees[(value + 12) % 12]
export const degreeName = (value: number) => solfege[(value + 12) % 12]
export function earLabel(c: EarConfig, value: number) {
  if (c.mode === 'height')
    return [tr('earTraining.lower'), tr('earTraining.same'), tr('earTraining.higher')][value + 1]
  if (c.mode === 'interval') return uiLabel(intervals[value - 1])
  if (c.level === 6) return label(60 + value, false)
  return (
    (value < 0 ? tr('earTraining.low') : value >= 12 ? tr('earTraining.high') : '') +
    degreeSymbol(value)
  )
}
export function earConfig(mode: EarMode, level = 0): EarConfig {
  const choices =
    mode === 'degree'
      ? degreePools[level]
      : mode === 'height'
        ? [-1, 0, 1]
        : level < 2
          ? [3, 4, 7]
          : earKeys.map((v) => v + 1)
  return { mode, level, tonic: 0, choices: [...choices] }
}
export const randomKey = (c: EarConfig) => c.mode === 'degree' && c.level === 5
export const singleNote = (c: EarConfig) => c.mode === 'degree' && c.level === 6
export const descending = (c: EarConfig) => c.mode === 'interval' && c.level % 2 === 1
export function earNotes(c: EarConfig, root: number, value: number) {
  if (singleNote(c)) return [root + value]
  const step = c.mode === 'height' ? [4, 2, 1][c.level] : descending(c) ? -1 : 1
  return [root, root + step * value]
}
function roots(c: EarConfig) {
  const base = 12 * ((c.octave ?? 4) + 1)
  if (c.mode === 'degree') return randomKey(c) ? earKeys.map((k) => base + k) : [base + c.tonic]
  // The same starting notes are available for every possible answer.
  const start = base + (c.mode === 'height' ? 4 : descending(c) ? 12 : 0)
  return Array.from({ length: 8 }, (_, i) => start + i)
}
export function validEarConfig(input: unknown): input is EarConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const c = input as EarConfig
  if (
    Object.keys(c).some((k) => !['mode', 'level', 'tonic', 'octave', 'choices'].includes(k)) ||
    typeof c.mode !== 'string' ||
    !Object.hasOwn(earModes, c.mode) ||
    !Number.isInteger(c.level) ||
    !earLevels[c.mode][c.level] ||
    !earKeys.includes(c.tonic) ||
    ((c.mode !== 'degree' || c.level >= 5) && c.tonic !== 0) ||
    (c.octave !== undefined && ![3, 4, 5].includes(c.octave)) ||
    !Array.isArray(c.choices) ||
    c.choices.length < 2
  )
    return false
  const pool = earConfig(c.mode, c.level).choices
  if (c.choices.length > pool.length) return false
  for (const [i, x] of c.choices.entries()) {
    if (!pool.includes(x) || (i > 0 && x <= c.choices[i - 1])) return false
  }
  return true
}
export function validEarAnswer(c: EarConfig, input: unknown): input is EarAnswer {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false
  const a = input as EarAnswer
  return (
    Object.keys(a).every((k) => ['root', 'answer', 'choice'].includes(k)) &&
    roots(c).includes(a.root) &&
    c.choices.includes(a.answer) &&
    c.choices.includes(a.choice)
  )
}
type Focus = { weak: number[]; mastered: number[] }
function sample(items: number[], random: () => number) {
  return items[Math.floor(random() * items.length)]
}

// A strict no-repeat rule would give away the entire two-choice drill after
// the first answer. Keep the balanced counts but allow occasional doubles.
export function earDrill(c: EarConfig, random = Math.random): EarQuestion[] {
  const questions = earRound(c, undefined, random)
  const answers = questions.map((q) => q.answer)
  for (let i = answers.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[answers[i], answers[j]] = [answers[j], answers[i]]
  }
  if (answers.some((v, i) => v === answers[i - 1] && v === answers[i - 2])) return questions
  return questions.map(({ root }, i) => ({ root, answer: answers[i] }))
}

// Pull from the least-used choices, breaking ties at random. With a fixed tonic,
// placing a single weak choice in alternating slots prevents identical questions.
export function earRound(c: EarConfig, focus?: Focus, random = Math.random): EarQuestion[] {
  if (!validEarConfig(c)) throw Error(tr('earTraining.chooseAtLeastTwoValidOptions'))
  const pitches = roots(c)
  const weak = c.choices.filter((v) => focus?.weak.includes(v))
  const known = c.choices.filter((v) => focus?.mastered.includes(v))
  const other = c.choices.filter((v) => !weak.includes(v) && !known.includes(v))
  const counts = new Map<number, number>()
  const result: EarQuestion[] = []
  const offset = random() < 0.5 ? 0 : 1
  for (let i = 0; i < (focus ? 10 : 5); i++) {
    const prev = result.at(-1)
    const slot = (i + offset) % 10
    const review = slot === 3 || slot === 7
    const pool = slot % 2 === 0 ? weak : review ? known : weak.length && known.length ? other : []
    let available = pool.filter((v) => v !== prev?.answer)
    if (!available.length) available = c.choices.filter((v) => v !== prev?.answer)
    const used = (v: number) => counts.get(v) ?? 0
    const min = Math.min(...available.map(used))
    const answer = sample(
      available.filter((v) => used(v) === min),
      random,
    )
    counts.set(answer, used(answer) + 1)
    const otherRoots = pitches.filter((p) => p !== prev?.root)
    const root = sample(otherRoots.length ? otherRoots : pitches, random)
    result.push({ root, answer })
  }
  return result
}
