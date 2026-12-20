import { fingerings, harp, label, type Reed } from '../music'
import { cell, position } from './harpDrills'
import type { Attempt, Settings } from './session'

export const courses = {
  'train-single': ['单孔训练', ['平稳单音'], '只含一个孔，保持音高和音量。留意漏气和相邻孔杂音。'],
  'train-air': ['吹吸转换', ['同孔交替'], '保持口型和孔位不变，按提示自然切换吹吸，避免猛吸。'],
  'train-move': [
    '换孔训练',
    ['相邻孔', '跨一孔', '跳两孔'],
    '保持气流方向和推键状态，平移到目标孔。自评是否准确落孔。',
  ],
  'train-slide': ['推键训练', ['按放交替'], '固定孔位和吹吸方向，按拍交替按放推键。熟练后提高速度。'],
  'train-scale': [
    '音阶训练',
    ['C 大调', 'C 自然小调', '半音阶'],
    '从本区的 C 音上行至高八度。先慢练，注意第 4 个孔的吹吸次序。',
  ],
  'train-interval': [
    '音程训练',
    ['大二度', '大三度', '纯四度', '纯五度', '纯八度'],
    '以本区 C 为基准，交替练习两个音。先预想音程距离，再按提示移动。',
  ],
  'train-breath': [
    '气息训练',
    ['平稳', '渐强', '渐弱'],
    '保持单音，麦克风距离不变。渐强或渐弱时平滑改变音量约 8 dB，量力而行。',
  ],
  'train-beat': [
    '节奏训练',
    ['每拍换气', '每两拍换气', '短音留空'],
    '跟随拍点切换吹吸。短音只吹前半拍，后半拍停气。',
  ],
  'train-art': ['技巧训练', ['吐音', '连音', '颤音', '滑音'], ''],
  'train-zone': [
    '分区训练',
    ['松键吹', '松键吸', '按键吹', '按键吸', '逐孔吹吸'],
    '逐一练习本区四个孔，留意各孔起音和音量的差别。',
  ],
} as const
export type Course = keyof typeof courses
export const courseIds = Object.keys(courses) as Course[]
export const zones = ['低音区', '中音区', '高音区']
export const axes = ['音准', '节奏', '稳定性', '换孔', '推键', '气息']
export const paceOptions = [48, 60, 72, 84, 96, 108, 120]
export const trainingNames = Object.fromEntries(courseIds.map((id) => [id, courses[id][0]]))
export type Config = { skill: Course; variant: number; zone: number; start: number; bpm: number }
export const defaults: Config = { skill: 'train-single', variant: 0, zone: 1, start: 4, bpm: 72 }
export const trainingKey = 'studio.harp.training.v1'
export function readConfig(raw: string | null): Config {
  try {
    const c = JSON.parse(raw || 'null')
    if (
      c &&
      courseIds.includes(c.skill) &&
      Number.isInteger(c.variant) &&
      c.variant >= 0 &&
      c.variant < courses[c.skill as Course][1].length &&
      [0, 1, 2].includes(c.zone) &&
      Number.isInteger(c.start) &&
      c.start >= 0 &&
      c.start < 48 &&
      Math.floor((c.start % 12) / 4) === c.zone &&
      paceOptions.includes(c.bpm)
    )
      return { skill: c.skill, variant: c.variant, zone: c.zone, start: c.start, bpm: c.bpm }
  } catch {}
  return { ...defaults }
}
export function options(skill: Course, zone: number, variant: number) {
  const first = zone * 4 + 1
  return Array.from({ length: 48 }, (_, i) => position(i)).filter((r) => {
    const offset = r.hole - first
    if (offset < 0 || offset > 3) return false
    if (skill === 'train-scale' || skill === 'train-interval')
      return offset === 0 && !r.draw && !r.slide
    if (skill === 'train-zone') return offset === 0 && Math.floor(cell(r) / 12) === variant % 4
    if (skill === 'train-move') return offset + variant + 1 < 4
    if (skill === 'train-art' && (variant === 1 || variant === 3)) return offset < 3
    return true
  })
}
export function plan(config: Config, settings: Settings) {
  const { skill, variant: v, zone, bpm } = config
  const allowed = options(skill, zone, v)
  const seed = allowed.find((r) => cell(r) === config.start) ?? allowed[0]
  const head = 4 * zone + 1
  const root = 60 + zone * 12
  let hint: string = courses[skill][2]
  const swap = { ...seed, draw: !seed.draw }
  const next = { ...seed, hole: seed.hole + 1 }
  const byPitch = (n: number) =>
    fingerings(root + n, settings.topD)
      .filter((r) => r.hole >= head && r.hole < head + 4)
      .sort((a, b) => Number(a.slide) - Number(b.slide))[0]
  const alternate = (other: Reed, n = 4) => Array.from({ length: n }, (_, i) => (i % 2 ? other : seed))
  let notes = [seed]
  let beats = 1
  let rest = false
  let manual = '按指定指法完成了吗？'
  switch (skill) {
    case 'train-single':
      beats = 4
      manual = '有没有串孔或漏气？按单音纯净度自评。'
      break
    case 'train-air':
      notes = alternate(swap)
      manual = '同孔吹吸转换是否自然？'
      break
    case 'train-move':
      notes = alternate({ ...seed, hole: next.hole + v })
      manual = '换孔落点是否准确、顺畅？'
      break
    case 'train-slide':
      notes = alternate({ ...seed, slide: !seed.slide }, 6)
      manual = '按下和松开推键是否及时、到位？'
      break
    case 'train-scale':
      notes = [
        [0, 2, 4, 5, 7, 9, 11, 12],
        [0, 2, 3, 5, 7, 8, 10, 12],
        Array.from({ length: 13 }, (_, i) => i),
      ][v].map(byPitch)
      break
    case 'train-interval':
      notes = alternate(byPitch([2, 4, 5, 7, 12][v]))
      break
    case 'train-breath':
      beats = 6
      manual = '送气是否自然，强弱变化是否平滑？'
      break
    case 'train-beat':
      notes = alternate(swap, v === 1 ? 4 : 8)
      beats = v === 1 ? 2 : 1
      rest = v === 2
      manual = '吹吸和休止是否合拍？'
      break
    case 'train-art':
      hint = [
        '每拍用舌尖轻吐一次，发短音，后半拍停气。',
        '同向平移，气流不断，平滑连接相邻两孔。',
        '保持同一个音，尝试均匀的气息波动。听感和颤动规律由你自评。',
        '同向滑至相邻孔再返回，途中保持气流，听起点和落点是否清晰。',
      ][v]
      manual = [
        '吐音是否干净、分明？',
        '两孔之间有没有明显断气？',
        '颤动是否均匀、自然？',
        '滑动中气流是否连贯、落点是否清楚？',
      ][v]
      if (v === 0) {
        notes = Array(6).fill(seed)
        rest = true
      }
      if (v === 1 || v === 3) notes = alternate(next)
      if (v === 2) beats = 5
      break
    case 'train-zone':
      notes = Array.from({ length: 4 }, (_, i) => ({ ...seed, hole: head + i })).flatMap((r) =>
        v === 4 ? [r, { ...r, draw: true }] : [r],
      )
      break
  }
  const period = 60000 / bpm
  const steps = notes.map((reed, i) => ({
    reed,
    midi: harp(reed, settings.topD),
    start: i * beats * period,
    end: (i + 1) * beats * period,
    soundEnd: (i * beats + (rest ? 0.5 : beats)) * period,
  }))
  return {
    ...settings,
    ...config,
    start: cell(seed),
    hint,
    manual,
    steps,
    period,
    beats,
    rest,
    duration: steps.length * beats * period,
  }
}
export type Plan = ReturnType<typeof plan>
export type TrainingAnswer = {
  type: 'training'
  variant: number
  bpm: number
  rating: number | null
  voicedMs: number | null
  metrics: (number | null)[]
}
export type TrainingRecord = Attempt & Settings & { skill: Course; reed: Reed; answer: TrainingAnswer }
export function trained(a: Attempt): a is TrainingRecord {
  return (
    a.kind === 'exercise' &&
    a.answer?.type === 'training' &&
    !!a.reed &&
    courseIds.includes(a.skill as Course)
  )
}
export function configOf(a: TrainingRecord): Config {
  return {
    skill: a.skill,
    start: cell(a.reed),
    zone: Math.floor((a.reed.hole - 1) / 4),
    bpm: a.answer.bpm,
    variant: a.answer.variant,
  }
}
export function trainingDetail(a: TrainingRecord) {
  const c = configOf(a)
  return [
    zones[c.zone],
    courses[c.skill][1][c.variant],
    label(a.target),
    c.bpm + ' BPM',
    a.answer.voicedMs !== null ? '实吹 ' + (a.answer.voicedMs / 1000).toFixed(2) + ' 秒' : '免麦',
    a.answer.rating !== null ? '动作自评 ' + a.answer.rating + ' 分' : '',
    ...a.answer.metrics.flatMap((m, i) =>
      m === null || i === 3 || i === 4 ? [] : [axes[i] + ' ' + m],
    ),
  ]
    .filter(Boolean)
    .join(' · ')
}
export function radar(rows: Attempt[]) {
  const data = rows.filter(trained)
  return axes.map((name, i) => {
    const values = data
      .flatMap((a) => (a.answer.metrics[i] === null ? [] : [a.answer.metrics[i]!]))
      .slice(0, 10)
    return {
      name,
      count: values.length,
      score: values.length ? Math.round(values.reduce((sum, s) => sum + s, 0) / values.length) : null,
    }
  })
}
