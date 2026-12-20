import type { NoteResult } from './follow'

export type NoteFeedback = 'good' | 'pitch' | 'timing' | 'miss'

// When a note has multiple problems, show the most consequential one on
// the score. The detail and the accessible label retain every issue.
export function scoreFeedback(notes: NoteResult[]) {
  const feedback: Record<number, NoteFeedback> = {}
  const errors: Record<number, string> = {}
  for (const { index, issues } of notes) {
    if (issues.length) errors[index] = issues.join('、')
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
  if (!issue) return '准确'
  if ((issue === '抢拍' || issue === '拖拍') && note.delay !== null)
    return issue + ' ' + signed(note.delay) + ' ms'
  if (issue === '时值短' || issue === '时值长') return issue + ' ' + note.duration + ' ms'
  if (issue === '漏音' || issue === '多奏' || note.cents === null) return issue
  return issue + ' ' + signed(note.cents) + ' ¢'
}

export function noteDetails(note: NoteResult) {
  const parts = [note.issues.join('、') || '准确']
  if (note.cents !== null) parts.push(signed(note.cents) + ' ¢')
  if (note.delay !== null) {
    parts.push('起音 ' + signed(note.delay) + ' ms', '持续 ' + note.duration + ' ms')
  }
  return parts.join(' · ')
}

const advice: Record<string, string> = {
  漏音: '先用等音练习找到这个音，再连上前后两音。',
  多奏: '确认休止和延音的位置，只在需要起音时重新发声。',
  错音: '对照目标的音名和八度，再用等音练习确认。',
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
    .join('')
}
