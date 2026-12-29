<script lang="ts">
// Bounds are inclusive indices in the whole score, even for a virtualized row.
export type PracticePreview = {
  left: number
  right: number
  targetLeft: number
  targetRight: number
  active?: boolean
}
</script>
<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, shallowRef, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { ChevronLeft, ChevronRight, Rows3 } from '@lucide/vue'
import ScoreReaderBar from './ScoreReaderBar.vue'
import CountInSpotlight, { type CountIn } from './CountInSpotlight.vue'
import {
  Accidental,
  Barline,
  Fraction,
  Stave,
  StaveNote,
  Renderer,
  Voice,
  Formatter,
  Dot,
  StaveTie,
  Beam,
  Curve,
  Tuplet,
} from 'vexflow/bravura'
import type { Step } from '../learning/score'
import { notePositions, noteSpace, paperColumns, startsMeasure } from '../learning/paperRows'
import {
  beatLabel,
  numberBeams,
  sameMeasure,
  staffArcs,
  staffChunks,
  staffRhythm,
  staffSpellings,
} from '../learning/staffNotation'
import {
  signature,
  duration,
  fullRest,
  writtenLength,
  figuresFor,
  describeFigure,
} from '../learning/notation'
import NumberGlyph from './NumberGlyph.vue'
import { label, type Reed } from '../music'
import {
  fretFor,
  guideHeight,
  pianoKey,
  singingGuide,
  noteGuide,
  scoreMark,
  type BookmarkFlags,
  type ScoreInstrument,
  type NoteFeedback,
} from '../learning/scoreGuide'
import { firstIndex } from '../learning/reading'
import { useScoreDisplay } from '../learning/useScoreDisplay'
import { useScoreSelection, type ScoreSpan } from '../learning/useScoreSelection'
const props = defineProps<{
  isolated?: boolean
  secondary?: boolean
  singleReader?: boolean
  rowMode?: boolean
  rowStart?: number
  staffSteps?: Step[]
  /** Display-only beat columns at the end of a composition. */
  blankFrom?: number
  /** Reserve a separate strip for the composer's interactive chord labels. */
  harmonyLane?: number
  printHarmony?: boolean
  rowLines?: readonly boolean[]
  rowWidth?: number
  anchor?: number
  instrument?: ScoreInstrument
  /** Indexed in the whole score, including rests and off-screen notes. */
  routes?: (Reed | null)[]
  /** The unmarked tonic belongs to the score, independent of playing controls. */
  tonicOctave?: 4 | 5
  shift?: number
  freeOctave?: boolean
  feedback?: Record<number, NoteFeedback>
  canReplay?: (index: number) => boolean
  replayingIndex?: number | null
  breaths?: number[]
  flags?: BookmarkFlags
  editedNotes?: ReadonlySet<number>
  rowLyrics?: boolean
  picking?: boolean
  judging?: boolean
  preview?: ScoreSpan
  practicePreview?: PracticePreview
  steps: Step[]
  current: number
  holdBeat?: number
  countdown?: CountIn
  left: number
  right: number
  errors?: Record<number, string>
}>()
const showMini = defineModel<boolean | undefined>('showMini', { default: undefined })
const emit = defineEmits<{ seek: [n: number]; range: [left: number, right: number]; multi: [] }>()
const {
  lines: layerSettings,
  names,
  tip,
  lyrics,
} = useScoreDisplay(
  () => (props.rowMode || props.isolated ? undefined : props.instrument),
  props.isolated,
  props.secondary,
)
const hasLyrics = computed(() => props.instrument === 'voice' && props.steps.some((s) => s.lyric))
const showLyrics = computed(
  () => props.instrument !== 'voice' || (props.rowMode ? props.rowLyrics : lyrics.value) !== false,
)
const { gestures, beforeClick, preview } = useScoreSelection(
  () => props.steps,
  () => !!props.instrument && !props.rowMode && !props.secondary && !props.judging,
  ({ left, right }) => emit('range', left, right),
)
const area = computed(() => props.preview ?? preview.value)
const globalIndex = (i: number) => (props.rowStart ?? 0) + i
const previewNote = computed(() =>
  props.practicePreview?.active ? undefined : props.practicePreview?.targetLeft,
)
function practiceRole(i: number) {
  const span = props.practicePreview
  const index = globalIndex(i)
  if (!span || index < span.left || index > span.right) return
  return index >= span.targetLeft && index <= span.targetRight ? 'target' : 'context'
}
function highlighted(i: number) {
  const range = area.value
  return !!range && globalIndex(i) >= range.left && globalIndex(i) <= range.right
}
const pageMode = ref(false),
  page = ref(0)
const lines = computed(() => (props.rowMode && props.rowLines ? props.rowLines : layerSettings.value))
const guideSize = computed(() => (lines.value[2] ? guideHeight(props.instrument) : 0))
const host = ref<HTMLElement>(),
  draw = ref<HTMLDivElement>()
