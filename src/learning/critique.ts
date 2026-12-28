import { hasFingering } from '../music'
import { onsetToleranceMs, targetName, targets, type NoteResult, type ScoringPitch } from './follow'
import type { Step } from './score'
import { scoreMeter } from './scoreMeter'
import { heardNote } from './scoreFeedback'
import { barAt } from './scoreSession'
import type { ScoreInstrument } from './scoreGuide'

type Context = ScoringPitch & {
  bpm: number
  tolerance: number
  source: 'recording' | 'live'
  instrument?: ScoreInstrument
  topD?: boolean
}

export type Commentary = {
  title: string
  strength?: string
  observation: string
  suggestion: string
  focus?: { index: number; left: number; right: number }
  check?: boolean
}

// These are local measurement arrays. Sorting in place keeps the stored notes
// in score order and avoids a second copy for every historical take.
function median(values: number[]) {
  values.sort((a, b) => a - b)
  const middle = Math.floor(values.length / 2)
  return Math.round((values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2)
}

type MeasuredNote = NoteResult & { cents: number; delay: number }
function measured(n: NoteResult): n is MeasuredNote {
  return n.cents !== null && n.delay !== null && n.duration > 0
}

// A similar offset on nearly every attack can be a shifted recording or input
// latency. A median outside the tolerance needs at least half the observations
// outside it, including the even case where the two middle values straddle it.
function commonOffset(heard: MeasuredNote[], total: number, bpm: number) {
  if (heard.length < 3 || heard.length < total * 0.8) return
  const limit = Math.floor(onsetToleranceMs(bpm))
  let outside = 0
  for (const n of heard) if (Math.abs(n.delay) > limit) outside++
  if (outside * 2 < heard.length) return
  const center = median(heard.map((n) => n.delay))
  if (Math.abs(center) <= limit) return
  let consistent = 0
  for (const n of heard) if (Math.abs(n.delay - center) <= 55) consistent++
  if (consistent >= total * 0.8) return center
}

// Both history and live commentary apply exactly these checks. History only
// needs the verdict, so leave meter layout, note labels and issue summaries
// to the report that is actually displayed.
export function assessTake(steps: Step[], notes: NoteResult[], context: Omit<Context, 'source'>) {
  const { bpm } = context
  const left = notes[0]?.index
  if (!steps[left] || !Number.isFinite(bpm) || bpm <= 0) return
  for (let i = 0; i < notes.length; i++) if (notes[i]?.index !== left + i || !steps[left + i]) return
  const right = left + notes.length - 1
  const goals = targets(steps, left, right, bpm, context)
  if (!goals.length) return
  if (context.instrument === 'harmonica') {
    const topD = !!context.topD
    let count = 0,
      first = -1
    for (const { midi, index } of goals) {
      if (!hasFingering(midi, topD)) {
        if (!count) first = index
        count++
      }
    }
    if (count) return { status: 'range', goals, first, count } as const
  }
  // A tie repeats the same measurements on each written continuation. Only
  // the original attack can provide pitch and timing evidence.
  const heard: MeasuredNote[] = []
  for (const goal of goals) {
    const note = notes[goal.index - left]
    if (measured(note)) heard.push(note)
  }
  if (heard.length * 2 < goals.length) return { status: 'sparse', goals, heard } as const
  const offset = commonOffset(heard, goals.length, bpm)
  if (offset !== undefined) return { status: 'shifted', goals, heard, offset } as const
  return { status: 'ready', goals, heard } as const
}

type Goals = ReturnType<typeof targets>
const priorities = ['错音', '漏音', '多奏', '抢拍', '拖拍', '偏高', '偏低', '时值短', '时值长']

function primaryIssue(goals: Goals, notes: NoteResult[]) {
  const left = notes[0].index
  const occurrences = new Map<string, { index: number; count: number }>()
  function add(issue: string, index: number) {
    const found = occurrences.get(issue)
    if (found) found.count++
    else occurrences.set(issue, { index, count: 1 })
  }
  for (const g of goals) {
    const { issues } = notes[g.index - left]
    for (const issue of issues.length > 1 ? new Set(issues) : issues)
      if (issue !== '多奏') add(issue, g.index)
  }
  // Extra attacks have their own physical position, including on rests or
  // inside a tie. Group by location rather than guessing an attack count.
  for (const n of notes) if (n.issues.includes('多奏')) add('多奏', n.index)
  let main: { cause: string; index: number; count: number } | undefined
  for (const cause of priorities) {
    const hit = occurrences.get(cause)
    if (hit && (!main || hit.count > main.count)) main = { cause, ...hit }
  }
  return main
}

// A rest or an extra attack inside a tie interrupts an otherwise clean run.
function bestRun(goals: Goals, notes: NoteResult[]) {
  const left = notes[0].index
  let run = 0,
    best = 0,
    first = 0
  for (const [i, g] of goals.entries()) {
    const prev = goals[i - 1]
    if (!prev || prev.last + 1 !== g.index) run = 0
    const n = notes[g.index - left]
    run = measured(n) && !n.issues.length ? run + 1 : 0
    for (let j = g.index + 1; j <= g.last && run; j++)
      if (notes[j - left].issues.includes('多奏')) run = 0
    if (run > best) {
      best = run
      first = goals[i - run + 1].index
    }
  }
  return { first, best }
}

export function critique(steps: Step[], notes: NoteResult[], context: Context): Commentary {
  const { tolerance, instrument } = context
  const assessment = assessTake(steps, notes, context)
  if (!assessment)
    return {
      title: '没有可点评的旋律',
      observation: '这一段没有完整的可评音符。',
      suggestion: '请选择包含清晰单音的片段再试。',
      check: true,
    }
  const { goals } = assessment
  const left = notes[0].index,
    right = left + notes.length - 1
  let grid: ReturnType<typeof scoreMeter> | undefined
  function where(i: number) {
    grid ??= scoreMeter(steps, left, right)
    const s = steps[i]
    return '第 ' + s.bar + ' 小节第 ' + grid.at(s.start - steps[left].start).beat + ' 拍'
  }
  function focus(index: number) {
    const span = barAt(steps, index)!
    let a = Math.max(left, span.left),
      b = Math.min(right, span.right)
    // A bar of rests cannot be played on its own in microphone mode.
    if (!steps.slice(a, b + 1).some((n) => n.midi !== null)) {
      const next = goals.find((n) => n.index > b)
      if (next) b = next.last
      else a = goals.at(-1)!.index
    }
    // A bar can start or finish halfway through a single sustained sound.
    while (a > left && steps[a].tieIn) a--
    while (b < right && steps[b].tieOut) b++
    return { index, left: a, right: b }
  }
  if (assessment.status === 'range') {
    const { first, count } = assessment
    return {
      title: '先核对口琴音域',
      check: true,
      focus: focus(first),
      observation:
        where(first) +
        ' 的 ' +
        targetName(steps[first], context) +
        ' 超出当前口琴音域，选段里共有 ' +
        count +
        ' 个这样的音。',
      suggestion: '先在「工具」查看移调建议，或选取音域内的片段再练。',
    }
  }
  const { heard } = assessment
  const total = goals.length
  const record = context.source === 'recording'
  if (assessment.status === 'sparse') {
    return {
      title: '能对上谱的声音太少',
      check: true,
      observation:
        '这段有 ' + total + ' 个目标音，只匹配到 ' + heard.length + ' 个，暂时无法判断整体演奏。',
      suggestion: record
        ? '核对关联曲谱、录音首拍和速度。如果只录了中间一段，请先对齐起始位置。'
        : '先确认选段、速度和麦克风电平。戴耳机，听完预备拍再开始，尽量只录到单音。',
    }
  }
  let aligned = 0,
    timely = 0
  for (const n of heard) {
    if (Math.abs(n.cents) <= tolerance && !n.issues.some((i) => /错音|偏高|偏低/.test(i))) aligned++
    if (!n.issues.some((i) => /抢拍|拖拍/.test(i))) timely++
  }
  const pitchGood = aligned / total >= 0.8
  const timeGood = timely / total >= 0.8
  const accuracy =
    total < 2
      ? undefined
      : pitchGood
        ? total + ' 个目标音中有 ' + aligned + ' 个音高在 ±' + tolerance + ' 音分以内。'
        : timeGood
          ? total + ' 个目标音中有 ' + timely + ' 个起音落在节拍容差内。'
          : undefined
  if (assessment.status === 'shifted') {
    const center = assessment.offset
    return {
      title: '先检查整段对齐',
      check: true,
      strength: pitchGood ? accuracy : undefined,
      observation:
        '大部分起音整体偏' +
        (center > 0 ? '晚' : '早') +
        '，偏移中位数约 ' +
        Math.abs(center) +
        ' 毫秒。',
      suggestion: record
        ? '先把曲谱首拍对准录音中的对应拍点，确认速度后再分析。'
        : '先在「录音回放」核对设备延迟补偿，再对着节拍器试一遍。',
    }
  }
  const issue = primaryIssue(goals, notes)
  if (!issue) {
    const cents = median(heard.map((n) => Math.abs(n.cents)))
    const delay = median(heard.map((n) => Math.abs(n.delay)))
    return {
      title: total === 1 ? '这个音对得准' : '音高和起拍都很稳',
      observation:
        total === 1
          ? '这次音高偏差 ' + cents + ' 音分，起音偏差 ' + delay + ' 毫秒。'
          : '这 ' +
            total +
            ' 个音都对上了。音高偏差的中位数是 ' +
            cents +
            ' 音分，起音偏差的中位数是 ' +
            delay +
            ' 毫秒。',
      suggestion:
        total === 1
          ? '再保持一次这个音，留意起音和收音是否同样稳定。'
          : '下一遍保持这个速度，少看光标，听听句尾是否自然收住。',
    }
  }
  const { index, count, cause } = issue
  const s = steps[index]
  const place = where(index)
  const repeated = count > 1 ? '同类情况有 ' + count + ' 处。' : ''
  const { first, best } = bestRun(goals, notes)
  const strength =
    best >= 3
      ? '从' + where(first) + '开始，连续 ' + best + ' 个音的音高、起音和时值都对上了。'
      : accuracy
  const common = { strength, focus: focus(index) }
  const title = '第 ' + s.bar + ' 小节 · ' + cause
  if (cause === '多奏') {
    const rest = s.midi === null
    return {
      ...common,
      title,
      observation: place + (rest ? '的休止里检测到声音。' : '附近检测到额外起音。') + repeated,
      suggestion: rest
        ? '先默数休止的拍数，到下一音再发声。也请排除节拍器串音。'
        : s.tieIn || s.tieOut
          ? '延音线两端只起音一次，数满两端合起来的时值。'
          : '慢练这一小节，听听同一个音是否被分成了两次起音。',
    }
  }
  // Only extra attacks can be attached to a rest or a continuation.
  const attack = goals.find((goal) => goal.index === index)!
  const point = place + ' 的 ' + targetName(s, context)
  const n = notes[index - left]
  if (cause === '漏音')
    return {
      ...common,
      title,
      observation: point + ' 没有匹配到独立起音。' + repeated,
      suggestion:
        index > left && steps[index - 1]?.midi === s.midi && !s.tieIn
          ? '前后音高相同。请在第二个音的拍点重新起音，听清两个音头。'
          : '用逐音练习单独确认这个音，再连上前后音。声音太轻也可能漏检。',
    }
  if (cause === '错音') {
    const cents = n.cents!
    const octave = Math.abs(Math.abs(cents) - 1200) <= 50
    return {
      ...common,
      title,
      observation:
        point +
        '，听到的音接近 ' +
        heardNote(attack.midi, cents, context.register === 'free') +
        '，偏' +
        (cents > 0 ? '高' : '低') +
        (octave ? '约一个八度' : Math.abs(cents) + ' 音分') +
        '。' +
        repeated,
      suggestion:
        instrument === 'voice'
          ? '先确认唱名和八度设置，听准目标音后再唱这一小节。'
          : octave
            ? '先对照目标音的八度，单独试听这个音，再连回原句。'
            : index === goals[0].index
              ? '先试听起始音，用逐音练习对准后再从选段开头试一次。'
              : '先试听这个音，再用逐音练习慢慢接上前一个音。',
    }
  }
  if (cause === '抢拍' || cause === '拖拍') {
    const early = n.delay! < 0
    return {
      ...common,
      title,
      observation: point + (early ? ' 早了 ' : ' 晚了 ') + Math.abs(n.delay!) + ' 毫秒。' + repeated,
      suggestion: early
        ? index === left
          ? '先数清预备拍，在选段开始的拍点起音。'
          : '先数满前一个音或休止，等到拍点再起音。'
        : '先跟节拍器拍一遍节奏，提前准备，让音头落到拍点上。',
    }
  }
  if (cause === '偏高' || cause === '偏低') {
    return {
      ...common,
      title,
      observation: point + ' 平均' + cause + ' ' + Math.abs(n.cents!) + ' 音分。' + repeated,
      suggestion:
        instrument === 'piano'
          ? '再弹一次单音，检查标准音设置和钢琴的实际音高。'
          : instrument === 'guitar'
            ? '先核对空弦调音，再用相同力度按弦复听这个音。'
            : instrument === 'harmonica'
              ? '先听参考音，放松口型，用均匀的气流延长这个音，对照音准表再试。'
              : '先听参考音，单独保持这个音，对照音准表再接回这一句。',
    }
  }
  // BPM here is expressed in quarter notes. Count the actual beats on the
  // player's metronome, including a meter change under a tie.
  let pulses = 0
  for (let i = index; i <= attack.last; i++) pulses += steps[i].length / steps[i].unit
  const rounded = Math.round(pulses * 100) / 100
  const beats = (Math.abs(rounded - pulses) < 1e-6 ? '' : '约 ') + rounded + ' 拍'
  const short = cause === '时值短'
  return {
    ...common,
    title,
    observation:
      point +
      ' 应保持 ' +
      beats +
      '（约 ' +
      Math.round(attack.end - attack.begin) +
      ' 毫秒），检测到 ' +
      n.duration +
      ' 毫秒。' +
      repeated,
    suggestion:
      attack.last > index
        ? '把延音线两端作为一个音来数，中间不重新起音。'
        : attack.last === right
          ? '单练句尾，跟节拍器从起音数满 ' +
            beats +
            '就收音。' +
            (short ? '先慢练，保持声音连贯。' : '收音后再默数一拍，确认声音已经停住。')
          : short
            ? '放慢速度，跟着拍点数满这个音，再进入下一音或休止。'
            : '注意下一音或休止的起点，在那个位置准时收音。',
  }
}
