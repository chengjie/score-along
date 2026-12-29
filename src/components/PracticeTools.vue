<script lang="ts">
import type { PracticeRange } from '../learning/practiceTools'
import type { Mark } from '../learning/scoreFiles'

export type ToolTab = 'focus' | 'sections' | 'instrument' | 'backing' | 'history'
export type Repeats = Pick<Mark, 'loop' | 'repeatCount' | 'restSeconds'>
export type DrillRequest = {
  title: string
  target: PracticeRange
  local: PracticeRange
  whole: PracticeRange
  bpm: number
  settings: Repeats
  cumulative?: boolean
  next?: (PracticeRange | Mark)[]
}
type Choice = PracticeRange & {
  title: string
  manual?: boolean
  hintIndex?: number
  tip?: string
  exact?: boolean
  source?: 'score' | 'mark'
  scoredBpm?: number
  mark?: Mark
  cumulative?: boolean
  next?: (PracticeRange | Mark)[]
}
export type ToolSelection = {
  tab: 'focus' | 'sections'
  choice: Choice
  all: boolean
  size: number
  anchor: number
  context: boolean
  repeats: 'once' | 'twice' | 'saved'
  speed: number
  dockLeft: boolean
}
</script>

<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, shallowRef, watch } from 'vue'
import { targetName } from '../learning/follow'
import { harmonicaShiftLabel } from '../learning/harmonicaShift'
import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Bookmark,
  CassetteTape,
  Check,
  ChevronRight,
  ListMusic,
  Minus,
  PanelLeft,
  PanelRight,
  PenLine,
  ScanLine,
  Shuffle,
  Wind,
  X,
} from '@lucide/vue'
import { practicePlan, breathHints, drillTempo, practiceHints } from '../learning/practiceTools'
import { inspect } from '../learning/analysis'
import { scoreMeter } from '../learning/scoreMeter'
import { segments } from '../learning/repertoire'
import { barRangeLabel, noteRangeLabel, noteGuide, type ScoreInstrument } from '../learning/scoreGuide'
import type { Commentary } from '../learning/critique'
import type { Sheet } from '../learning/scoreFiles'
import type { Reed } from '../music'
import type { ReviewBook } from '../learning/usePracticeHistory'
import PracticeHistory from './PracticeHistory.vue'

const props = defineProps<{
  initial: ToolTab
  selection?: ToolSelection
  book: ReviewBook
  topD: boolean
  sheet: Sheet
  original: number
  bpm: number
  current: number
  left: number
  right: number
  explicit: boolean
  bookmark?: Repeats
  hearing: boolean
  audioError: string
  instrument: ScoreInstrument
  routes: (Reed | null)[]
  sections: PracticeRange[]
  breaths: number[]
  assessment?: { commentary: Commentary; bpm: number }
  review: boolean
  warning: string
  shift: number
  freeOctave: boolean
}>()
const span = defineModel<number>('span', { required: true })
const emit = defineEmits<{
  close: []
  collapse: []
  compose: [selection?: PracticeRange]
  storeSheet: []
  reviewPlaying: [value: boolean]
  listen: [target: PracticeRange, bpm: number]
  stop: []
  start: [request: DrillRequest]
  breath: [index: number]
  record: []
  atlas: [index: number]
}>()

const tabs = computed(
  () =>
    [
      ['focus', tr('practiceTools.drills'), tr('practiceTools.targetedPractice')],
      ['sections', tr('practiceTools.sections'), tr('practiceTools.sectionPractice')],
      ['instrument', tr('practiceTools.instrument'), tr('practiceTools.instrumentAids')],
      ['backing', tr('common.backing'), tr('practiceTools.backingAndPlayback')],
      ['history', tr('practiceTools.review'), tr('practiceHistory.practiceReview')],
    ] as const,
)
const tab = ref<ToolTab>(props.initial)
const browsingHistory = computed(() => tab.value === 'history')
const historyView = ref<InstanceType<typeof PracticeHistory>>()
const historyFeedback = computed(() => historyView.value?.display)
function stopHistory() {
  historyView.value?.stop()
}
function pickReview(index: number, title: string, detail: string, bpm: number) {
  stopHistory()
  select({ left: index, right: index, title, tip: detail, source: 'score', scoredBpm: bpm })
}
const all = ref(props.selection?.all ?? false)
const steps = computed(() => props.sheet.steps)
function soundingName(i: number) {
  return targetName(steps.value[i], {
    harmonicaShift: props.instrument === 'harmonica' ? props.shift : 0,
  })
}
const full = computed(() => props.left === 0 && props.right === steps.value.length - 1)
const scope = computed(() =>
  all.value ? { left: 0, right: steps.value.length - 1 } : { left: props.left, right: props.right },
)
const inScope = (r: PracticeRange) => r.left <= scope.value.right && r.right >= scope.value.left
const grid = computed(() => scoreMeter(steps.value, 0, steps.value.length - 1))
const measure = (i: number) => steps.value[i].bar
function where(i: number) {
  const s = steps.value[i]
  return tr('scorePractice.atBeat', { v0: s.bar, v1: grid.value.at(s.start - grid.value.start).beat })
}
function bars(r: PracticeRange) {
  const l = measure(r.left),
    end = measure(r.right)
  return barRangeLabel(l, end)
}
function describe(r: PracticeRange) {
  if (r.left === r.right) return where(r.left)
  return bars(r) + ' · ' + noteRangeLabel(r.left, r.right)
}
const parts = computed(() => props.sections.filter(inScope))
const firstNumber = computed(() => props.sections.indexOf(parts.value[0]) + 1)
const size = ref(props.selection?.size ?? 4)
const groups = computed(() => segments(props.sheet, size.value).filter(inScope))
const difficult = computed(() =>
  props.sheet.marks.filter((m) => m.difficult && inScope(m)).sort((a, b) => a.left - b.left),
)
const analysis = computed(() => inspect(steps.value))
const hints = computed(() => practiceHints(steps.value, scope.value, analysis.value))