const measuredWidth = ref(800)
const width = computed(() => (props.rowMode && props.rowWidth ? props.rowWidth : measuredWidth.value))
const chunks = computed(() => staffChunks(props.steps, props.rowMode))
const pageSize = computed(() => (pageMode.value ? 2 : 4))
// A transition between two pages is hard to see in single-line mode. Break
// before its first measure so that both sides can be read together.
const practiceBreak = computed(() => {
  const span = props.practicePreview
  if (!props.singleReader || !span) return -1
  const first = chunks.value.findIndex((g) => g.includes(span.targetLeft))
  const next = first - (first % pageSize.value) + pageSize.value
  return chunks.value[next]?.[0] <= span.targetRight ? first : -1
})
const pages = computed(() => {
  const result: number[][][] = []
  for (let i = 0; i < chunks.value.length;) {
    const end = i + pageSize.value
    const next = practiceBreak.value > i ? Math.min(end, practiceBreak.value) : end
    result.push(chunks.value.slice(i, next))
    i = next
  }
  return result
})
const visible = computed(() => (props.rowMode ? chunks.value : (pages.value[page.value] ?? [])))
// Page changes must retain the prefix of a split measure for accidental
// spelling. Keep the visible range local and read that prefix from the source.
const pageStart = computed(() => visible.value[0]?.[0] ?? 0)
const pageEnd = computed(() => (visible.value.at(-1)?.at(-1) ?? -1) + 1)
const pageSteps = computed(() => props.steps.slice(pageStart.value, pageEnd.value))
const sourceStart = computed(() => (props.staffSteps ? globalIndex(pageStart.value) : pageStart.value))
const spellings = computed(() => {
  if (!lines.value[0] || !visible.value.length) return []
  return staffSpellings(
    props.staffSteps ?? props.steps,
    sourceStart.value,
    sourceStart.value + pageSteps.value.length,
    props.isolated,
  )
})
const spelling = (i: number) => spellings.value[i - pageStart.value]
type Anchor = {
  signsHeight: number
  numbers: number
  baseline: number
  x: number
  top: number
  pad: number
  i: number
  size?: number
  markScale?: number
  stride?: number
}
const positions = shallowRef<Anchor[]>([])
const staffGrid = ref({ bottom: 0, spacing: 0 })
type MeasureBox = { first: number; last: number; x: number; y: number; width: number; height: number }
const measures = shallowRef<MeasureBox[]>([])
const startBar = computed(() =>
  measures.value.find((box) => box.first <= props.current && props.current <= box.last),
)
// The first note of a system can stay the same when zoom or a resize moves
// its last measure to the next line. Vue reuses that row until the post-flush
// engraving pass, so its old hit targets must not index past the new slice.
const isBlank = (i: number) => props.blankFrom !== undefined && globalIndex(i) >= props.blankFrom
// Note labels include feedback, replay and selection state but are independent
// of the moving playhead. Use the same label for the tooltip and screen reader.
const targets = computed(() => {
  if (props.isolated) return []
  const start = pageStart.value
  const end = pageEnd.value
  return positions.value
    .filter(({ i }) => i >= start && i < end && !isBlank(i))
    .map((point) => ({ ...point, local: point.i - start, description: noteLabel(point.i) }))
})
const breathMarks = computed(() => new Set(props.breaths))
const upperMarks = computed(() =>
  pageSteps.value.map((s, i) =>
    props.printHarmony
      ? s.harmony
      : scoreMark(s, props.instrument, breathMarks.value.has(globalIndex(pageStart.value + i))),
  ),
)
function marks(s: Step, i: number) {
  if (isBlank(i)) return ''
  return [
    lines.value[0] && !fullRest(s) && duration(s).quantized ? writtenLength(s.length) + '♩' : '',
    showLyrics.value ? s.lyric : '',
    s.dynamic,
    s.expression,
    s.ornament,
    s.tempo ? '♩' + s.tempo : '',
    s.grace === undefined ? '' : tr('staffView.grace') + label(s.grace),
  ]
    .filter(Boolean)
    .join(' ')
}
const captions = computed(() => pageSteps.value.map((step, i) => marks(step, pageStart.value + i)))
const details = computed(() =>
  pageSteps.value.map((step, i) => ({
    reed:
      props.instrument === 'harmonica' && lines.value[2]
        ? props.routes?.[globalIndex(pageStart.value + i)]
        : undefined,
    fret: props.instrument === 'guitar' ? fretFor(step.midi) : undefined,
    key: props.instrument === 'piano' ? pianoKey(step.midi) : undefined,
    voice:
      props.instrument === 'voice' ? singingGuide(step.midi, props.shift, props.freeOctave) : undefined,
  })),
)
const gradeNames = {
  good: tr('staffView.onTarget'),
  pitch: tr('staffView.pitchError'),
  timing: tr('staffView.rhythmError'),
  miss: tr('staffView.wrongOrMissedNote'),
}
const selectable = computed(() => !!props.instrument && !props.secondary)
const outside = (i: number) => i < props.left || i > props.right
function noteLabel(i: number) {
  const step = props.steps[i]
  const local = i - pageStart.value
  const title =
    tr('staffView.locateNote') +
    (globalIndex(i) + 1) +
    tr('staffView.symbol') +
    uiLabel(step.name) +
    (lines.value[1] ? tr('staffView.numberedNotation') + describeFigure(figures.value[local]) : '') +
    (step.tuplet === 3 ? tr('staffView.triplet') : '')
  if (!props.instrument) return title
  const grade = props.feedback?.[globalIndex(i)]
  const role = practiceRole(i)
  return [
    title,
    tr('staffView.barNumber', { bar: step.bar }),
    beatLabel(props.staffSteps ?? props.steps, props.staffSteps ? globalIndex(i) : i),
    writtenLength(step.length) + ' ♩',
    role === 'target'
      ? tr('staffView.drillTarget')
      : role === 'context'
        ? tr('staffView.practiceContext')
        : '',
    step.tieIn ? tr('scorePractice.holdNote') : step.tieOut ? tr('scorePractice.startTie') : '',
    step.slur ? tr('staffView.slur') + uiLabel(step.slur) + '）' : '',
    upperMarks.value[local] === uiLabel('换气') ? tr('staffView.breatheBeforeThisNote') : '',
    step.midi === null && !upperMarks.value[local]
      ? ''
      : noteGuide(step, props.instrument, props.shift, props.freeOctave, details.value[local].reed),
    captions.value[local],
    props.flags?.[globalIndex(i)]?.text,
    previewNote.value !== undefined
      ? tr('staffView.clickToChooseAPracticePosition')
      : outside(i) && selectable.value
        ? tr('staffView.outsideSelectionDoubleClickToSwitch')
        : '',
    props.errors?.[globalIndex(i)] || (grade ? gradeNames[grade] : ''),
    props.replayingIndex === globalIndex(i)
      ? tr('staffView.playingYourTakeClickToReplay')
      : previewNote.value === undefined && props.canReplay?.(globalIndex(i))
        ? tr('staffView.clickToHearYourTake')
        : '',
  ]
    .filter(Boolean)
    .join(tr('staffView.separator'))
}
const warning = ref('')
const figures = computed(() =>
  figuresFor(
    props.staffSteps ?? props.steps,
    sourceStart.value,
    pageSteps.value.length,
    props.tonicOctave,
  ),
)

