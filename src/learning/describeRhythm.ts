import { duration, fullRest, writtenLength } from './notation'
import type { Step } from './score'

const values = ['全', '二分', '四分', '八分', '十六分', '三十二分', '六十四分', '一百二十八分']

// The score stores elapsed quarter notes. A dotted quarter is 1.5 of those,
// but spans three metronome ticks in 6/8. Keep the unit explicit in both views.
export function describeRhythm(s: Step) {
  const { base, dots, quantized } = duration(s)
  const rest = s.midi === null
  const triplet = s.tuplet === 3
  const value = values[Math.log2(base)] + (rest ? '休止符' : '音符')
  const symbol = fullRest(s)
    ? '整小节休止'
    : (quantized ? '近似' : '') + ['', '附点', '双附点'][dots] + value + (triplet ? '三连音' : '')
  const topic = rest
    ? '休止符'
    : triplet
      ? '三连音'
      : s.tieIn || s.tieOut
        ? '延音线'
        : dots && !quantized
          ? '附点'
          : '音符时值'
  const unitName = values[Math.log2(4 / s.unit)]
  return {
    items: [
      '第 ' + s.bar + ' 小节',
      (s.beats ?? 4) + '/' + 4 / s.unit + ' 拍',
      symbol,
      (unitName ? '按' + unitName + '音符计 ' : '占 ') + writtenLength(s.length / s.unit) + ' 拍',
      s.tieIn ? '接上音，不重新起音' : s.tieOut ? '保持到下一音' : '',
    ].filter(Boolean),
    topic,
  }
}
