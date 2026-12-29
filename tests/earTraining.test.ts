import { expect, it } from 'vitest'
import {
  degreeName,
  earConfig,
  earDrill,
  earLabel,
  earLevels,
  earNotes,
  earRound,
  validEarAnswer,
  validEarConfig,
  type EarMode,
  type EarQuestion,
} from '../src/learning/earTraining'

function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const configs = (Object.keys(earLevels) as EarMode[]).flatMap((mode) =>
  earLevels[mode].map((_, level) => earConfig(mode, level)),
)
const different = (round: EarQuestion[]) =>
  round.every(
    ({ root, answer }, i) => !i || round[i - 1].root !== root || round[i - 1].answer !== answer,
  )
const empty = { weak: [], mastered: [] }

it('两项专项不会固定交替，保持题量均衡且同一答案不连出三次', () => {
  const c = { ...earConfig('degree'), choices: [0, 4] }
  const random = seeded(531)
  const orders = new Set<string>()
  for (let i = 0; i < 80; i++) {
    const answers = earDrill(c, random).map((q) => q.answer)
    expect(answers).toHaveLength(5)
    expect([2, 3]).toContain(answers.filter((v) => v === 0).length)
    expect(answers.some((v, j) => v === answers[j - 1] && v === answers[j - 2])).toBe(false)
    orders.add(answers.join(','))
  }
  expect(orders.size).toBeGreaterThan(4)
})

it('听高低的方向、同音和各级半音差与选项一致', () => {
  for (const [level, step] of [4, 2, 1].entries()) {
    const c = earConfig('height', level)
    expect(c.choices.map((v) => earLabel(c, v))).toEqual(['更低', '一样高', '更高'])
    expect(c.choices.map((v) => earNotes(c, 64, v))).toEqual([
      [64, 64 - step],
      [64, 64],
      [64, 64 + step],
    ])
  }
})

it('听唱名覆盖跨八度、升降音、十二个随机调和无参考音模式', () => {
  const scale = [0, 2, 4, 5, 7, 9, 11]
  const chromatic = Array.from({ length: 12 }, (_, i) => i)
  const pools = [
    [0, 4, 7],
    [0, 2, 4, 7, 9],
    scale,
    [-5, -3, -1, ...scale, 12, 14, 16],
    chromatic,
    scale,
    chromatic,
  ]
  for (const [level, choices] of pools.entries()) {
    const c = earConfig('degree', level)
    expect(c.choices).toEqual(choices)
    for (const v of choices) expect(earNotes(c, 60, v)).toEqual(level === 6 ? [60 + v] : [60, 60 + v])
  }
  const c = earConfig('degree', 3)
  expect([-5, 7, 16].map((v) => earLabel(c, v))).toEqual(['低音 5', '5', '高音 3'])
  expect([-5, 7, 16].map(degreeName)).toEqual(['Sol', 'Sol', 'Mi'])
  expect(earLabel(earConfig('degree', 4), 1)).toBe('♯1')
  expect(earLabel(earConfig('degree', 6), 0)).toBe('C')
  const random = seeded(8)
  const roots = Array.from({ length: 50 }, () => earRound(earConfig('degree', 5), undefined, random))
    .flat()
    .map((q) => q.root)
  expect(new Set(roots)).toEqual(new Set(chromatic.map((k) => 60 + k)))
})

it('辨音程从同一根音按指定方向发声，上下行同名音程跨度相等', () => {
  for (const level of [0, 1, 2, 3]) {
    const c = earConfig('interval', level)
    const intervals = level < 2 ? [3, 4, 7] : Array.from({ length: 12 }, (_, i) => i + 1)
    expect(c.choices).toEqual(intervals)
    expect([3, 4, 7].map((v) => earLabel(c, v))).toEqual(['小三度', '大三度', '纯五度'])
    for (const v of intervals) expect(earNotes(c, 72, v)).toEqual([72, 72 + (level % 2 ? -v : v)])
  }
})