// Staff and numbered-only readers use the same onset spacing. VexFlow
// supplies extra clearance for accidentals and displaced chord heads.
function placeNotes(
  group: number[],
  left: number,
  width: number,
  staff?: { notes: StaveNote[]; stave: Stave },
) {
  const reader = props.rowMode || props.singleReader
  const spaces = group.map((i, k) => {
    const step = props.steps[i]
    // The row fitter reserves a comfortable label width. Use its spare
    // padding locally before shifting an earlier beat to fit a subdivision.
    const half = noteSpace(step, lines.value) / 2 - (reader && lines.value[2] ? 4 : 0)
    const extra = lines.value[1] ? figures.value[i - pageStart.value].extra : 0
    const space = { left: extra ? Math.min(24, half) : half, right: half, length: step.length, extra }
    if (staff) {
      const n = staff.notes[k]
      n.setStave(staff.stave)
      const m = n.getMetrics()
      const head = n.getGlyphWidth() / 2 + 3
      space.left = Math.max(space.left, head + m.modLeftPx + m.leftDisplacedHeadPx)
      space.right = Math.max(space.right, head + m.modRightPx + m.rightDisplacedHeadPx)
    }
    return space
  })
  const first = props.steps[group[0]]
  const beatUnit =
    reader && (group.length > 1 || first.midi !== null || spaces[0].extra) ? first.unit : undefined
  return notePositions(spaces, width, beatUnit).map(({ x, stride }, k) => {
    const n = staff?.notes[k]
    if (n) {
      const center = (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2
      const tick = n.checkTickContext()
      tick.setX(tick.getX() + left + x - center)
    }
    return { i: group[k], x: left + x, stride }
  })
}

type Chord = { note: StaveNote; main: number }
function drawTies(first?: Chord, last?: Chord) {
  const note = (first ?? last)!.note
  const count = note.getYs().length
  // Imported chords are tied as a whole. Fall back to the main pitch for
  // legacy scores with unequal chord sizes instead of indexing missing heads.
  const complete = !last || count === last.note.getYs().length
  for (let k = 0; k < (complete ? count : 1); k++) {
    const tie = new StaveTie({
      first_note: first?.note,
      first_indices: [complete ? k : first!.main],
      last_note: last?.note,
      last_indices: [complete ? k : last!.main],
    })
    if (complete && count > 1) tie.setDirection(k < count / 2 ? 1 : -1)
    tie.setContext(note.checkContext()).draw()
  }
}

function drawSlur(notes: StaveNote[], enter: boolean, leave: boolean, tied: boolean) {
  const first = notes[0],
    last = notes.at(-1)!
  const ctx = first.checkContext()
  const direction = notes.reduce((d, n) => d + n.getStemDirection(), 0) >= 0 ? 1 : -1
  // Put the slur on the side opposite most stems. A stemless whole
  // note still has a head, and a chord may extend past the main pitch.
  const edges = notes.map((n) => {
    const ys = [...n.getYs()]
    if (n.hasStem()) ys.push(n.getStemExtents().topY)
    return Math.max(...ys.map((y) => y * direction))
  })
  const limit = Math.max(...edges.slice(1, -1)) - 4
  const curve = new Curve(first, last, { y_shift: tied ? 18 : 10 }).setContext(ctx)
  ctx.openGroup('slur')
  curve.renderCurve({
    first_x: enter ? first.checkStave().getTieStartX() : first.getTieRightX(),
    last_x: leave ? last.checkStave().getTieEndX() : last.getTieLeftX(),
    first_y: direction * Math.max(limit, edges[0]),
    last_y: direction * Math.max(limit, edges.at(-1)!),
    direction,
  })
  ctx.closeGroup()
}

// A system can start with naturals cancelling the previous key. Reserve
// them before spreading the spare width, even when the previous bar is off-page.
function openingWidth(group: number[]) {
  if (!lines.value[0] || props.isolated) return 0
  const before = spelling(group[0]).cancel
  if (!before) return 0
  const after = props.steps[group[0]].fifths ?? 0
  const cancel = Math.abs(before) - (before * after > 0 ? Math.abs(after) : 0)
  if (cancel < 1) return 0
  const space = group.reduce((sum, i) => sum + noteSpace(props.steps[i], lines.value), 0)
  return space + 76 + 11 * (cancel + Math.abs(after))
}

function makeStave(group: number[], prior: Step | undefined, width: number) {
  const s = props.steps[group[0]]
  const clef = s.clef ?? 'treble'
  const f = s.fifths ?? 0
  const insetX = prior ? 0 : 4
  const stave = new Stave(insetX, 0, width - insetX)
  const { cancel, continued } = spelling(group[0])
  if (continued && prior) stave.setBegBarType(Barline.type.NONE)
  if (spelling(group.at(-1)!).continues) stave.setEndBarType(Barline.type.NONE)
  if (!prior || (prior.clef ?? 'treble') !== clef) stave.addClef(clef)
  else stave.setClefLines(clef)
  if (!props.isolated) {
    if (!prior || (prior.fifths ?? 0) !== f || prior.clef !== s.clef)
      stave.addKeySignature(signature[7 + f], cancel ? signature[7 + cancel] : undefined)
    if (!prior || prior.beats !== s.beats || prior.unit !== s.unit)
      stave.addTimeSignature((s.beats ?? 4) + '/' + 4 / s.unit)
  }
  return stave
}

function paint() {
  if (!draw.value) return
  draw.value.replaceChildren()
  positions.value = []
  measures.value = []
  if (!visible.value.length) return
  const found: typeof positions.value = []
  const boxes: MeasureBox[] = []
  const horizontal = props.rowMode || !pageMode.value
  const compact = props.rowMode || (props.singleReader && !horizontal)
  // Use the paper reader's spacing for a whole horizontal page. Unlike a
  // printed row, it can scroll at its natural width if the notes won't fit.
  const paperLayout = props.rowMode || (props.singleReader && horizontal)
  const available = width.value - (props.rowMode ? 6 : 8)
  const column = horizontal && visible.value.length > 1 ? Math.floor(available / 2) : available
  warning.value = ''
  try {
    // Measure the actual clef, key cancellations and meter, including at
    // a change mid-system. Reuse each stave when drawing the final widths.
    const staves =
      paperLayout && lines.value[0]
        ? visible.value.map((group, j) =>
            makeStave(group, j ? props.steps[group[0] - 1] : undefined, available),
          )
        : undefined
    const headers = staves?.map(
      (stave) => Math.max(5, stave.getNoteStartX()) + available - stave.getNoteEndX() + 2,
    )
    const sizes = paperLayout
      ? paperColumns(
          props.steps,
          visible.value,
          available,
          lines.value,
          openingWidth(visible.value[0]),
          headers,
        )
      : visible.value.map((g, j) => {
          if (props.isolated) return 164
          const first = props.steps[g[0]]
          const prior = horizontal && j > 0 ? props.steps[g[0] - 1] : undefined
          const signatureSpace =
            !prior || prior.clef !== first.clef || prior.fifths !== first.fifths
              ? 110 + 11 * (Math.abs(first.fifths ?? 0) + Math.abs(prior?.fifths ?? 0))
              : 64
          return Math.max(
            column,
            prior ? 0 : openingWidth(g),
            signatureSpace +
              g.reduce((total, i) => total + Math.max(52, noteSpace(props.steps[i], lines.value)), 0),
          )
        })
    const span = horizontal ? sizes.reduce((a, b) => a + b, 0) : Math.max(...sizes)
    const w = props.rowMode ? available : span
    const fit = props.rowMode ? Math.min(1, w / span) : 1
    const renderer = new Renderer(draw.value, Renderer.Backends.SVG)
    renderer.resize(w + 6, 200)
    const ctx = renderer.getContext()
    let y = 0
    const systems = horizontal ? [visible.value] : visible.value.map((g) => [g])
    for (const [row, groups] of systems.entries()) {
      const anchors: { x: number; i: number; stride?: number }[] = []
      const reductions: ReturnType<typeof numberBeams> = []
      // Only annotated systems reserve a lane between measure labels and
      // the engraving. Never cover a ledger line, breath mark or fingering.
      const flagged = groups.some((g) => g.some((i) => props.flags?.[globalIndex(i)]))
      const header = props.isolated
        ? 0
        : (compact ? 22 : 26) + (flagged ? 14 : 0) + (props.harmonyLane ?? 0)
      const annotated = groups.some((g) => g.some((i) => captions.value[i - pageStart.value]))
      const markHeight = groups.some((g) => g.some((i) => upperMarks.value[i - pageStart.value]))
        ? 22
        : 0
      let x = 0
      let grid: Stave | undefined
      if (!props.isolated) {
        ctx.setFont('Arial', paperLayout ? '13px' : 11).setFillStyle('#444b65')
        for (const [j, group] of groups.entries()) {
          const s = props.steps[group[0]]
          const tonic = signature[7 + (s.fifths ?? 0)].replace('b', '♭').replace('#', '♯')
          const prior = j ? props.steps[group[0] - 1] : undefined
          const showKey =
            !paperLayout ||
            !prior ||
            prior.fifths !== s.fifths ||
            prior.unit !== s.unit ||
            prior.beats !== s.beats
          const number = '№ ' + s.bar + (s.offset > 0 ? ' …' : '')
          const info =
            (paperLayout ? '　' : '   ·   ') +
            '1 = ' +
            tonic +
            ' · ' +
            (s.beats ?? 4) +
            '/' +
            4 / s.unit
          ctx.fillText(
            number + (showKey ? info : ''),
            x * fit + (paperLayout ? 5 : 10),
            y + (compact ? 15 : 17),
          )
          x += sizes[horizontal ? j : row]
        }
      }
      x = 0
      const chords: Chord[] = []
      ctx.setFillStyle('#191c31').setStrokeStyle('#191c31')
      const ink: SVGGElement = ctx.openGroup('system')
      for (const [j, group] of groups.entries()) {
        const s = props.steps[group[0]],
          clef = s.clef ?? 'treble',
          barWidth = sizes[horizontal ? j : row]
        // Empty insertion points participate in spacing but never in beams.
        const written = props.blankFrom === undefined ? group : group.filter((i) => !isBlank(i))
        const rhythm = props.staffSteps
          ? staffRhythm(props.staffSteps, written.map(globalIndex))
          : staffRhythm(props.steps, written)
        if (lines.value[1]) {
          const start = anchors.length
          for (const { first, last, level } of numberBeams(props.steps, written, rhythm))
            reductions.push({ first: start + first, last: start + last, level })
        }
        if (!lines.value[0]) {
          anchors.push(...placeNotes(group, x, barWidth))
        } else {
          const prior = j > 0 ? props.steps[group[0] - 1] : undefined
          const stave = staves?.[j] ?? makeStave(group, prior, barWidth)
          stave.setX(x + (prior ? 0 : 4)).setWidth(barWidth - (prior ? 0 : 4))
          grid = stave
          stave.setNoteStartX(Math.max(x + (paperLayout ? 5 : 18), stave.getNoteStartX()))
          stave.setContext(ctx).draw()
          const notes = group.map((i) => {
            const step = props.steps[i],
              { base, dots, quantized } = fullRest(step)
                ? { base: 1, dots: 0, quantized: false }
                : duration(step)
            if (quantized && !isBlank(i))
              warning.value = tr('staffView.noteValuesMarkedWithAreApproximate')
            const rest = step.midi === null
            const { heads } = spelling(i)
            // VexFlow positions R on line four for a whole rest and on
            // the middle line otherwise, independently of the active clef.
            const keys = rest ? ['r/4'] : heads.map(({ key }) => key)
            const note = new StaveNote({
              clef,
              keys,
              duration: String(base) + (rest ? 'r' : ''),
              dots,
              auto_stem: true,
              align_center: group.length === 1,
            })
            if (isBlank(i)) note.render_options.draw = false
            for (let d = 0; d < dots; d++) Dot.buildAndAttach([note])
            heads.forEach(({ accidental }, k) => {
              if (accidental) note.addModifier(new Accidental(accidental), k)
            })
            return note
          })
          const beams: Beam[] = []
          const tuples: Tuplet[] = []
          for (const { from, to, triple } of rhythm) {
            const beat = notes.slice(from, to)
            if (triple) tuples.push(new Tuplet(beat))
            // The beat boundaries are already fixed to the score grid.
            // Let VexFlow split only on rests or non-beamable notes.
            if (beat.length > 1)
              beams.push(...Beam.generateBeams(beat, { groups: [new Fraction(1, 1)] }))
          }
          const voice = new Voice().setMode(Voice.Mode.SOFT).addTickables(notes)
          new Formatter().joinVoices([voice]).formatToStave([voice], stave)
          const left = stave.getNoteStartX()
          const placed = props.isolated
            ? []
            : placeNotes(group, left, stave.getNoteEndX() - left - 2, { notes, stave })
          voice.draw(ctx, stave)
          for (const b of beams) b.setContext(ctx).draw()
          for (const t of tuples) {
            ctx.openGroup('tuplet')
            t.setContext(ctx).draw()
            ctx.closeGroup()
          }
          notes.forEach((n, k) => {
            const i = group[k]
            anchors.push({
              x: (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2,
              i,
              stride: placed[k]?.stride,
            })
            chords.push({ note: n, main: spelling(i).main })
          })
        }
        x += barWidth
      }
      const rowSteps = anchors.map(({ i }) => props.steps[i])
      const { ties, slurs } = staffArcs(rowSteps)
      if (lines.value[0]) {
        for (const { from, to } of ties) drawTies(chords[from], chords[to])
        for (const { from, to } of slurs) {
          const first = Math.max(0, from)
          const notes = chords.slice(first, to + 1).map((c) => c.note)
          const hasTie = rowSteps.slice(first, to + 1).some((s) => s.tieIn || s.tieOut)
          drawSlur(notes, from < 0, to === chords.length, hasTie)
        }
      }
      ctx.closeGroup()
      // Measure the actual glyphs, including ledger lines, stems, ties and beams.
      // Keep captions outside this group so an extreme pitch cannot hit them.
      const bounds = ink.getBBox()
      const inset = props.isolated ? 9 : compact ? 5 : 12
      const music = lines.value[0] ? Math.ceil(bounds.height * fit) + 2 * inset : 0
      // Relative to the same hit targets used by the numbered notation layer.
      if (grid && props.blankFrom !== undefined)
        staffGrid.value = {
          bottom: markHeight + inset + (grid.getYForLine(4) - bounds.y) * fit,
          spacing: grid.getSpacingBetweenLines() * fit,
        }
      ink.setAttribute(
        'transform',
        'translate(0 ' + (y + header + markHeight + inset - bounds.y * fit) + ') scale(' + fit + ')',
      )
      if (fit < 1)
        for (const point of anchors) {
          point.x *= fit
          if (point.stride) point.stride = Math.max(14, point.stride * fit)
        }
      const indices = anchors.map((p) => p.i)
      // Keep the numbered layer complete in combined view and on printed sheets.
      const showSigns = lines.value[1] || !lines.value[0]
      const tied = showSigns && ties.length > 0
      const slurred = showSigns && slurs.length > 0
      const triplets = showSigns && rowSteps.some((s) => s.tuplet === 3)
      const signsHeight = (tied ? 10 : 0) + (slurred ? 11 : 0) + (triplets ? 15 : 0)
      const topSigns = y + header + markHeight + music + (annotated ? 23 : 0)
      const pad = topSigns + signsHeight - y - header
      const baseline = lines.value[1]
        ? Math.max(...indices.map((i) => figures.value[i - pageStart.value].above))
        : 0
      const numbers = lines.value[1]
        ? baseline + 20 + Math.max(...indices.map((i) => figures.value[i - pageStart.value].below))
        : 0
      // Use the final engraved positions, not the width of the clickable
      // notes. Drawing a run once avoids seams at fractional zoom levels.
      if (reductions.length) {
        const top = y + header + pad + baseline + 20
        const halfWidth = 7.5 * fit
        ctx.openGroup('number-beams')
        ctx.setFillStyle('#242338')
        for (const { first, last, level } of reductions) {
          const left = anchors[first].x - halfWidth
          ctx.fillRect(left, top + 3 * level, anchors[last].x + halfWidth - left, 1.4)
        }
        ctx.closeGroup()
      }
      if (markHeight || props.harmonyLane) ctx.setFont('Arial', '14px', 'bold')
      for (const [index, point] of anchors.entries()) {
        const room =
          Math.min(
            point.x - (anchors[index - 1]?.x ?? -point.x),
            (anchors[index + 1]?.x ?? 2 * w - point.x) - point.x,
          ) - 2
        const size = Math.max(1, Math.min(56, room))
        // Preserve the full symbol (including slash bass) even in a dense
        // measure. Measure in the same face as the printed line below.
        const mark = props.harmonyLane
          ? props.steps[point.i].harmony
          : upperMarks.value[point.i - pageStart.value]
        const markScale = mark ? Math.min(1, room / (ctx.measureText(mark).width + 10)) : undefined
        found.push({ ...point, top: y + header, pad, size, markScale, baseline, numbers, signsHeight })
      }
      const captionHeight = numbers + guideSize.value
      if (lines.value[2] && props.instrument === 'guitar') {
        const top = y + header + pad + numbers + 7
        ctx.setStrokeStyle('#777d89').setLineWidth(0.85)
        for (let line = 0; line < 6; line++) {
          const yy = top + line * 12
          ctx.beginPath()
          ctx.moveTo(0, yy)
          ctx.lineTo(w, yy)
          ctx.stroke()
        }
      }
      // Separate lanes keep slurs, triplets and ties clear of the octave dots.
      if (signsHeight) {
        let lane = topSigns
        ctx.setStrokeStyle('#574484').setFillStyle('#43316c').setLineWidth(1.25)
        const arc = (from: number, to: number, cls: string) => {
          const start = anchors[from]?.x ?? 1
          const end = anchors[to]?.x ?? x * fit - 1
          ctx.openGroup(cls)
          ctx.beginPath()
          ctx.moveTo(start, lane + 9)
          ctx.quadraticCurveTo((start + end) / 2, lane - 6, end, lane + 9)
          ctx.stroke()
          ctx.closeGroup()
        }
        if (slurred) {
          for (const { from, to } of slurs) arc(from, to, 'number-slur')
          lane += 11
        }
        if (triplets) {
          ctx.setFont('Arial', '12px', 'bold')
          for (let k = 0; k + 2 < anchors.length; k++) {
            const span = anchors.slice(k, k + 3)
            if (!span.every((p) => props.steps[p.i].tuplet === 3)) continue
            const a = span[0].x,
              b = span[2].x,
              mid = (a + b) / 2
            ctx.openGroup('number-triplet')
            ctx.beginPath()
            ctx.moveTo(a, lane + 12)
            ctx.lineTo(a, lane + 7)
            ctx.lineTo(mid - 7, lane + 7)
            ctx.moveTo(mid + 7, lane + 7)
            ctx.lineTo(b, lane + 7)
            ctx.lineTo(b, lane + 12)
            ctx.stroke()
            ctx.fillText('3', mid - 3.5, lane + 11)
            ctx.closeGroup()
            k += 2
          }
          lane += 15
        }
        if (tied) for (const { from, to } of ties) arc(from, to, 'number-tie')
      }
      if (captionHeight && horizontal) {
        let split = 0
        ctx.openGroup('number-barlines')
        ctx.setStrokeStyle(lines.value[1] ? '#908e99' : '#d9d5d0').setLineWidth(1)
        for (const [index, group] of groups.entries()) {
          split += sizes[index] * fit
          const last = group.at(-1)!
          const next = props.staffSteps
            ? props.staffSteps[globalIndex(last) + 1]
            : props.steps[last + 1]
          // No false closing barline at a system wrap or mid-measure clef change.
          if (sameMeasure(props.steps[last], next)) continue
          ctx.beginPath()
          ctx.moveTo(split, y + header + pad + 1)
          ctx.lineTo(split, y + header + pad + captionHeight - 2)
          ctx.stroke()
        }
        ctx.closeGroup()
      }
      const height = header + pad + captionHeight
      if (props.rowMode || props.singleReader) {
        // Use the engraved columns, including the clef and all visible notation layers.
        let left = 0
        for (const [j, group] of groups.entries()) {
          const first = group[0]
          const last = group[group.length - 1]
          const width = sizes[horizontal ? j : row] * fit
          const previous = boxes.at(-1)
          if (j && previous && !startsMeasure(props.steps[first], props.steps[first - 1])) {
            // A dense measure can be split into multiple chunks on the same line.
            previous.last = last
            previous.width += width
          } else boxes.push({ first, last, x: left, y, width, height })
          left += width
        }
      }
      y += height + (props.isolated ? 0 : compact ? 3 : 10)
    }
    renderer.resize(w + 6, y)
    if (props.isolated) {
      // VexFlow writes inline pixel sizes. Use the measured viewBox to fit
      // even the outer ledger lines in the same single-note viewport.
      const svg = draw.value.querySelector('svg')!
      draw.value.style.removeProperty('width')
      svg.style.removeProperty('width')
      svg.style.removeProperty('height')
    }
  } catch {
    warning.value = tr('staffView.someSymbolsCanTBeDisplayed')
  }
  positions.value = found
  measures.value = boxes
  if (!props.rowMode) void nextTick(center)
}
const readingNote = computed(() => previewNote.value ?? props.current)
function center() {
  const el = host.value
  const p = positions.value.find((v) => v.i === readingNote.value)
  if (!el || !p) return
  const end =
    previewNote.value === undefined
      ? undefined
      : positions.value.find((v) => v.i === props.practicePreview?.targetRight)
  // Frame the entire hold at its onset so the reader stays still as each
  // dash lights up. Leave the tools' phrase preview in control when open.
  const tail =
    props.singleReader && previewNote.value === undefined && p.stride
      ? p.stride * (figures.value[p.i - pageStart.value]?.extra ?? 0)
      : 0
  const right = end && end.top === p.top && end.x - p.x + 48 <= el.clientWidth ? end.x : p.x + tail
  // Keep a visible note still while tapping or following a phrase.
  if (p.x < el.scrollLeft + 24 || right > el.scrollLeft + el.clientWidth - 24)
    el.scrollLeft = Math.max(0, p.x - el.clientWidth * 0.38, right + 24 - el.clientWidth)
}
function pageFor(note: number) {
  const all = pages.value
  const i = firstIndex(all.length, (i) => all[i].at(-1)!.at(-1)! >= note)
  return i < all.length ? i : 0
}
let priorReading: { note: number; scroll: number } | undefined
// Reset at the page change, not on every subsequent engraving pass. A resize
// after closing the tools panel shouldn't reset a manually panned page.
watch(page, () => {
  if (host.value) host.value.scrollLeft = 0
})
watch(
  [previewNote, () => props.current, pages],
  ([note], [previous, , oldPages]) => {
    if (props.rowMode) return
    if (note !== undefined && previous === undefined && host.value)
      priorReading = {
        note: oldPages?.[page.value]?.[0]?.[0] ?? props.current,
        scroll: host.value.scrollLeft,
      }
    if (
      note === undefined &&
      previous !== undefined &&
      !props.practicePreview?.active &&
      priorReading
    ) {
      const saved = priorReading
      page.value = pageFor(saved.note)
      void nextTick(() => {
        if (host.value) host.value.scrollLeft = saved.scroll
      })
      return
    }
    const i = pageFor(readingNote.value)
    if (i !== page.value) page.value = i
    else center()
  },
  { immediate: true },
)
watch(
  [
    visible,
    spellings,
    width,
    lines,
    () => props.instrument,
    () => props.tonicOctave,
    () => props.blankFrom,
    () => props.harmonyLane,
    captions,
    upperMarks,
    () => props.flags,
    pageSteps,
  ],
  paint,
  {
    deep: true,
    flush: 'post',
  },
)
const observer = new ResizeObserver(() => {
  if (host.value) measuredWidth.value = host.value.clientWidth
})
onMounted(() => {
  if (!props.rowMode || !props.rowWidth) observer.observe(host.value!)
  paint()
})
onBeforeUnmount(() => observer.disconnect())
</script>
<template>
  <div
    class="sheet-view"
    :class="{ isolated, 'row-mode': rowMode, 'single-mode': singleReader }"
    :style="{ '--guide-height': guideSize + 'px' }"
  >
    <ScoreReaderBar
      v-if="singleReader || (!isolated && !rowMode)"
      :class="{ 'preview-bar': !singleReader }"
      v-model:lines="layerSettings"
      v-model:lyrics="lyrics"
      :names="names"
      :tip="tip"
      :has-lyrics="hasLyrics"
      :instrument="instrument"
      v-model:show-mini="showMini"
    >
      <button
        v-if="singleReader"
        class="mode"
        :aria-label="tr('staffView.multiLine')"
        :title="tr('staffView.multiLine')"
        @click="emit('multi')"
      >
        <Rows3 :size="15" />{{ tr('staffView.multiLine') }}
      </button>
      <button class="paging" @click="pageMode = !pageMode">
        {{ pageMode ? tr('staffView.horizontalScroll') : tr('staffView.autoPageTurn') }}
      </button>
      <div class="page-group" role="group" :aria-label="tr('scorePaper.turnPage')">
        <button
          :aria-label="tr('staffView.prevPage')"
          :title="tr('staffView.prevPage')"
          :disabled="!page"
          @click="page--"
        >
          <ChevronLeft :size="17" />
        </button>
        <span>{{ page + 1 }} / {{ pages.length }}</span>
        <button
          :aria-label="tr('staffView.nextPage')"
          :title="tr('staffView.nextPage')"
          :disabled="page === pages.length - 1"
          @click="page++"
        >
          <ChevronRight :size="17" />
        </button>
      </div>
    </ScoreReaderBar>
    <div
      ref="host"
      class="paper"
      :class="{ 'practice-preview': practicePreview, 'stacked-page': pageMode && lines.every(Boolean) }"
      :inert="singleReader && judging"
      v-on="gestures"
      @click.capture="beforeClick"
    >
      <div ref="draw" class="engraving"></div>
      <CountInSpotlight
        v-if="countdown && startBar && steps[current]"
        :countdown="countdown"
        :bar="steps[current].bar"
        :box="startBar"
      />
      <button
        v-for="{
          x,
          top,
          pad,
          i,
          size,
          markScale,
          baseline,
          numbers,
          signsHeight,
          stride,
          local,
          description,
        } in targets"
        :key="i"
        :style="{
          left: x + 'px',
          width: size ? size + 'px' : undefined,
          '--tab-scale': size ? Math.min(1, size / 48) : undefined,
          '--hold-step': stride ? stride + 'px' : undefined,
          '--number-scale': size ? Math.min(1, size / 36) : undefined,
          top: top + 'px',
          paddingTop: pad + 'px',
          '--caption': pad - signsHeight - 22 + 'px',
        }"
        :disabled="outside(i) && !selectable"
        :tabindex="outside(i) && previewNote === undefined ? -1 : undefined"
        :data-practice="practiceRole(i)"
        :data-practice-active="practicePreview?.active && practiceRole(i) ? true : undefined"
        :aria-label="description"
        :data-note="rowMode || (instrument && !secondary) ? globalIndex(i) : undefined"
        :aria-current="(rowMode || instrument) && i === current ? 'true' : undefined"
        :data-grade="feedback?.[globalIndex(i)]"
        :class="{
          selected: i === current,
          listening: replayingIndex === globalIndex(i),
          revised: editedNotes?.has(globalIndex(i)),
          issue: errors?.[globalIndex(i)],
          anchor: i === anchor,
          outside: outside(i),
          selecting: highlighted(i),
          tied: steps[i].tieIn,
        }"
        :title="
          instrument ? description : errors?.[globalIndex(i)] || (rowMode ? description : steps[i].name)
        "
        @click="(previewNote !== undefined || !outside(i)) && emit('seek', i)"
      >
        <span
          v-if="flags?.[globalIndex(i)]"
          class="bookmark-flag"
          aria-hidden="true"
          :class="{ difficult: flags[globalIndex(i)].difficult }"
        ></span>
        <span
          v-if="upperMarks[local]"
          class="score-mark"
          :data-instrument="instrument"
          :style="{ transform: 'scaleX(' + markScale + ')' }"
          >{{ upperMarks[local] }}</span
        >
        <span class="noteMarks" v-if="captions[local]" :title="captions[local]">{{
          captions[local]
        }}</span>
        <span
          class="numbered"
          v-if="lines[1]"
          :style="{ height: numbers + 'px', paddingTop: baseline - figures[local].above + 'px' }"
        >
          <NumberGlyph
            v-for="(tone, k) of figures[local].tones"
            :key="k"
            v-bind="tone"
            :style="{
              marginTop:
                (k === figures[local].tones.length - 1
                  ? Math.max(9, tone.oct * 5 + 1)
                  : Math.max(0, tone.oct * 5)) + 'px',
              marginBottom:
                (k === figures[local].tones.length - 1 ? 0 : 2 + Math.max(0, -tone.oct * 5)) + 'px',
            }"
            :bars="k === figures[local].tones.length - 1 ? figures[local].bars : 0"
            :dots="k === figures[local].tones.length - 1 ? figures[local].dots : 0"
            :extra="k === figures[local].tones.length - 1 ? figures[local].extra : 0"
            :hold-beat="i === current && k === figures[local].tones.length - 1 ? holdBeat : undefined"
            :override="k === figures[local].tones.length - 1 ? figures[local].override : ''"
          />
        </span>
        <span v-if="lines[2] && instrument === 'guitar'" class="guitar-tab">
          <b
            v-if="details[local].fret"
            :style="{ top: (details[local].fret!.string - 1) * 12 + 'px' }"
            >{{ details[local].fret!.fret }}</b
          >
          <b v-else class="rest">{{
            steps[i].midi === null ? tr('staffView.rest') : tr('staffView.out')
          }}</b>
        </span>
        <span class="key-guide harmonica-guide" v-else-if="lines[2] && instrument === 'harmonica'">
          <template v-if="details[local].reed">
            <b class="hole-number"
              >{{ details[local].reed!.hole }}<span>{{ tr('staffView.hole') }}</span></b
            >
            <small :class="details[local].reed!.draw ? 'draw' : 'blow'"
              >{{
                details[local].reed!.draw
                  ? tr('compositionHarmonica.draw')
                  : tr('compositionHarmonica.blow')
              }}<span v-if="details[local].reed!.slide">{{ tr('staffView.symbol2') }}</span></small
            >
          </template>
          <small v-else class="rest">{{
            steps[i].midi === null ? tr('staffView.rest') : tr('staffView.out')
          }}</small>
        </span>
        <span class="key-guide" v-else-if="lines[2] && instrument === 'piano'">
          <b>{{ uiLabel(steps[i].name) }}</b>
          <small v-if="details[local].key" :class="{ black: details[local].key!.black }">{{
            tr('staffView.key', { v0: details[local].key!.number })
          }}</small>
          <small v-else-if="steps[i].midi !== null">{{ tr('staffView.out') }}</small>
        </span>
        <span class="key-guide" v-else-if="lines[2] && instrument === 'voice'">
          <b>{{ details[local].voice?.syllable ?? tr('staffView.rest') }}</b>
          <small>{{ details[local].voice?.target }}</small>
        </span>
      </button>
      <slot name="overlay" :positions="positions" :grid="staffGrid" :measures="measures" />
    </div>
    <small v-if="warning">{{ warning }}</small>
  </div>
