// MusicXML harmony is a printed symbol. It is independent of both the
// melody and the additional sounding pitches in <note><chord/>.
const kinds = new Map(
  Object.entries({
    major: '',
    minor: 'm',
    augmented: 'aug',
    diminished: 'dim',
    dominant: '7',
    'major-seventh': 'maj7',
    'minor-seventh': 'm7',
    'diminished-seventh': 'dim7',
    'augmented-seventh': 'aug7',
    'half-diminished': 'm7♭5',
    'major-minor': 'm(maj7)',
    'major-sixth': '6',
    'minor-sixth': 'm6',
    'dominant-ninth': '9',
    'major-ninth': 'maj9',
    'minor-ninth': 'm9',
    'dominant-11th': '11',
    'major-11th': 'maj11',
    'minor-11th': 'm11',
    'dominant-13th': '13',
    'major-13th': 'maj13',
    'minor-13th': 'm13',
    'suspended-second': 'sus2',
    'suspended-fourth': 'sus4',
    power: '5',
  }),
)
const bySuffix = new Map([...kinds].map(([k, v]) => [v, k]))
const accidentals = ['𝄫', '♭', '', '♯', '𝄪']
const naturals = 'C D EF G A B'

export function validFinger(n: unknown): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5
}

function readRoot(el: Element, tag: 'root' | 'bass') {
  const step = el.querySelector(tag + ' > ' + tag + '-step')?.textContent?.trim()
  const raw = el.querySelector(tag + ' > ' + tag + '-alter')?.textContent?.trim() ?? '0'
  const alter = Number(raw)
  if (step && /^[A-G]$/.test(step) && raw && Number.isInteger(alter) && Math.abs(alter) <= 2)
    return step + accidentals[alter + 2]
}

export function readHarmony(el: Element) {
  // Skip complex symbols instead of silently dropping alterations or guessing
  // the bass of an inversion. Ignore arbitrary display text on <kind>.
  if (
    el.querySelector('degree, function, numeral') ||
    el.querySelectorAll('kind').length !== 1 ||
    el.querySelectorAll('root').length !== 1
  )
    return
  const suffix = kinds.get(el.querySelector('kind')?.textContent?.trim() ?? '')
  const root = readRoot(el, 'root')
  const bass = readRoot(el, 'bass')
  const offset = Number(el.querySelector('offset')?.textContent ?? 0)
  const inversion = Number(el.querySelector('inversion')?.textContent ?? 0)
  if (
    !root ||
    suffix === undefined ||
    !Number.isFinite(offset) ||
    (!bass && (el.querySelector('bass') || inversion !== 0))
  )
    return
  return { name: root + suffix + (bass ? '/' + bass : ''), offset }
}

// Validate external data and local drafts against the same vocabulary used by
// the importer. Only these bounded fields can be written back as XML.
function symbol(name?: string) {
  if (typeof name !== 'string' || name.length > 24) return
  const m = /^([A-G])(𝄫|♭|♯|𝄪)?([^/]*)(?:\/([A-G])(𝄫|♭|♯|𝄪)?)?$/.exec(name)
  if (!m) return
  const [, root, mark = '', suffix, bass, bassMark = ''] = m
  const kind = bySuffix.get(suffix)
  if (kind) return { root, mark, suffix, bass, bassMark, kind }
}

export function validHarmony(name: string) {
  return symbol(name) !== undefined
}

export function transposeHarmony(name: string | undefined, shift: number, fifths = 0) {
  const s = symbol(name)
  if (!s || !Number.isInteger(shift)) return
  if (shift % 12 === 0) return name
  const move = (step: string, mark: string) => {
    const n = naturals.indexOf(step) + accidentals.indexOf(mark) - 2 + shift
    const pc = ((n % 12) + 12) % 12
    const flats = fifths < 0 || (!fifths && mark === '♭')
    const letter = (flats ? 'CDDEEFGGAABB' : 'CCDDEFFGGAAB')[pc]
    return letter + accidentals[pc - naturals.indexOf(letter) + 2]
  }
  return move(s.root, s.mark) + s.suffix + (s.bass ? '/' + move(s.bass, s.bassMark) : '')
}

export function harmonyXML(name?: string, offset = 0) {
  const s = symbol(name)
  if (!s || !Number.isFinite(offset)) return ''
  const note = (tag: string, step: string, mark: string) => {
    const alter = accidentals.indexOf(mark) - 2
    return (
      `<${tag}><${tag}-step>${step}</${tag}-step>` +
      (alter ? `<${tag}-alter>${alter}</${tag}-alter>` : '') +
      `</${tag}>`
    )
  }
  return (
    '<harmony>' +
    note('root', s.root, s.mark) +
    '<kind>' +
    s.kind +
    '</kind>' +
    (s.bass ? note('bass', s.bass, s.bassMark) : '') +
    (offset ? '<offset>' + offset + '</offset>' : '') +
    '</harmony>'
  )
}
