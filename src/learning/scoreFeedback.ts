import { tr, uiLabel } from '../i18n'
import type { NoteResult } from './follow'
import type { Step } from './score'
import { label } from '../music'

export type NoteFeedback = 'good' | 'pitch' | 'timing' | 'miss'

// The error is relative to the shifted target. In free-octave mode it
// contains only the pitch-class difference, never an inferred octave.
export function heardNote(target: number, cents: number, freeOctave: boolean) {
  return label(target + Math.sign(cents) * Math.round(Math.abs(cents) / 100), !freeOctave)
}

// Use the judge's issue flags, not rounded cents or milliseconds, to decide
// whether each dimension passed. One written tie can span several bars.
export function scoreBreakdown(steps: Step[], notes: NoteResult[]) {
  const counts = { total: 0, pitch: 0, timing: 0, duration: 0, missed: 0, extra: 0 }
  const left = notes[0]?.index
  for (const { index, issues, cents, delay, duration } of notes) {
    const step = steps[index]
    if (!step) continue
    // Each extra attack is attached to the exact written note or rest it hit.
    for (const issue of issues) if (issue === '多奏') counts.extra++
    if (step.midi === null || (index > left && step.tieIn)) continue
    counts.total++
    if (issues.includes('漏音')) {
      counts.missed++
      continue
    }
    if (cents !== null && !issues.some((i) => i === '错音' || i === '偏高' || i === '偏低'))
      counts.pitch++
    if (delay !== null && !issues.includes('抢拍') && !issues.includes('拖拍')) counts.timing++
    if (duration > 0 && !issues.includes('时值短') && !issues.includes('时值长')) counts.duration++
  }
  return counts
}

export function noteComparison(
  steps: Step[],
  note: NoteResult,
  bpm: number,
  right: number,
  left = note.index,
) {
  const { index, cents, delay, duration } = note
  if (index < left || index > right || steps[index]?.midi == null || note.issues.includes('漏音'))
    return ''
  const parts: string[] = []
  if (cents !== null)
    parts.push(
      cents === 0
        ? tr('scoreFeedback.inTune')
        : (cents > 0 ? tr('scoreFeedback.sharpBy') : tr('scoreFeedback.flatBy')) +
            Math.abs(cents) +
            tr('practiceHistory.cents'),
    )
  if (delay !== null) {
    parts.push(
      delay === 0
        ? tr('scoreFeedback.onTime')
        : (delay > 0 ? tr('harpAnalysis.lateBy') : tr('harpAnalysis.earlyBy')) +
            Math.abs(delay) +
            tr('scoreFeedback.ms'),
    )
    if (duration > 0 && Number.isFinite(bpm) && bpm > 0) {
      let first = index,
        last = index
      while (first > left && steps[first].tieIn) first--
      while (last < right && steps[last + 1]?.tieIn) last++
      const length = steps[last].start + steps[last].length - steps[first].start
      const expected = Math.round((length * 60000) / bpm)
      parts.push(
        tr('scoreFeedback.played') +
          duration / 1000 +
          tr('scoreFeedback.sTarget') +
          expected / 1000 +
          tr('captureStudio.s'),
      )
    }
  }
  return parts.join(' · ')
}

// Issue values are also part of saved reviews. Localize only at the presentation boundary.
export function issueList(issues: readonly string[]) {
  return issues.map(uiLabel).join(tr('scoreFeedback.issueSeparator'))
}

// When a note has multiple problems, show the most consequential one on
// the score. The detail and the accessible label retain every issue.
export function scoreFeedback(notes: NoteResult[]) {
  const feedback: Record<number, NoteFeedback> = {}
  const errors: Record<number, string> = {}
  for (const { index, issues } of notes) {
    if (issues.length) errors[index] = issueList(issues)
    feedback[index] = !issues.length
      ? 'good'
      : issues.some((i) => i === '漏音' || i === '错音' || i === '多奏')
        ? 'miss'
        : issues.some((i) => i === '偏高' || i === '偏低')
          ? 'pitch'
          : 'timing'
  }
  return { feedback, errors }
}

const signed = (value: number) => (value > 0 ? '+' : '') + value

export function noteSummary(note: NoteResult) {
  const issue = note.issues[0]
  if (!issue) return tr('staffView.onTarget')
  if ((issue === '抢拍' || issue === '拖拍') && note.delay !== null)
    return uiLabel(issue) + ' ' + signed(note.delay) + ' ms'
  if (issue === '时值短' || issue === '时值长') return uiLabel(issue) + ' ' + note.duration + ' ms'
  if (issue === '漏音' || issue === '多奏' || note.cents === null) return uiLabel(issue)
  return uiLabel(issue) + ' ' + signed(note.cents) + ' ¢'
}

export function noteDetails(note: NoteResult) {
  const parts = [issueList(note.issues) || tr('staffView.onTarget')]
  if (note.cents !== null) parts.push(signed(note.cents) + ' ¢')
  if (note.delay !== null) {
    parts.push(
      tr('scoreFeedback.attack') + signed(note.delay) + ' ms',
      tr('scoreFeedback.duration') + note.duration + ' ms',
    )
  }
  return parts.join(' · ')
}

const advice: Record<string, string> = {
  漏音: '先用逐音练习找到这个音，再连上前后两音。',
  多奏: '确认休止和延音的位置，只在需要起音时重新发声。',
  错音: '对照目标的音名和八度，再用逐音练习确认。',
  偏低: '放慢速度，单练这一音，稍微提高音高。',
  偏高: '放慢速度，单练这一音，稍微降低音高。',
  抢拍: '数满前一拍，等拍点到达再起音。',
  拖拍: '提前准备，让起音和拍点同时到达。',
  时值短: '把这个音保持到写出的时值结束再收音。',
  时值长: '先数清拍数，在下一音或休止开始时收音。',
}

export function noteAdvice(note: NoteResult) {
  return note.issues
    .map((i) => advice[i])
    .filter(Boolean)
    .map(uiLabel)
    .reduce(
      (text, next) => (text ? tr('scoreFeedback.adviceSequence', { v0: text, v1: next }) : next),
      '',
    )
}