</template>
<style scoped>
.single-mode {
  container: sheetreader / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr;
  min-height: 100%;
  gap: 6px;
}
.single-mode .notation {
  grid-area: 1 / 1;
}
.single-mode::before {
  content: '';
  grid-area: 2 / 1;
  background: #fbfaf5;
  border-radius: 13px;
}
.paging {
  margin-left: auto;
  color: var(--green);
}
.single-mode .paper {
  grid-area: 2 / 1;
  align-self: center;
  margin: 6px 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color-scheme: light;
  scrollbar-width: thin;
  scrollbar-color: #b2b0bb transparent;
}
/* Leave room for two systems with all three layers, slurs and tuplets.
   Keep the scale steady across page turns and the toolbar at native size. */
@container single-reader (max-height: 510px) {
  .single-mode .stacked-page {
    zoom: 0.9;
  }
}
@container single-reader (max-height: 465px) {
  .single-mode .stacked-page {
    zoom: 0.82;
  }
}
.preview-bar {
  margin-block: 12px;
  flex-wrap: wrap;
}
.paper {
  position: relative;
  overflow-x: auto;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: #fcfcf8;
}
.engraving {
  width: max-content;
  pointer-events: none;
}
/* Keep the app-wide icon stroke width off the engraved SVG. */
.engraving :deep(svg) {
  display: block;
  stroke-width: 0.3;
}
.engraving :deep(.vf-stave) {
  stroke: #666c7d;
}
.isolated {
  min-width: 0;
}
.isolated .paper {
  background: #f4f6fc;
  border: 0;
}
.isolated .engraving {
  width: 100%;
}
.isolated .engraving :deep(svg) {
  width: 100%;
  height: 147px;
}
.paper button {
  /* Both ends of a playhead move must change on the beat, without the global button fade. */
  transition: none;
  position: absolute;
  transform: translateX(-50%);
  width: 48px;
  display: flex;
  flex-direction: column;
  gap: 0;
  align-items: center;
  border-radius: 8px;
  justify-content: flex-start;
  min-height: 0;
  padding-inline: 0;
  padding-bottom: 0;
  border: 0;
}
.paper button:hover,
.paper button.selected {
  background: #a188ff42;
  box-shadow: inset 0 -3px #6845cf;
}
.paper button.issue {
  background: #ed996447;
  box-shadow: inset 0 -3px #ae4523;
}
.paper button:disabled,
.paper button.outside:not(.selecting) {
  opacity: 0.38;
}
.bookmark-flag {
  position: absolute;
  top: -13px;
  width: min(11px, 85%);
  height: 12px;
  background: #6646bf;
  border-radius: 2px 2px 0 0;
  clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 70%, 0 100%);
}
.bookmark-flag.difficult {
  background: #bd520a;
}
.score-mark {
  position: absolute;
  top: 2px;
  width: max-content;
  white-space: nowrap;
  padding: 0 4px;
  border-radius: 5px;
  font:
    700 14px/18px Arial,
    sans-serif;
  letter-spacing: normal;
  color: #166250;
  background: #d6efe6;
}
.score-mark[data-instrument='piano'],
.score-mark[data-instrument='guitar'] {
  color: #51388b;
  background: #eae4fb;
}
.noteMarks {
  position: absolute;
  top: var(--caption);
  max-width: 48px;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  font-size: 12px;
  color: #575897;
}
.numbered {
  display: flex;
  flex-direction: column;
  flex: none;
  align-items: center;
  box-sizing: border-box;
  color: #242338;
}
.sheet-view.row-mode .paper {
  background: transparent;
  border: 0;
  border-radius: 0;
  overflow: hidden;
}
.sheet-view:is(.row-mode, .single-mode) .paper button {
  --ink: #242338;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  border-radius: 6px;
}
:is(.row-mode, .single-mode) .paper button:enabled:hover:not(.selected) {
  background: #8571c721;
  box-shadow: inset 0 -2px #9176d8;
}
:is(.row-mode, .single-mode) .paper button.selected {
  background: #a48aff52;
  box-shadow:
    inset 0 -3px #7451d7,
    inset 0 3px #7451d7;
  color: #50339e;
}
:is(.row-mode, .single-mode) .paper button.issue {
  box-shadow: inset 0 -3px #bf4c28;
}
:is(.row-mode, .single-mode) .paper button.anchor {
  background: #ffb64340;
  outline: 2px solid #d28315;
  outline-offset: -2px;
}
:is(.row-mode, .single-mode) .paper button.anchor.selected {
  background: #a48aff52;
  box-shadow: inset 0 -5px #7451d7;
}
:is(.row-mode, .single-mode) .noteMarks {
  max-width: 100%;
  line-height: 18px;
}
.numbered {
  transform: scaleX(var(--number-scale, 1));
}
.row-mode > small {
  color: #874621;
}
.paper button[data-note] {
  -webkit-user-select: none;
  user-select: none;
  touch-action: pan-x pan-y;
  cursor: pointer;
  padding-bottom: 0;
}
.paper button.revised:not(.selected) {
  background: #7953d519;
  box-shadow: inset 0 -3px #997de4;
}
/* The hit target spans all visible layers at the final engraved x position.
   Keep overlays out of layout so ties, beams and the two baselines stay put. */
