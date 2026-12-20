export const studies = [
  ['发声基础', '从舒适的音高轻声哼鸣，延续到开口元音，保持音高中心和音量平稳。'],
  ['音区衔接', '选择自然音区的相邻音，平滑往返。换音时听一听音色是否突然改变。'],
  ['渐强', '保持音高，用六拍平滑增加相对音量。'],
  ['渐弱', '从稳定的长音开始，逐渐收弱。'],
  ['重音', '保持同一音高，让第一和第四拍的起音更突出。'],
  ['断奏', '每拍前半发声，后半保持安静。'],
  ['连奏', '每两拍换一个音，尽量不在换音之间留下空隙。'],
  ['渐慢收束', '跟随逐渐拉长的拍子，完成最后三个音，再从容收音。'],
  ['自由速度', '在六秒内自行安排停顿与句尾收束。只观察变化，不以固定节拍打分。'],
  [
    '咬字练习',
    '六拍依次唱 ma、me、mi、mo、mu、ma，保持同一音高。辅音短、元音清晰。软件测量发声连续性与音准，清晰度请回听自评。',
  ],
] as const
export const dynamics = ['pp', 'p', 'mp', 'mf', 'f', 'ff']
export function gesture(mode: number, root: number, level: number) {
  let time = 0
  return Array.from({ length: 6 }, (_, i) => {
    const ms = mode === 7 ? 700 + 120 * i : 1000
    const step = {
      start: time,
      ms,
      note: root + ([1, 6, 7].includes(mode) ? (Math.floor(i / 2) % 2) * 2 : 0),
      accent: mode === 4 && i % 3 === 0,
      level: mode === 2 ? i : mode === 3 ? 5 - i : mode === 4 && i % 3 === 0 ? 5 : level,
    }
    time += ms
    return step
  })
}
export type Point = { t: number; db: number; midi: number | null }
export function evaluate(
  mode: number,
  root: number,
  level: number,
  frames: Point[],
  tolerance: number,
) {
  const plan = gesture(mode, root, level)
  let voiced = 0,
    good = 0,
    observed = 0,
    quiet = 0
  const bands = plan.map(() => ({ sum: 0, ms: 0 }))
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1],
      b = frames[i],
      dt = b.t - a.t
    if (dt <= 0 || dt > 120) continue
    const j = plan.findIndex((s) => a.t >= s.start && a.t < s.start + s.ms)
    if (j < 0) continue
    const step = plan[j]
    observed += dt
    if (mode === 5 && a.t >= step.start + step.ms * 0.5) {
      if (a.db < -43 && b.db < -43) quiet += dt
      continue
    }
    if (a.midi === null || b.midi === null) continue
    voiced += dt
    bands[j].sum += (dt * (a.db + b.db)) / 2
    bands[j].ms += dt
    if (Math.max(Math.abs(a.midi - step.note), Math.abs(b.midi - step.note)) * 100 <= tolerance)
      good += dt
  }
  const last = plan[5],
    duration = last.start + last.ms,
    required = mode === 5 ? duration / 2 : duration
  if (observed < duration * 0.8 || voiced < required * 0.4) return
  const db = bands.map((b) => (b.ms >= 120 ? Math.round(b.sum / b.ms) : null))
  const equivalent = db.filter((v): v is number => v !== null)
  const mean = equivalent.reduce((s, n) => s + n, 0) / equivalent.length
  const spread = Math.round(
    Math.sqrt(equivalent.reduce((s, n) => s + (n - mean) ** 2, 0) / equivalent.length),
  )
  let expression = Math.max(0, 100 - 10 * spread)
  if ([2, 3, 4].includes(mode)) {
    if (db.includes(null)) return
    const v = db as number[]
    const diff =
      mode === 4
        ? (v[0] + v[3]) / 2 - (v[1] + v[2] + v[4] + v[5]) / 4
        : (v[5] - v[0]) * (mode === 2 ? 1 : -1)
    const slips =
      mode === 4 ? 0 : v.slice(1).filter((x, i) => (x - v[i]) * (mode === 2 ? 1 : -1) < -1).length
    expression = Math.max(
      0,
      Math.min(100, Math.round((diff * 100) / (mode === 4 ? 5 : 8))) - slips * 12,
    )
  }
  if (mode === 5) expression = Math.min(100, Math.round((100 * quiet) / required))
  if ([1, 6, 7].includes(mode)) expression = Math.min(100, Math.round((100 * voiced) / required))
  const pitch = Math.min(100, Math.round((100 * good) / required))
  return {
    pitch,
    db,
    spread,
    expression,
    score: mode === 8 ? null : Math.round(0.55 * pitch + 0.45 * expression),
    coverage: Math.round((voiced / required) * 100),
  }
}
