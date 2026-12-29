import { tr } from '../i18n'
import type { Reed } from '../music'
import { label } from '../music'
import { pitchName } from './notation'
import type { Step } from './score'
import type { Sheet } from './scoreFiles'
import type { PracticePhrase } from './practicePhrases'
export function makeSteps(notes: [number | null, number][], width = 4, fifths = 0): Step[] {
  let start = 0
  return notes.map(([midi, length]) => {
    const step = {
      bar: String(Math.floor(start / width) + 1),
      offset: start % width,
      start,
      length,
      midi,
      name: midi === null ? '休止' : pitchName(midi, fifths),
      unit: 1,
      beats: width,
      fifths,
      tieIn: false,
      tieOut: false,
      slur: '',
    }
    start += length
    return step
  })
}
export function scaleSheet(root: number, minor: boolean, down: boolean): Sheet {
  const notes = (minor ? [0, 2, 3, 5, 7, 8, 10, 12] : [0, 2, 4, 5, 7, 9, 11, 12]).map((n) => root + n)
  if (down) notes.reverse()
  const key = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][(root + (minor ? 3 : 0)) % 12]
  return {
    id: 'scale-' + [root, minor, down].join('-'),
    time: Date.now(),
    kind: 'sheet',
    star: false,
    category: '口琴音阶',
    name: label(root) + (minor ? ' 自然小调' : ' 大调') + (down ? '下行' : '上行'),
    bpm: 64,
    steps: makeSteps(
      notes.map((n) => [n, 1]),
      4,
      key,
    ),
    marks: [],
  }
}
// The reader and practice tools share the same run boundaries. Scan the
// selected range in score coordinates, without copying or rebasing the notes.
export function* breathCues(
  steps: Step[],
  routes: (Reed | null)[],
  bpm: number,
  breaths: number[],
  span: number,
  scope: PracticePhrase,
) {
  const marks = new Set(breaths)
  let start = scope.left
  let seconds = 0
  for (let i = scope.left; i <= scope.right && i < steps.length; i++) {
    const step = steps[i]
    const route = routes[i]
    const marked = marks.has(i)
    if (!route || route.draw !== routes[i - 1]?.draw || marked) {
      start = i
      seconds = 0
    }
    const duration = (step.length * 60) / bpm
    if (route) seconds += duration
    const rest = !route && step.midi === null && duration >= 0.3
    const warning = route && seconds >= span
    if (!rest && !marked && !warning) continue
    const parts: string[] = []
    if (rest) parts.push(tr('phrasing.breatheDuringTheRest'))
    if (marked) parts.push(tr('phrasing.startAfterABreath'))
    if (warning)
      parts.push(
        tr('phrasing.continuousBreathFor') +
          seconds.toFixed(1) +
          tr('phrasing.sConsiderBreathingEarlier'),
      )
    yield { index: i, start, seconds, markedStart: marks.has(start), detail: parts.join(' · ') }
  }
}

export function phrase(
  steps: Step[],
  routes: (Reed | null)[],
  bpm: number,
  breaths: number[],
  span: number,
  scope: PracticePhrase = { left: 0, right: steps.length - 1 },
) {
  const messages = new Array<string>(Math.max(0, scope.right - scope.left + 1)).fill('')
  for (const cue of breathCues(steps, routes, bpm, breaths, span, scope))
    messages[cue.index - scope.left] = cue.detail
  return messages
}
export const technique = [
  ['双吐', '先用轻声的「吐、库」交替，固定单孔，以相同力度连续起音。', '两次起音是否一样清楚？', 2],
  ['三吐', '一拍平均分成三份，交替尝试「吐、吐、库」与「吐、库、吐」。', '每组第三下有无拖拍？', 3],
  ['喉颤音', '在舒适的长音上轻微改变气流，不要挤压喉部。先慢后快。', '波动是否均匀、音高中心稳定？', 1],
  ['手震音', '保持气流平稳，用持琴手形成共鸣空间，另一手缓慢开合。', '音色在变化时有没有漏掉主音？', 1],
  [
    '滑音与倚音',
    '先确定目标孔，轻带过相邻孔再落到目标音，随后试短按推键。',
    '装饰是否短而清楚，落点是否准时？',
    2,
  ],
  [
    '八度与舌堵',
    '以第 1、4 孔松键吹音为例，先分别确认音高，再尝试用舌面轻盖中间两孔。',
    '两个端音能否同时稳定发声？',
    1,
  ],
  ['弱起与断奏', '先空半拍，后半拍轻起，短促收音，留出下一拍。', '休止是否干净，弱起是否抢拍？', 2],
  ['长乐句', '选一段已入库的曲谱，在休止和乐句边界标换气点，慢练衔接。', '换气前有无音量突然减弱？', 1],
] as const