.paper button[data-note][data-practice] {
  opacity: 1;
}
.paper button[data-practice]:not(.selected, .issue, :hover) {
  background: #7753dc13;
}
.paper button[data-practice='target']::before {
  content: '';
  pointer-events: none;
  position: absolute;
  inset: 0;
  border-radius: 6px;
  border: 1.5px dashed #724ccf;
  background: #774add16;
  z-index: -1;
}
.paper button[data-practice='target'][data-practice-active]::before {
  border-style: solid;
}
.practice-preview button[data-note].selected::after {
  content: '';
  pointer-events: none;
  position: absolute;
  inset: 3px auto 3px 0;
  width: 3px;
  background: #09715c;
  border-radius: 2px;
}
.paper button[data-grade='good'] {
  --mark-color: #198360;
  --mark-fill: #46b88424;
}
.paper button[data-grade='pitch'] {
  --mark-color: #af7d00;
  --mark-fill: #f2cc3b49;
}
.paper button[data-grade='timing'] {
  --mark-color: #cb600d;
  --mark-fill: #eb861e43;
}
.paper button[data-grade='miss'] {
  --mark-color: #c5344e;
  --mark-fill: #ed556044;
}
.paper button[data-note][data-grade] {
  background-color: var(--mark-fill);
  box-shadow: inset 0 -4px var(--mark-color);
}
.paper button[data-note][data-grade].selected {
  outline: 2px solid #7451d7;
  outline-offset: -2px;
  box-shadow: inset 0 -6px var(--mark-color);
}
.paper button[data-note].selected.listening {
  outline: 3px solid #6042d5;
  outline-offset: -2px;
  box-shadow:
    inset 0 5px #6042d5,
    inset 0 -6px var(--mark-color, #6042d5);
  background-image: linear-gradient(#7954f333, transparent 55%);
}
.paper button[data-note].selecting,
.paper button[data-note].anchor {
  background: #ffb64340;
  outline: 2px solid #d28315;
  outline-offset: -2px;
}
.guitar-tab {
  position: relative;
  display: flex;
  justify-content: center;
  width: 100%;
  height: var(--guide-height);
  color: #202439;
}
.guitar-tab b {
  position: absolute;
  font-family: ui-monospace, monospace;
  font-size: 13px;
  min-width: 12px;
  height: 14px;
  line-height: 14px;
  padding: 0 2px;
  color: #182139;
  background: #fbfaf5;
  border-radius: 3px;
}
.guitar-tab .rest {
  top: 30px;
  font-size: 12px;
}
.key-guide {
  display: flex;
  flex-direction: column;
  align-items: center;
  height: var(--guide-height);
  gap: 1px;
  color: #3e306a;
  transform: scale(var(--tab-scale, 1));
}
.key-guide b {
  font-size: 14px;
  line-height: 15px;
}
.key-guide small {
  display: block;
  font-weight: 600;
  line-height: 14px;
  border-radius: 4px;
  color: #414361;
  font-size: 12px;
  padding: 0 3px;
  white-space: nowrap;
}
.paper button .key-guide small.black {
  background: #252337;
  color: #fff;
}
.harmonica-guide {
  white-space: nowrap;
  color: #24253e;
  justify-content: center;
}
.numbered + .harmonica-guide {
  justify-content: flex-start;
}
.harmonica-guide b span {
  font-size: 11px;
  font-weight: 500;
  margin-left: 1px;
  color: #63647b;
}
.paper button .harmonica-guide .blow {
  color: #005f75;
}
.paper button .harmonica-guide .draw {
  color: #934512;
}
.harmonica-guide small span {
  margin-left: 2px;
  border-radius: 3px;
  padding: 0 2px;
  color: white;
  background: #6140bb;
}
.paper button .harmonica-guide .rest {
  margin-block: auto;
  color: #63647b;
}
</style>