it('所有级别按所选八度与调性出题，生成的答案通过同一套历史校验', () => {
  const random = seeded(81)
  for (const c of configs) {
    for (const octave of [3, 4, 5]) {
      const tonic = c.mode === 'degree' && c.level < 5 ? 11 : 0
      const target = { ...c, octave, tonic }
      const base = 12 * (octave + 1)
      const low = base + (c.mode === 'height' ? 4 : c.mode === 'degree' ? tonic : (c.level % 2) * 12)
      const high = low + (c.mode === 'degree' ? (c.level === 5 ? 11 : 0) : 7)
      const example = { answer: c.choices[0], choice: c.choices[1] }
      for (const root of [low - 1, low, high, high + 1]) {
        expect(validEarAnswer(target, { ...example, root })).toBe(root >= low && root <= high)
      }
      for (const q of earRound(target, empty, random)) {
        expect(q.root >= low && q.root <= high).toBe(true)
        expect(validEarAnswer(target, { ...q, choice: example.choice })).toBe(true)
      }
    }
  }
})

it('自由训练每组五题，无历史或无匹配项的每日练耳每组十题，均衡抽题且不连出同一题', () => {
  const random = seeded(675)
  for (const c of [...configs, { ...earConfig('degree'), choices: [0, 7] }]) {
    for (const focus of [undefined, empty, { weak: [42], mastered: [99] }]) {
      for (let n = 0; n < 10; n++) {
        const round = earRound(c, focus, random)
        const counts = c.choices.map((v) => round.filter((q) => q.answer === v).length)
        expect(round).toHaveLength(focus ? 10 : 5)
        expect(counts.reduce((sum, count) => sum + count)).toBe(round.length)
        expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1)
        expect(different(round)).toBe(true)
      }
    }
  }
})

it('每日练耳的薄弱项、普通项和已掌握项均可用时按 5、3、2 出题', () => {
  const random = seeded(123)
  for (const c of configs) {
    const weak = c.choices.slice(0, c.choices.length > 3 ? 2 : 1)
    const mastered = c.choices.slice(-1)
    const other = c.choices.slice(weak.length, -1)
    for (let n = 0; n < 10; n++) {
      const round = earRound(c, { weak, mastered }, random)
      const count = (pool: number[]) => round.filter((q) => pool.includes(q.answer)).length
      expect(round).toHaveLength(10)
      expect([weak, other, mastered].map(count)).toEqual([5, 3, 2])
      expect(different(round)).toBe(true)
    }
  }
})

it('固定主音仅有一项掌握或薄弱时，复习位与普通位也不连续重复', () => {
  const c = earConfig('degree')
  for (const focus of [
    { weak: [], mastered: [0] },
    { weak: [0], mastered: [] },
  ]) {
    for (const random of [() => 0, () => 0.99, seeded(7)]) {
      expect(different(earRound(c, focus, random))).toBe(true)
    }
  }
})

it('拒绝未定义或有歧义的自选范围、非法调性、越界音区和无效历史答案', () => {
  const c = earConfig('degree')
  for (const fields of [
    { mode: 'constructor' },
    { mode: 'ear' },
    { level: 0.5 },
    { level: 7 },
    { tonic: -1 },
    { tonic: 12 },
    { octave: 2 },
    { octave: 6 },
    { extra: 1 },
    { choices: [] },
    { choices: [0] },
    { choices: [0, 0] },
    { choices: [7, 4] },
    { choices: [4, 11] },
    { choices: new Array(2) },
  ])
    expect(validEarConfig({ ...c, ...fields })).toBe(false)
  for (const fixed of [
    earConfig('height'),
    earConfig('interval'),
    earConfig('degree', 5),
    earConfig('degree', 6),
  ]) {
    expect(validEarConfig({ ...fixed, tonic: 1 })).toBe(false)
  }
  expect(() => earRound({ ...c, choices: [0] })).toThrow()
  const narrow = { ...c, choices: [0, 4] }
  const a = { root: 60, answer: 0, choice: 4 }
  expect(validEarAnswer(narrow, a)).toBe(true)
  for (const bad of [
    null,
    a.root,
    { ...a, root: 60.5 },
    { ...a, answer: 7 },
    { ...a, choice: 7 },
    { ...a, choice: '4' },
    { ...a, audio: 'test' },
    [a],
  ])
    expect(validEarAnswer(narrow, bad)).toBe(false)
})
