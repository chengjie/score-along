import { fingerings, label } from '../music'
import { targets, type NoteResult } from './follow'
import type { Step } from './score'
import { scoreMeter } from './scoreMeter'
import { heardNote } from './scoreFeedback'
import { barAt } from './scoreSession'
import type { ScoreInstrument } from './scoreGuide'
import type { VocalSettings } from './vocalShift'

type Context = VocalSettings & {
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

function median(values: number[]) {
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return Math.round((sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2)
}

// compare() repeats a tied attack on every written note and also emits
// placeholders for rests. Only the first attack can provide pitch/timing evidence.
export function critique(steps: Step[], notes: NoteResult[], context: Context): Commentary {
  const { bpm, tolerance, instrument } = context
  const left = notes[0]?.index,
    right = notes.at(-1)?.index ?? -1
  const noNotes: Commentary = {
    title: '没有可点评的旋律',
    observation: '这一段没有完整的可评音符。',
    suggestion: '请选择包含清晰单音的片段再试。',
    check: true,
  }
  if (
    !steps[left] ||
    !steps[right] ||
    !Number.isFinite(bpm) ||
    bpm <= 0 ||
    notes.some((n, i) => n.index !== left + i)
  )
    return noNotes
  const goals = targets(steps, left, right, bpm, context)
  if (!goals.length) return noNotes
  const resultAt = (index: number) => notes[index - left]
  const grid = scoreMeter(steps, left, right)
  function where(i: number) {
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
  const attacks = goals.map((g) => {
    const n = resultAt(g.index)
    const matched = n.cents !== null && n.delay !== null && n.duration > 0
    const held = g.end - g.begin
    const name =
      context.register === 'free' || steps[g.index].midi !== g.midi
        ? label(g.midi, context.register !== 'free')
        : steps[g.index].name
    const issues = new Set(n.issues)
    for (let i = g.index + 1; i <= g.last; i++)
      if (resultAt(i).issues.includes('多奏')) issues.add('多奏')
    return { ...g, n, name, matched, held, issues }
  })
  if (instrument === 'harmonica') {
    const playable = new Map<number, boolean>()
    const outside = attacks.filter((g) => {
      if (!playable.has(g.midi)) playable.set(g.midi, fingerings(g.midi, !!context.topD).length > 0)
      return !playable.get(g.midi)
    })
    if (outside.length) {
      const g = outside[0]
      return {
        title: '先核对口琴音域',
        check: true,
        focus: focus(g.index),
        observation:
          where(g.index) +
          ' 的 ' +
          g.name +
          ' 超出当前口琴音域，选段里共有 ' +
          outside.length +
          ' 个这样的音。',
        suggestion: '先在「工具」查看移调建议，或选取音域内的片段再练。',
      }
    }
  }
  const heard = attacks.filter((g) => g.matched)
  const total = attacks.length
  const record = context.source === 'recording'
  if (heard.length * 2 < total) {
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
  const aligned = heard.filter(
    (g) => Math.abs(g.n.cents!) <= tolerance && !g.n.issues.some((i) => /错音|偏高|偏低/.test(i)),
  )
  const timely = heard.filter((g) => !g.n.issues.some((i) => /抢拍|拖拍/.test(i)))
  const pitchGood = aligned.length / total >= 0.8
  const timeGood = timely.length / total >= 0.8
  const accuracy =
    total < 2
      ? undefined
      : pitchGood
        ? total + ' 个目标音中有 ' + aligned.length + ' 个音高在 ±' + tolerance + ' 音分以内。'
        : timeGood
          ? total + ' 个目标音中有 ' + timely.length + ' 个起音落在节拍容差内。'
          : undefined
  // A similar offset on nearly every attack may be a shifted recording or
  // input latency. Don't present that as a playing habit.
  if (heard.length >= 3) {
    const delays = heard.map((g) => g.n.delay!)
    const center = median(delays)
    const consistent = delays.filter((d) => Math.abs(d - center) <= 55).length
    if (Math.abs(center) > Math.min(145, (60000 / bpm) * 0.24) && consistent >= total * 0.8) {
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
  }
  const occurrences = new Map<string, number[]>()
  function add(issue: string, index: number) {
    const arr = occurrences.get(issue) ?? []
    arr.push(index)
    occurrences.set(issue, arr)
  }
  for (const g of attacks) {
    for (const issue of g.issues) if (issue !== '多奏') add(issue, g.index)
  }
  // Extra attacks have their own physical position, including on rests or
  // inside a tie. Group by location rather than guessing an attack count.
  for (const n of notes) if (n.issues.includes('多奏')) add('多奏', n.index)
  const priorities = ['错音', '漏音', '多奏', '抢拍', '拖拍', '偏高', '偏低', '时值短', '时值长']
  const cause = priorities
    .filter((i) => occurrences.has(i))
    .sort((a, b) => occurrences.get(b)!.length - occurrences.get(a)!.length)[0]
  if (!cause) {
    const cents = median(heard.map((g) => Math.abs(g.n.cents!)))
    const delay = median(heard.map((g) => Math.abs(g.n.delay!)))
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
  const indexes = occurrences.get(cause)!
  const index = indexes[0]
  const g = attacks.find((g) => g.index === index)
  const s = steps[index]
  const place = where(index)
  const point = place + ' 的 ' + (g?.name ?? s.name)
  const repeated = indexes.length > 1 ? '同类情况有 ' + indexes.length + ' 处。' : ''
  // Name a specific run worth keeping, even when isolated misses bring
  // the whole-take percentage down. A written rest breaks the run.
  let run = 0,
    best = 0,
    first = 0
  for (const [i, g] of attacks.entries()) {
    const prev = attacks[i - 1]
    if (!prev || prev.last + 1 !== g.index) run = 0
    run = g.matched && !g.issues.size ? run + 1 : 0
    if (run > best) {
      best = run
      first = attacks[i - run + 1].index
    }
  }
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
  const n = resultAt(index)
  if (cause === '漏音')
    return {
      ...common,
      title,
      observation: point + ' 没有匹配到独立起音。' + repeated,
      suggestion:
        index > left && steps[index - 1]?.midi === s.midi && !s.tieIn
          ? '前后音高相同。请在第二个音的拍点重新起音，听清两个音头。'
          : '用等音练习单独确认这个音，再连上前后音。声音太轻也可能漏检。',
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
        heardNote(g!.midi, cents, context.register === 'free') +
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
            : index === attacks[0].index
              ? '先试听起始音，用等音练习对准后再从选段开头试一次。'
              : '先试听这个音，再用等音练习慢慢接上前一个音。',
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
  const attack = g!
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
      Math.round(attack.held) +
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
