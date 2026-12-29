import { locale } from '../i18n'
import { reviewKey } from './progress'
import type { Event } from './path'
import type { Sheet } from './scoreFiles'
import type { PerformanceRow } from './follow'
import { sameVocalSettings, vocalLabel } from './vocalShift'
const avg = (a: Event[]) => Math.round(a.reduce((t, r) => t + (r.score ?? 0), 0) / a.length)
// A title can be shared by two scores or by exercises with different pitches.
export function resultKey(e: Event) {
  const { performance, row, activity, target } = e.action
  const vocal = activity?.vocal
  if (vocal) {
    return JSON.stringify([
      e.instrument,
      target,
      activity.target,
      vocal.sheet,
      vocal.bpm,
      vocal.register,
      vocal.transpose,
      vocal.a4,
      vocal.guide,
      vocal.layout,
      vocal.start,
      vocal.end,
      vocal.mode,
    ])
  }
  const subject = performance
    ? [
        performance.sheet,
        performance.left,
        performance.right,
        performance.bpm,
        performance.mode ?? '标准跟谱',
        ...(performance.instrument === 'voice'
          ? [
              performance.register ?? 'original',
              performance.transpose ?? 0,
              performance.a4,
              performance.tolerance,
            ]
          : []),
      ]
    : row
      ? [reviewKey(row)]
      : [activity?.target, e.name]
  return JSON.stringify([e.instrument, target, ...subject])
}
export function trends(input: Event[], now: number) {
  const groups = new Map<string, Event[]>()
  for (const e of [...input].sort((a, b) => b.time - a.time)) {
    if (e.score === null || e.time > now) continue
    const id = resultKey(e)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push(e)
  }
  return [...groups.values()]
    .map((items) => {
      const recent = avg(items.slice(0, 3)),
        delta = items.length < 6 ? null : recent - avg(items.slice(3, 6))
      const days = recent < 70 ? 1 : recent < 85 ? 3 : recent >= 95 && items.length >= 6 ? 14 : 7
      const due = items[0].time + days * 86400000
      const priority = (delta !== null && delta <= -10 ? 60 : 0) + (due <= now ? 35 : 0) + 100 - recent
      return { last: items[0], recent, delta, due, priority, count: items.length }
    })
    .sort((a, b) => b.priority - a.priority)
}
export function periodSummary(
  events: Event[],
  now: number,
  month: boolean,
  previous: boolean,
  target: number,
) {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  if (month) d.setDate(1)
  else d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  const start = new Date(d),
    stop = new Date(d)
  if (month) {
    start.setMonth(d.getMonth() - Number(previous))
    stop.setMonth(start.getMonth() + 1)
  } else {
    start.setDate(d.getDate() - 7 * Number(previous))
    stop.setDate(start.getDate() + 7)
  }
  const rows = events.filter((e) => e.time >= +start && e.time < +stop && e.time <= now)
  const rated = rows.filter((r) => r.score !== null)
  const total = Math.round(rows.reduce((a, r) => a + r.duration, 0) / 60000)
  const days = new Set(rows.map((r) => new Date(r.time).toDateString())).size
  const weak = trends(rows, previous ? +stop - 1 : now)
    .filter((e) => e.recent < 85 || (e.delta !== null && e.delta <= -10))
    .slice(0, 4)
  return [
    start.toLocaleDateString(locale.value) +
      ' 至 ' +
      new Date(Math.min(now, +stop - 1)).toLocaleDateString(locale.value) +
      ' · ' +
      (month ? '月报' : '周报') +
      ' · 全部方向',
    days + ' 个练习日 · 完成 ' + rows.length + ' / ' + target + ' 次 · 计时 ' + total + ' 分钟',
    rated.length ? '有评分 ' + rated.length + ' 项 · 均分 ' + avg(rated) : '暂无评分',
    ...weak.map((t) => '建议重练 ' + t.last.name + ' · 最近 ' + t.recent + ' 分'),
  ].join('\n')
}
export function mastery(
  s: Sheet,
  rows: PerformanceRow[],
  instrument: string,
  tempo: number,
  now: number,
) {
  const history = rows
    .filter(
      (r) =>
        r.sheet === s.id &&
        r.instrument === instrument &&
        r.left === 0 &&
        r.right === s.steps.length - 1 &&
        r.time <= now &&
        r.bpm >= tempo,
    )
    .sort((a, b) => b.time - a.time)
  const latest = history[0]
  const takes =
    instrument === 'voice' && latest ? history.filter((r) => sameVocalSettings(r, latest)) : history
  const pass = takes.slice(0, 5).filter((r) => r.score >= 85)
  const days = new Set(pass.map((r) => new Date(r.time).toDateString())).size
  const memory = pass.some((r) => r.mode === '背谱考核')
  const due = takes.length && now - takes[0].time > 14 * 864e5
  const state = !takes.length
    ? '等待目标速度整曲测试'
    : takes[0].score < 85
      ? '先修复最近失误'
      : due
        ? '已超过两周，建议复测'
        : days < 2
          ? '隔日再练一次'
          : !memory
            ? '尝试背谱复测'
            : '跨日达标且已背谱'
  return {
    state: instrument === 'voice' && latest ? vocalLabel(latest) + ' · ' + state : state,
    days,
    memory,
    count: takes.length,
    latest: takes[0]?.score,
  }
}
