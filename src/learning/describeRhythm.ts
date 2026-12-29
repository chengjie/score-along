import { tr, uiLabel } from '../i18n'
import { duration, fullRest, writtenLength } from './notation'
import type { Step } from './score'

const values = ['全', '二分', '四分', '八分', '十六分', '三十二分', '六十四分', '一百二十八分']

// The score stores elapsed quarter notes. A dotted quarter is 1.5 of those,
// but spans three metronome ticks in 6/8. Keep the unit explicit in both views.
export function describeRhythm(s: Step) {
  const { base, dots, quantized } = duration(s)
  const rest = s.midi === null
  const triplet = s.tuplet === 3
  let symbol = tr(rest ? 'describeRhythm.restValue' : 'describeRhythm.noteValue', {
    v0: uiLabel(values[Math.log2(base)]),
  })
  if (dots) symbol = tr(dots === 1 ? 'describeRhythm.dot' : 'describeRhythm.twoDots', { v0: symbol })
  if (triplet) symbol = tr('describeRhythm.tuplet', { v0: symbol })
  if (quantized) symbol = tr('describeRhythm.approx') + symbol
  if (fullRest(s)) symbol = tr('describeRhythm.fullBarRest')
  const topic = rest
    ? tr('revisionEditor.rest')
    : triplet
      ? tr('describeRhythm.triplet')
      : s.tieIn || s.tieOut
        ? tr('describeRhythm.tie')
        : dots && !quantized
          ? tr('curriculum.dotted')
          : tr('curriculum.noteValues')
  const unitName = values[Math.log2(4 / s.unit)]
  const count = writtenLength(s.length / s.unit)
  return {
    items: [
      tr('recorder.bar', { v0: s.bar }),
      tr('describeRhythm.meter', { meter: (s.beats ?? 4) + '/' + 4 / s.unit }),
      symbol,
      unitName
        ? tr('describeRhythm.beatUnits', { v0: uiLabel(unitName), v1: count })
        : tr('describeRhythm.beats', { v0: count }),
      s.tieIn
        ? tr('describeRhythm.tiedFromThePreviousNoteDon')
        : s.tieOut
          ? tr('describeRhythm.holdThroughTheNextNote')
          : '',
    ].filter(Boolean),
    topic,
  }
}