const source = computed(() => props.assessment?.commentary)
const reviewed = computed<Choice | undefined>(() => {
  const c = source.value
  if (c?.check || !c?.focus) return
  return {
    left: c.focus.index,
    right: c.focus.index,
    title: c.title,
    tip: c.observation,
    source: 'score',
  }
})
const pick = shallowRef<Choice>()
const copyRange = computed(() => {
  if (pick.value?.manual) return { left: pick.value.left, right: pick.value.right }
  if (props.explicit && !all.value) return { left: props.left, right: props.right }
})
const preparing = computed(
  () => tab.value === 'focus' || tab.value === 'sections' || (browsingHistory.value && !!pick.value),
)
const anchor = ref(props.current)
const context = ref(true)
const speed = ref(props.bpm)
const markTempo = computed(() =>
  !all.value && pick.value?.source !== 'score' ? props.bookmark : undefined,
)
const savedRepeat = computed(() => pick.value?.mark ?? markTempo.value)
const repeats = ref<ToolSelection['repeats']>('once')
const settings = computed<Repeats>(() => {
  if (repeats.value === 'saved' && savedRepeat.value) return savedRepeat.value
  return repeats.value === 'twice'
    ? { loop: true, repeatCount: 2, restSeconds: 2 }
    : { loop: false, repeatCount: 0, restSeconds: 0 }
})
// Suggestions shown on opening a tab are not explicit selections. Only a
// player's own choice overrides the existing score range for composing.
function select(c: Choice, manual = true) {
  pick.value = { ...c, manual }
  anchor.value = c.left
  context.value = !c.exact
  repeats.value = savedRepeat.value ? 'saved' : 'once'
  speed.value =
    c.mark?.bpm ??
    drillTempo(
      props.original,
      props.bpm,
      c.source === 'score' ? 'score' : markTempo.value ? 'bookmark' : 'manual',
      c.scoredBpm ?? props.assessment?.bpm,
    )
}
function mine(manual = true) {
  select(
    {
      left: props.left,
      right: props.right,
      title: tr('practiceTools.mySelection'),
      exact: !!props.bookmark || props.right - props.left > 1,
    },
    manual,
  )
}
function currentPhrase(manual = true) {
  const r =
    parts.value.find((v) => v.left <= props.current && v.right >= props.current) ?? parts.value[0]
  if (r) {
    select({ ...r, title: tr('practiceTools.currentPhrase'), exact: true }, manual)
    anchor.value = props.current
  } else pick.value = undefined
}
function initialChoice() {
  anchor.value = props.current
  if (browsingHistory.value || tab.value === 'backing' || tab.value === 'instrument') {
    pick.value = undefined
    return
  }
  if (tab.value === 'sections') return currentPhrase(false)
  if (reviewed.value && (props.review || !props.explicit) && inScope(reviewed.value))
    return select(reviewed.value, false)
  if (props.explicit && !all.value) {
    mine(false)
    anchor.value = props.current
    return
  }
  currentPhrase(false)
}
if (props.selection) {
  pick.value = props.selection.choice
  anchor.value = props.selection.anchor
  context.value = props.selection.context
  speed.value = props.selection.speed
  repeats.value = props.selection.repeats
} else initialChoice()
watch([tab, all], initialChoice, { flush: 'sync' })
watch(
  () => [props.left, props.right, props.instrument, props.bpm, props.assessment],
  () => {
    initialChoice()
  },
)
function point(i: number, end = i) {
  if (browsingHistory.value) return historyView.value?.point(i)
  if (tab.value === 'backing') return
  if (Math.min(i, end) < scope.value.left || Math.max(i, end) > scope.value.right) all.value = true
  anchor.value = i
  if (tab.value === 'instrument') return
  const single = i === end
  const left =
    single &&
    i > 0 &&
    !steps.value[i].tieIn &&
    steps.value[i].midi != null &&
    steps.value[i - 1].midi != null
      ? i - 1
      : i
  select(
    {
      left,
      right: end,
      title:
        single && left !== i ? tr('practiceTools.noteTransition') : tr('practiceTools.manualSelection'),
      exact: !single,
    },
    !single,
  )
  anchor.value = i
}
function seam(i: number) {
  const prev = parts.value[i - 1],
    next = parts.value[i]
  if (!prev || !next) return
  let l = prev.right
  while (l > prev.left && steps.value[l].midi === null) l--
  select({
    left: l,
    right: next.left,
    title: tr('practiceTools.seam', { v0: i + firstNumber.value - 1, v1: i + firstNumber.value }),
    tip: tr('practiceTools.connectTheLastNoteOfOne'),
  })
}
function series(index: number) {
  const list = parts.value.slice(0, index + 1)
  const start = list[0]
  if (!start) return
  select({
    ...start,
    title: tr('practiceTools.buildByPhrase'),
    cumulative: true,
    exact: true,
    next: list.slice(1).map((r) => ({ left: start.left, right: r.right })),
    tip: tr('practiceTools.afterEachPassStartFromThe'),
  })
}
function chooseMark(mark: Mark, chain = false) {
  select({
    left: mark.left,
    right: mark.right,
    title: chain ? tr('practiceTools.chainDifficultSpots') : mark.name,
    mark,
    exact: true,
    source: 'mark',
    tip: mark.memo,
    next: chain ? difficult.value.slice(1) : undefined,
  })
}
function randomPart() {
  const choices = groups.value.filter(
    (p) => p.left !== pick.value?.left || p.right !== pick.value?.right,
  )
  const g = choices[Math.floor(Math.random() * choices.length)] ?? groups.value[0]
  if (g) select({ ...g, title: tr('practiceTools.randomStart'), exact: true })
}
function calculate(withContext: boolean) {
  const c = pick.value
  if (!c) return
  // A dragged pair may itself be the entire original selection. Let the user
  // explicitly add context in that case without clipping either tied attack.
  const limit =
    props.explicit && !all.value && c.left === props.left && c.right === props.right
      ? { left: 0, right: steps.value.length - 1 }
      : scope.value
  return practicePlan(steps.value, c, limit, props.sections, withContext)
}
const expanded = computed(() => calculate(true))
const exact = computed(() => calculate(false))
const plan = computed(() => (context.value ? expanded.value : exact.value))
const practice = computed(() => plan.value?.local)
const adjustable = computed(
  () =>
    expanded.value?.local.left !== exact.value?.local.left ||
    expanded.value?.local.right !== exact.value?.local.right,
)
const positions = computed(() => {
  const range = practice.value,
    target = plan.value?.target
  if (!range || !target) return []
  const spans = []
  if (range.left < target.left) spans.push([tr('practiceTools.leadIn'), where(range.left)])
  spans.push([
    tr('practiceTools.target'),
    where(target.left) + (target.right !== target.left ? ' → ' + where(target.right) : ''),
  ])
  if (range.right > target.right) spans.push([tr('practiceTools.ending'), where(range.right)])
  return spans
})
const preview = computed(() => {
  if (tab.value === 'instrument') {
    const i = anchor.value
    return { left: i, right: i, targetLeft: i, targetRight: i }
  }
  const p = plan.value,
    r = practice.value
  if (!p || !r) return
  return { ...r, targetLeft: p.target.left, targetRight: p.target.right }
})
const dock = ref<HTMLElement>()
const dockLeft = ref(props.selection?.dockLeft ?? false)
function compositionSelection(): ToolSelection | undefined {
  if ((tab.value !== 'focus' && tab.value !== 'sections') || !pick.value?.manual) return
  return {
    tab: tab.value,
    choice: pick.value,
    size: size.value,
    all: all.value,
    anchor: anchor.value,
    context: context.value,
    speed: speed.value,
    repeats: repeats.value,
    dockLeft: dockLeft.value,
  }
}
function focusTab() {
  dock.value
    ?.querySelector<HTMLButtonElement>('.tool-tabs [aria-pressed=true]')
    ?.focus({ preventScroll: true })
}
function focusStart() {
  const launch =
    practice.value &&
    dock.value?.closest('.session')?.querySelector<HTMLButtonElement>('.practice-area .start:enabled')
  if (launch) launch.focus({ preventScroll: true })
  else focusTab()
}
function listen() {
  if (props.hearing) emit('stop')
  else if (practice.value) emit('listen', practice.value, speed.value)
}
defineExpose({
  compositionSelection,
  preview,
  point,
  focusStart,
  preparing,
  speed,
  repeats,
  savedRepeat,
  settings,
  practice,
  listen,
  start,
  browsingHistory,
  historyFeedback,
  stopHistory,
})
watch([practice, speed, tab], () => emit('stop'))
const wider = computed(
  () => practice.value && (practice.value.left < props.left || practice.value.right > props.right),
)
function start() {
  const c = pick.value,
    p = plan.value,
    local = practice.value
  if (!p || !local || !c) return
  stopHistory()
  emit('start', {
    title: c.title,
    local,
    target: p.target,
    whole: p.whole,
    bpm: speed.value,
    settings: settings.value,
    cumulative: c.cumulative,
    next: c.next,
  })
}
const canBreathe = computed(() => ['harmonica', 'voice'].includes(props.instrument))
const marked = computed(() => props.sheet.breaths?.includes(anchor.value))
const blocked = computed(
  () =>
    !marked.value &&
    (steps.value[anchor.value].midi === null ||
      steps.value[anchor.value].tieIn ||
      steps.value[anchor.value - 1]?.tieOut),
)
const instrumentNote = computed(() =>
  noteGuide(steps.value[anchor.value], props.instrument, props.shift, props.freeOctave),
)
const air = computed(() =>
  breathHints(steps.value, props.routes, props.bpm, props.breaths, span.value, scope.value),
)
const peak = computed(() => {
  if (props.instrument !== 'harmonica' || !practice.value) return 0
  return breathHints(
    steps.value,
    props.routes,
    speed.value,
    props.breaths,
    span.value,
    practice.value,
  ).reduce((max, h) => Math.max(max, h.seconds ?? 0), 0)
})
const badNotes = computed(() =>
  steps.value.flatMap((n, i) =>
    n.midi !== null && !props.routes[i] && inScope({ left: i, right: i }) ? [i] : [],
  ),
)
const clipped = computed(() => steps.value.slice(scope.value.left, scope.value.right + 1))
const stats = computed(() => (full.value || all.value ? analysis.value : inspect(clipped.value)))
const volume = ref(12)
watch([all, tab, size], () => {
  volume.value = 12
})
</script>
<template>
  <section
    class="tool-dock"
    :class="{ 'dock-left': dockLeft }"
    ref="dock"
    :aria-label="tr('practiceTools.practiceTools')"
  >
    <div class="tool-heading">
      <h3>{{ tr('practiceTools.practiceTools') }}</h3>
      <button
        :title="tr('practiceTools.previewAndCopyToAnEditor')"
        :aria-label="
          copyRange
            ? tr('compositionSource.composeFromSelection')
            : tr('compositionSource.composeFromCopy')
        "
        aria-haspopup="dialog"
        @click="emit('compose', copyRange)"
      >
        <PenLine :size="14" />{{
          copyRange
            ? tr('compositionSource.composeFromSelection')
            : tr('compositionSource.composeFromCopy')
        }}
      </button>
      <button
        :aria-label="dockLeft ? tr('practiceTools.moveRight') : tr('practiceTools.moveLeft')"
        :title="dockLeft ? tr('practiceTools.moveRight') : tr('practiceTools.moveLeft')"
        @click="dockLeft = !dockLeft"
      >
        <PanelRight v-if="dockLeft" :size="15" />
        <PanelLeft v-else :size="15" />
        <span v-if="!copyRange">{{
          dockLeft ? tr('practiceTools.moveRight') : tr('practiceTools.moveLeft')
        }}</span>
      </button>
      <button
        v-if="preparing && practice"
        :aria-label="tr('practiceTools.collapseTools')"
        :title="tr('practiceTools.hideToolsAndKeepThisPreview')"
        @click="emit('collapse')"
      >
        <Minus :size="17" />
      </button>
      <button
        :aria-label="tr('practiceTools.backToPlayAlongControls')"
        :title="tr('practiceTools.closeToolsEsc')"
        @click="emit('close')"
      >
        <X :size="17" />
      </button>
    </div>
    <div class="tool-tabs" role="group" :aria-label="tr('practiceTools.choosePracticeTool')">
      <button
        v-for="[id, text, label] in tabs"
        :key="id"
        :aria-label="label"
        :title="label"
        :aria-pressed="tab === id"
        @click="tab = id"
      >
        {{ text }}
      </button>
    </div>
    <div class="tool-scroll" :key="tab">
      <slot v-if="tab === 'backing'" />
      <PracticeHistory
        v-else-if="browsingHistory"
        ref="historyView"
        :book="book"
        :steps="steps"
        :instrument="instrument"
        :top-d="topD"
        :shift="shift"
        :free-octave="freeOctave"
        :index="pick?.left"
        @pick="pickReview"
        @clear="pick = undefined"
        @store-sheet="emit('storeSheet')"
        @playing="emit('reviewPlaying', $event)"
      />
      <template v-else>
        <div class="tool-line limits">
          <span>{{ tr('practiceTools.viewRange') }}</span>
          <select v-if="!full" :aria-label="tr('practiceTools.viewRange')" v-model="all">
            <option :value="false">
              {{ tr('practiceTools.selection', { v0: bars({ left, right }) }) }}
            </option>
            <option :value="true">{{ tr('common.entirePiece') }}</option>
          </select>
          <b v-else>{{ tr('practiceTools.entirePiecePhrases', { v0: sections.length }) }}</b>
        </div>
        <div v-if="instrument === 'harmonica' && badNotes.length" class="range-advice">
          <p>
            {{
              tr('practiceTools.notesOutsideTheHarmonicaSRange', { v0: badNotes.length, v1: warning })
            }}
          </p>
          <button v-if="tab !== 'instrument'" @click="tab = 'instrument'">
            {{ tr('practiceTools.viewRange2') }}<ChevronRight :size="14" />
          </button>
          <template v-else>
            <button v-for="i in badNotes.slice(0, volume)" :key="i" @click="anchor = i">
              {{ where(i) }} · {{ soundingName(i) }}
            </button>
            <button v-if="badNotes.length > volume" @click="volume += 12">
              {{ tr('practiceTools.moreSpots') }}
            </button>
          </template>
        </div>
        <template v-if="tab === 'focus'">
          <div v-if="source" class="review">
            <div class="tool-line">
              <b>{{ tr('practiceTools.thisAttempt') }}</b
              ><small>{{
                source.check ? tr('practiceTools.checkFirst') : assessment?.bpm + ' BPM'
              }}</small>
            </div>
            <button
              v-if="reviewed"
              class="tool-row"
              :aria-pressed="pick?.source === 'score'"
              @click="select(reviewed)"
            >
              <AudioLines :size="17" /><span
                ><strong>{{ source.title }}</strong><small>{{ source.observation }}</small></span
              >
            </button>
            <p v-else>{{ tr('practiceTools.comment', { v0: source.title, v1: source.suggestion }) }}</p>
          </div>
          <div class="tool-line section-name">
            <b>{{ tr('practiceTools.myPractice') }}</b
            ><small>{{ tr('practiceTools.clickOrDragOnTheScore') }}</small>
          </div>
          <div class="tool-actions">
            <button @click="currentPhrase()">
              <ListMusic :size="15" />{{ tr('practiceTools.currentPhrase') }}
            </button>
            <button v-if="explicit" @click="mine()">
              <ScanLine :size="15" />{{ tr('practiceTools.mySelection') }}
            </button>
            <button
              v-else-if="parts.length > 1"
              @click="
                seam(
                  Math.max(
                    1,
                    Math.min(parts.length - 1, parts.findIndex((r) => r.right >= current) + 1),
                  ),
                )
              "
            >
              {{ tr('practiceTools.practiceTransition') }}
            </button>
          </div>
          <details v-if="difficult.length">
            <summary>
              {{ tr('practiceTools.difficultSpotsBookmarks', { v0: difficult.length }) }}
            </summary>
            <button v-if="difficult.length > 1" class="plain" @click="chooseMark(difficult[0], true)">
              {{ tr('practiceTools.chainAllDifficultSpots') }}
            </button>
            <button
              v-for="(m, i) in difficult"
              :key="i"
              class="tool-row"
              @click="chooseMark(m)"
              :aria-pressed="pick?.mark === m"
            >
              <Bookmark :size="16" /><span
                ><strong>{{ m.name }}</strong
                ><small>{{ bars(m) }} · {{ m.bpm }} BPM {{ m.memo }}</small></span
              >
            </button>
          </details>
          <div class="tool-line section-name">
            <b>{{ tr('practiceTools.scoreTips') }}</b
            ><small>{{ tr('practiceTools.items', { v0: hints.length }) }}</small>
          </div>
          <p v-if="!hints.length">{{ tr('practiceTools.noClearPatternsInThisPassage') }}</p>
          <div v-for="(h, i) in hints.slice(0, volume)" :key="i" class="hint">
            <button
              class="tool-row"
              @click="select({ ...h, hintIndex: i })"
              :aria-pressed="pick?.hintIndex === i && pick.left === h.left"
            >
              <component
                :is="h.kind === 'leap' ? ArrowUpRight : h.kind === 'motif' ? ListMusic : AudioLines"
                :size="17"
              />
              <span
                ><strong
                  >{{ h.title }}{{ h.crossing ? tr('practiceTools.beyondSelection') : '' }}</strong
                ><small>{{ h.detail }}</small></span
              >
              <Check v-if="pick?.hintIndex === i && pick.left === h.left" :size="14" />
            </button>
            <div v-if="pick?.hintIndex === i && h.related" class="tool-actions variants">
              <button
                v-for="r in h.related.slice(0, volume)"
                :key="r.left"
                :aria-pressed="pick.left === r.left"
                @click="select({ ...r, title: h.title, hintIndex: i })"
              >
                {{ tr('practiceTools.compareBar', { v0: measure(r.left) }) }}
              </button>
            </div>
          </div>
          <button v-if="hints.length > volume" class="plain" @click="volume += 12">
            {{ tr('practiceTools.moreScoreTips') }}
          </button>
          <details>
            <summary>
              {{ tr('practiceTools.rangeAndMeterOnsetsRests', { v0: stats.notes, v1: stats.rests }) }}
            </summary>
            <p>{{ tr('practiceTools.theKeySignatureOnlySuggestsPossible') }}</p>
            <button
              class="plain"
              v-for="s in stats.signatures"
              :key="s.left"
              @click="point(scope.left + s.left)"
            >
              {{ tr('practiceTools.bar', { v0: s.bar, v1: uiLabel(s.key), v2: s.meter }) }}
            </button>
            <div v-if="stats.high >= 0" class="tool-actions">
              <button v-for="(n, j) in [stats.high, stats.low]" :key="j" @click="point(scope.left + n)">
                {{
                  tr('practiceTools.bars', {
                    v0: j ? tr('practiceTools.lowest') : tr('practiceTools.highest'),
                    v1: clipped[n].name,
                    v2: clipped[n].bar,
                  })
                }}
              </button>
            </div>
          </details>
        </template>
        <template v-else-if="tab === 'sections'">
          <div class="tool-line section-name">
            <b>{{ tr('practiceTools.naturalPhrases') }}</b
            ><small>{{ tr('practiceTools.splitAtRestsAndBreathMarks') }}</small>
          </div>
          <div class="tool-actions">
            <button
              @click="
                select({
                  left: 0,
                  right: steps.length - 1,
                  title: tr('practiceTools.practiceEntirePiece'),
                  exact: true,
                })
              "
            >
              {{ tr('practiceTools.practiceEntirePiece') }}
            </button>
            <button v-if="parts.length > 1" @click="series(parts.length - 1)">
              {{ tr('practiceTools.buildByPhrase') }}
            </button>
          </div>
          <div v-for="(r, i) in parts.slice(0, volume)" :key="r.left" class="part-row">
            <button
              class="tool-row"
              :aria-pressed="pick?.left === r.left && pick?.right === r.right"
              @click="
                select({
                  ...r,
                  title: tr('practiceTools.phrase', { v0: i + firstNumber }),
                  exact: true,
                  next: parts.slice(i + 1),
                })
              "
            >
              <strong>{{ tr('practiceTools.phrase', { v0: i + firstNumber }) }}</strong
              ><small>{{ bars(r) }}</small>
            </button>
            <button
              v-if="i"
              class="plain"
              :aria-label="
                tr('practiceTools.playSeam', { v0: i + firstNumber - 1, v1: i + firstNumber })
              "
              @click="seam(i)"
            >
              {{ tr('practiceTools.practiceTransition') }}
            </button>
          </div>
          <button class="plain" v-if="parts.length > volume" @click="volume += 12">
            {{ tr('practiceTools.morePhrases') }}
          </button>
          <div class="tool-line section-name">
            <b>{{ tr('practiceTools.splitByBars') }}</b>
            <select :aria-label="tr('practiceTools.phraseLength')" v-model="size">
              <option v-for="n in [1, 2, 4, 8, 16]" :key="n" :value="n">
                {{ tr('practiceTools.barsPerSection', { v0: n }) }}
              </option>
            </select>
          </div>
          <button class="plain" @click="randomPart">
            <Shuffle :size="15" />{{ tr('practiceTools.randomStart') }}
          </button>
          <button
            class="tool-row"
            v-for="(r, i) in groups.slice(0, volume)"
            :key="r.left"
            :aria-pressed="pick?.left === r.left && pick?.right === r.right"
            @click="select({ ...r, title: tr('practiceTools.section', { v0: i + 1 }), exact: true })"
          >
            {{ tr('practiceTools.sectionBar', { v0: i + 1, v1: r.bar }) }}
          </button>
          <button v-if="groups.length > volume" class="plain" @click="volume += 12">
            {{ tr('practiceTools.moreSections') }}
          </button>
        </template>
        <template v-else>
          <div class="tool-line section-name">
            <b>{{ where(anchor) }}</b><strong>{{ uiLabel(steps[anchor].name) }}</strong>
          </div>
          <p v-if="instrumentNote">{{ instrumentNote }}</p>
          <p v-else-if="instrument === 'harmonica' && steps[anchor].midi !== null">
            {{
              tr('practiceTools.harmonicaPitch', {
                v0: soundingName(anchor),
                v1: harmonicaShiftLabel(shift),
              })
            }}
          </p>
          <p v-else>{{ tr('practiceTools.selectANoteOnTheScore') }}</p>
          <template v-if="canBreathe">
            <button class="breath-button" :disabled="blocked" @click="emit('breath', anchor)">
              <Wind :size="16" />{{
                marked
                  ? tr('practiceTools.removeBreathMark')
                  : tr('practiceTools.breatheBeforeThisNote')
              }}
            </button>
            <p>
              {{
                blocked
                  ? tr('practiceTools.selectANoteOnsetYouCan')
                  : tr('practiceTools.confirmToSaveToYourLibrary')
              }}
            </p>
            <template v-if="instrument === 'harmonica'">
              <div class="tool-line section-name">
                <b>{{ tr('practiceTools.breathReminders') }}</b
                ><small>{{ tr('practiceTools.spotsBpm', { v0: air.length, v1: bpm }) }}</small>
              </div>
              <label class="tool-line limit"
                >{{ tr('practiceTools.timeBetweenBreaths')
                }}<input
                  :aria-label="tr('practiceTools.timeBetweenBreaths')"
                  type="range"
                  min="2"
                  max="10"
                  v-model.number="span"
                />{{ tr('practiceTools.s', { v0: span }) }}</label
              >
              <p>{{ tr('practiceTools.estimatedFromTheScoreAndPractice') }}</p>
              <button
                v-for="r in air.slice(0, volume)"
                :key="r.right"
                class="tool-row"
                @click="anchor = r.left"
                :aria-pressed="anchor === r.left"
              >
                <Wind :size="16" /><span
                  ><strong>{{ where(r.left) }}</strong><small>{{ r.detail }}</small></span
                >
              </button>
              <button v-if="air.length > volume" class="plain" @click="volume += 12">
                {{ tr('practiceTools.moreBreathReminders') }}
              </button>
            </template>
            <template v-else>
              <button
                v-for="i in breaths.filter((i) => inScope({ left: i, right: i }))"
                :key="i"
                class="tool-row"
                @click="anchor = i"
              >
                {{ tr('practiceTools.breathMarked', { v0: where(i) }) }}
              </button>
            </template>
          </template>
          <button v-if="steps[anchor].midi !== null" class="plain" @click="emit('atlas', anchor)">
            <BookOpen :size="15" />{{ tr('practiceTools.lookUpThisNote') }}
          </button>
        </template>
      </template>
    </div>
    <div class="tool-bottom" v-if="preparing">
      <template v-if="plan && practice && pick">
        <div class="tool-line">
          <strong :title="pick.title">{{ pick.title }}</strong><small>{{ bars(practice) }}</small>
        </div>
        <div class="beats" aria-live="polite">
          <span v-for="[key, value] in positions" :key="key"><b>{{ key }}</b>{{ value }}</span>
        </div>
        <small v-if="audioError" class="warn" role="alert">{{ audioError }}</small>
        <small v-if="pick.tip">{{ pick.tip }}</small>
        <small v-if="wider" class="warn">{{
          tr('practiceTools.practiceWillIncludeNotesOutsideThe')
        }}</small>
        <small v-if="peak" class="warn">{{
          tr('practiceTools.estimatedTimeBetweenBreathsIsS', { v0: Number(peak.toFixed(1)) })
        }}</small>
        <label class="tool-line lead" v-if="adjustable">
          <span
            ><input type="checkbox" v-model="context" />{{
              tr('practiceTools.includeSurroundingBeats')
            }}</span
          >
          <small>{{ describe(practice).split(' · ').at(-1) }}</small>
        </label>
      </template>
      <p v-else>{{ tr('practiceTools.selectAPassageContainingAtLeast') }}</p>
      <div class="tool-actions shortcuts" v-if="tab === 'focus'">
        <button v-if="steps[anchor].midi !== null" @click="emit('atlas', anchor)">
          <BookOpen :size="14" />{{ tr('practiceTools.lookUpThisNote') }}
        </button>
        <button @click="emit('record')">
          <CassetteTape :size="14" />{{ tr('navigation.recordings') }}
        </button>
      </div>
    </div>
  </section>
