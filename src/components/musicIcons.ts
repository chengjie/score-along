import { h, type FunctionalComponent } from 'vue'

// 24-point music symbols. The wash follows the surrounding text colour in both themes.
function symbol(outline: string, wash: string, solid = '') {
  const icon: FunctionalComponent<{ size?: number }> = ({ size = 20 }) =>
    h(
      'svg',
      {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        'aria-hidden': true,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        class: 'music-icon',
      },
      [
        h('path', { d: wash, fill: 'currentColor', opacity: 0.15, stroke: 'none' }),
        h('path', { d: outline }),
        solid && h('path', { d: solid, fill: 'currentColor', stroke: 'none' }),
      ],
    )
  icon.props = ['size']
  return icon
}

export const ScoreBooks = symbol(
  'M4 18V5a2 2 0 0 1 2-2h13v15H6a2 2 0 1 0 0 4h13M17 18v4M14 12V7l2 1',
  'M4 6q0-3 3-3h12v15H6l-2 1Z',
  'M14.85 11.9c0 3.3-5.7 4-5.7 1.2s5.7-3.9 5.7-1.2',
)
export const PracticeNotes = symbol(
  'M8 17V6l13-3v11M8 10l13-3',
  'M8 6l13-3v4L8 10Z',
  'M8.85 17c0 4-7.7 5.6-7.7 1.6S8.85 13 8.85 17M21.85 14c0 4-7.7 5.6-7.7 1.6s7.7-5.6 7.7-1.6',
)
export const VoiceMic = symbol(
  'M8 6a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0ZM4 10v1a8 8 0 0 0 16 0v-1M12 19v3M9 22h6M8 7h3M8 10h3',
  'M8 6a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0Z',
)
export const PianoKeys = symbol(
  'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 13v7M15 13v7',
  'M3 4h18v16H3Z',
  'M7 4h4v9H7ZM13 4h4v9h-4Z',
)
export const MusicBook = symbol(
  'M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5Q16 3 12 6v15M6 9h2M6 12h2M18 14V9',
  'M2 5q6-2 10 1v15q-4-3-10-1Z',
  'M18.8 14c0 2.6-4.5 3.3-4.5 1s4.5-3.3 4.5-1',
)
export const MixerSliders = symbol(
  'M3 7h3m6 0h9M3 17h9m6 0h3M6 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  'M6 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0M12 17a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
)
export const Harmonica = symbol(
  'M4 6h15q2 0 2 2v8q0 2-2 2H4q-2 0-2-2V8q0-2 2-2ZM2 10h19M6 13v2m4-2v2m4-2v2m4-2v2M21 12h2',
  'M2 10h19v8H2Z',
)
export const Metronome = symbol(
  'M4 21 10 3h4l2 6m2 6 2 6H4ZM12 17l8-12m-4 3 3 2M9 17h6',
  'M4 21 10 3h4l6 18Z',
)
export const NumberScore = symbol(
  'M2 8l2-2v9M8 8c0-3 5-3 5 0 0 2-5 5-5 7h5M17 7c3-3 7 1 3 3 4 2 0 7-3 4M2 19h20',
  'M2 19h19v3H2Z',
)