</template>
<style scoped>
.tool-dock {
  position: absolute;
  /* Cover only the reader row. Keep the progress bar, piano and controls visible. */
  grid-row: 1 / 2;
  inset: 0 0 0 auto;
  z-index: 4;
  width: clamp(300px, 30%, 360px);
  max-width: 100%;
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 14px;
  box-shadow:
    0 8px 32px #17152b26,
    0 2px 6px #17152b0a;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  line-height: 1.45;
  --inset: 15px;
  font-variant-numeric: tabular-nums;
}
.tool-dock.dock-left {
  left: 0;
  right: auto;
}
.tool-dock :is(button, select) {
  font-size: 13px;
  min-height: 30px;
  border-radius: 8px;
  line-height: 1.4;
  color: var(--ink);
  background: var(--surface);
  font-weight: 540;
  padding: 5px 8px;
}
.tool-dock button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.tool-dock button:hover:enabled,
.tool-dock button[aria-pressed='true'],
.tool-dock .breath-button {
  background: var(--sea);
  color: var(--green);
}
.tool-dock :is(p, small) {
  display: block;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted);
  font-weight: 450;
  overflow-wrap: anywhere;
}
.tool-dock .warn,
.tool-dock .range-advice p {
  color: var(--peach, #94450e);
}
.tool-dock .range-advice {
  margin: 8px 0;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--surface);
}
.tool-dock .range-advice button {
  color: var(--green);
  padding: 3px;
  min-height: 26px;
}
.tool-line,
.tool-heading,
.tool-tabs,
.tool-actions,
.part-row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.tool-line,
.tool-heading {
  justify-content: space-between;
}
.tool-heading {
  padding: 10px var(--inset) 8px;
  gap: 4px;
  white-space: nowrap;
}
.tool-heading h3 {
  font-size: 17px;
  margin: 0 auto 0 0;
  font-weight: 650;
}
.tool-heading button {
  background: transparent;
  color: var(--muted);
  padding: 5px 4px;
  gap: 4px;
}
.tool-tabs {
  margin: 0 var(--inset) 8px;
  background: var(--surface);
  border-radius: 9px;
  padding: 3px;
  gap: 3px;
}
.tool-tabs button {
  flex: 1;
  min-width: 0;
  min-height: 29px;
  padding: 3px 6px;
  white-space: nowrap;
  color: var(--muted);
}
.tool-tabs button[aria-pressed='true'] {
  background: var(--panel);
  color: var(--green);
  box-shadow: 0 1px 3px #22194c12;
  font-weight: 650;
}
.tool-scroll,
.tool-bottom {
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.tool-scroll {
  min-height: 0;
  flex: 1;
  padding: 0 var(--inset) 12px;
}
.limits {
  color: var(--muted);
  border-bottom: 1px solid var(--line);
  padding-bottom: 7px;
  min-height: 34px;
}
.limits select {
  min-width: 0;
  max-width: 72%;
  background: transparent;
}
.section-name {
  margin: 14px 0 7px;
}
.section-name b,
.review b {
  font-size: 14px;
}
.review {
  margin-top: 10px;
}
.review p {
  margin-top: 5px;
}
.tool-actions {
  flex-wrap: wrap;
}
.tool-actions button {
  flex: auto;
}
.tool-row,
.tool-dock .plain {
  background: transparent;
  min-width: 0;
  text-align: left;
}
.tool-dock .tool-row {
  min-height: 39px;
  justify-content: flex-start;
  width: 100%;
  overflow-wrap: anywhere;
  background: transparent;
  gap: 10px;
  padding: 8px 9px;
}
.tool-dock .tool-row svg {
  flex: none;
  color: var(--green);
}
.tool-row span {
  flex: 1;
}
.tool-row[aria-pressed='true'] small {
  color: inherit;
}
.tool-row strong {
  font-weight: 590;
}
.tool-dock .plain {
  color: var(--green);
  white-space: nowrap;
}
.variants button {
  font-size: 12px;
}
.tool-scroll details {
  margin-top: 8px;
  border-top: 1px solid var(--line);
  padding-top: 5px;
}
.tool-scroll summary {
  padding: 7px 0;
  cursor: pointer;
  color: var(--muted);
}
.tool-dock .breath-button {
  width: 100%;
  margin: 10px 0 6px;
}
.tool-dock label {
  font-size: 13px;
  min-height: 25px;
  margin: 4px 0;
  font-weight: 500;
  color: var(--ink);
}
.tool-dock input[type='range'] {
  min-width: 40px;
  flex: 1;
  width: 30%;
  accent-color: var(--accent);
}
.tool-dock .lead span {
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.tool-bottom {
  max-height: 48%;
  padding: 11px var(--inset);
  border-top: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.tool-bottom .tool-line strong {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 14px;
}
.tool-bottom .tool-line:not(.lead) small {
  white-space: nowrap;
}
.tool-bottom > small {
  margin: 4px 0;
}
.beats {
  display: grid;
  gap: 2px;
  margin-top: 5px;
  color: var(--muted);
  font-size: 12px;
}
.beats span {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 8px;
  text-wrap: pretty;
}
.beats b {
  color: var(--green);
  font-weight: 600;
}
.shortcuts {
  margin-top: 7px;
}
.shortcuts button {
  background: none;
  color: var(--muted);
  font-size: 12px;
}
@media (max-height: 740px) {
  .tool-dock {
    --inset: 11px;
  }
  .tool-heading {
    padding-block: 6px;
  }
  .tool-tabs {
    margin-bottom: 5px;
  }
  .tool-bottom {
    padding-block: 7px;
  }
  .shortcuts {
    margin-top: 4px;
  }
  .section-name {
    margin: 9px 0 5px;
  }
}
</style>
