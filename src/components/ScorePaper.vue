<script setup lang="ts">
import { tr } from '../i18n'
import {
  computed,
  ref,
  shallowRef,
  onMounted,
  onBeforeUnmount,
  watch,
  nextTick,
  type ObjectDirective,
} from 'vue'
import { Minus, Plus, ChevronUp, ChevronDown, LocateFixed, Rows3 } from '@lucide/vue'
import StaffView, { type PracticePreview } from './StaffView.vue'
import ScoreReaderBar from './ScoreReaderBar.vue'
import type { CountIn } from './CountInSpotlight.vue'
import type { Step } from '../learning/score'
import type { Reed } from '../music'
import { paperRows } from '../learning/paperRows'
import {
  guideHeight,
  type BookmarkFlags,
  type NoteFeedback,
  type ScoreInstrument,
} from '../learning/scoreGuide'
import { useScoreDisplay } from '../learning/useScoreDisplay'
import { useScoreSelection } from '../learning/useScoreSelection'
import {
  zoomLevels,
  readingOffset,
  pageOffset,
  rowForNote,
  visibleLines,
  type LineBox,
} from '../learning/reading'
import { estimatedLines, measureLines, paperWindow } from '../learning/paperWindow'

const props = defineProps<{
  steps: Step[]
  current: number
  holdBeat?: number
  countdown?: CountIn
  left: number
  right: number
  errors?: Record<number, string>
  anchor?: number
  picking: boolean
  running: boolean
  judging: boolean
  practicePreview?: PracticePreview
  instrument?: ScoreInstrument
  routes?: (Reed | null)[]
  tonicOctave?: 4 | 5
  shift?: number
  freeOctave?: boolean
  feedback?: Record<number, NoteFeedback>
  canReplay?: (index: number) => boolean
  replayingIndex?: number | null
  breaths?: number[]
  flags?: BookmarkFlags
  editedNotes?: ReadonlySet<number>
}>()
const showMini = defineModel<boolean | undefined>('showMini', { default: undefined })
const emit = defineEmits<{ seek: [index: number]; range: [left: number, right: number]; legacy: [] }>()
const { lines, zoom, lyrics, names, tip } = useScoreDisplay(() => props.instrument)
const hasLyrics = computed(() => props.instrument === 'voice' && props.steps.some((s) => s.lyric))
const { gestures, beforeClick, preview } = useScoreSelection(
  () => props.steps,
  () => !props.judging && !props.editedNotes,
  ({ left, right }) => {
    focus()
    follow()
    emit('range', left, right)
  },
)
// A numbered score has no stave above the captions. Give it a larger
// design size, while keeping the reader's chosen zoom as a relative scale.
const factor = computed(() => {
  const scale = zoom.value / 100
  if (lines.value[0]) return scale
  if (props.instrument === 'harmonica' && lines.value[2]) return scale * 1.25
  return props.instrument === 'harmonica' || props.instrument === 'voice' ? scale * 1.4 : scale
})
const viewport = ref<HTMLElement>()
const width = ref(0)
const manual = ref(false)
const atTop = ref(true),
  atEnd = ref(false)
const firstVisible = ref(0),
  lastVisible = ref(0)
// Keep step slices stable across scrolling, cursor moves and feedback changes.
const layout = computed(() => {
  if (!width.value) return []
  const steps = props.steps
  return paperRows(steps, width.value, lines.value).map(({ start, end }, index) => ({
    start,
    end,
    index,
    steps: steps.slice(start, end + 1),
  }))
})
const rowFor = (note: number) => rowForNote(layout.value, note)
const active = computed(() => rowFor(props.current))
// Looking at a suggested exercise must not move the performance cursor.
const previewNote = computed(() =>
  props.practicePreview?.active ? undefined : props.practicePreview?.targetLeft,
)
const readingLine = computed(() =>
  previewNote.value === undefined ? active.value : rowFor(previewNote.value),
)
let boxes: LineBox[] = []
const rendered = shallowRef(paperWindow(boxes, 0, 0))
const systems = computed(() => layout.value.slice(rendered.value.from, rendered.value.to))
const estimated = computed(() =>
  Math.round(
    (35 +
      (lines.value[0] ? 98 : 0) +
      (lines.value[1] ? 47 : 0) +
      (lines.value[2] ? guideHeight(props.instrument) : 0)) *
      factor.value,
  ),
)
let target: number | undefined,
  frame = 0
function schedule() {
  if (viewport.value && !frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      measure()
    })
}
const observer = new ResizeObserver(schedule)
const vMeasure: ObjectDirective<HTMLElement> = {
  mounted: (el) => observer.observe(el, { box: 'border-box' }),
  beforeUnmount: (el) => observer.unobserve(el),
}
function locate() {
  const el = viewport.value
  if (!el || !boxes.length || !el.clientHeight) return
  const top = el.scrollTop
  atTop.value = top <= 1
  atEnd.value = top + el.clientHeight >= el.scrollHeight - 1
  if (atTop.value && atEnd.value) manual.value = false
  const { first, last, start, end } = visibleLines(boxes, top, el.clientHeight)
  firstVisible.value = start
  lastVisible.value = end
  const next = paperWindow(boxes, first, last)
  if (next.from !== rendered.value.from || next.to !== rendered.value.to) {
    rendered.value = next
    void nextTick(schedule)
  }
}
function measure() {
  const el = viewport.value
  if (!el || !el.clientWidth) return
  const nextWidth = Math.max(120, Math.floor((el.clientWidth - 32) / factor.value))
  if (nextWidth !== width.value) {
    width.value = nextWidth
    return
  }
  const nodes = el.querySelectorAll<HTMLElement>('.paper-system')
  if (!nodes.length) return
  const first = firstVisible.value
  const before = boxes[first]?.top
  const { from, to } = rendered.value
  measureLines(
    boxes,
    from,
    Array.from(nodes, (node) => node.getBoundingClientRect().height),
  )
  if (target !== undefined && boxes[target]) {
    el.scrollTop = boxes[target].top
    if (target >= from && target < to) target = undefined
  } else if (!manual.value) {
    // Prefer the lead-in over the following line when the target begins a row.
    const line = readingLine.value
    const row = layout.value[line]
    const span = props.practicePreview
    const lead =
      span &&
      !span.active &&
      line > 0 &&
      span.left < row.start &&
      span.targetRight <= row.end &&
      boxes[line].bottom - boxes[line - 1].top <= el.clientHeight
    el.scrollTop = readingOffset(boxes, lead ? line - 1 : line, el.scrollTop, el.clientHeight)
  } else if (before !== undefined && boxes[first]) el.scrollTop += boxes[first].top - before
  locate()
}
function changeZoom(delta: -1 | 0 | 1) {
  zoom.value = delta === 0 ? 100 : (zoomLevels[zoomLevels.indexOf(zoom.value) + delta] ?? zoom.value)
}
function follow() {
  manual.value = false
  target = undefined
  schedule()
}
function wheel(event: WheelEvent) {
  if (event.deltaY > 0 ? !atEnd.value : event.deltaY < 0 && !atTop.value) browse()
}
function browse() {
  if (atTop.value && atEnd.value) return
  manual.value = true
  target = undefined
}
function turn(direction: -1 | 1) {
  const el = viewport.value
  if (!el) return
  browse()
  el.scrollTop = pageOffset(boxes, el.scrollTop, el.clientHeight, direction)
  locate()
}
function point(i: number) {
  if (previewNote.value === undefined && (!props.picking || props.anchor !== undefined)) follow()
  focus()
  emit('seek', i)
}
function focus() {
  viewport.value?.focus({ preventScroll: true })
}
defineExpose({ turn, follow, focus, changeZoom })
watch(
  [lines, zoom, lyrics],
  () => {
    schedule()
  },
  { deep: true },
)
// The tools panel can reflow every line. Remember a note, never a row number.
let priorReading: number | undefined
watch(previewNote, (note, previous) => {
  if (note !== undefined && previous === undefined)
    priorReading = manual.value ? layout.value[firstVisible.value]?.start : undefined
  if (note === undefined && !props.practicePreview?.active && priorReading !== undefined) {
    manual.value = true
    target = rowFor(priorReading)
    schedule()
  } else follow()
})
watch([layout, estimated], ([rows, height], [old]) => {
  const reading = manual.value ? old[target ?? firstVisible.value]?.start : undefined
  target = reading === undefined ? undefined : Math.max(0, rowForNote(rows, reading))
  boxes = estimatedLines(rows.length, height)
  const index = target ?? Math.max(0, readingLine.value)
  rendered.value = paperWindow(boxes, index, index + 3)
  // Place the edit target as soon as the new rows are mounted. Waiting
  // for another animation frame can expose the beginning of a long score.
  void nextTick(props.editedNotes ? measure : schedule)
})
watch(
  readingLine,
  () => {
    if (manual.value) return
    if (props.editedNotes) measure()
    else schedule()
  },
  { flush: 'post' },
)
watch(
  () => props.running,
  (running) => {
    if (running) follow()
  },
)
onMounted(() => {
  observer.observe(viewport.value!)
  measure()
})
onBeforeUnmount(() => {
  observer.disconnect()
  cancelAnimationFrame(frame)
})
</script>

<template>
  <div class="sheet-view reader">
    <ScoreReaderBar
      v-model:lines="lines"
      v-model:lyrics="lyrics"
      :names="names"
      :tip="tip"
      :has-lyrics="hasLyrics"
      :instrument="instrument"
      v-model:show-mini="showMini"
    >
      <button
        v-if="!editedNotes"
        class="mode"
        @click="emit('legacy')"
        :title="tr('scorePaper.switchToHorizontalScrolling')"
        :aria-label="tr('scorePaper.singleLineScrolling')"
      >
        <Rows3 :size="15" />{{ tr('scorePaper.singleLine') }}
      </button>
      <div class="scale-group" role="group" :aria-label="tr('scorePaper.scoreSize')">
        <button
          :aria-label="tr('composer.zoomOut')"
          :title="tr('scorePaper.zoomOut')"
          :disabled="zoom === zoomLevels[0]"
          @click="changeZoom(-1)"
        >
          <Minus :size="15" />
        </button>
        <button
          class="zoom"
          :title="tr('scorePaper.resetTo1000')"
          :aria-label="tr('composer.resetZoom')"
          @click="changeZoom(0)"
        >
          {{ zoom }}%
        </button>
        <button
          :aria-label="tr('composer.zoomIn')"
          :title="tr('scorePaper.zoomIn')"
          :disabled="zoom === zoomLevels.at(-1)"
          @click="changeZoom(1)"
        >
          <Plus :size="15" />
        </button>
      </div>
      <button
        class="locate"
        :class="{ detached: manual }"
        :aria-label="tr('scorePaper.backToCurrentLine')"
        :title="
          manual ? tr('scorePaper.resumeAutoFollow') : tr('scorePaper.followTheCurrentAndNextLines')
        "
        @click="follow"
      >
        <LocateFixed :size="15" />{{
          manual ? tr('scorePaper.backToCurrentLine') : tr('scorePaper.follow')
        }}
      </button>
      <div class="page-group" role="group" :aria-label="tr('scorePaper.turnPage')">
        <button
          :aria-label="tr('scorePaper.pageUp')"
          :title="tr('scorePaper.pageUpPageUp')"
          :disabled="atTop"
          @click="turn(-1)"
        >
          <ChevronUp :size="17" />
        </button>
        <span>{{
          tr('scorePaper.lines', {
            v0: firstVisible + 1,
            v1: firstVisible === lastVisible ? '' : '–' + (lastVisible + 1),
            v2: layout.length,
          })
        }}</span>
        <button
          :aria-label="tr('scorePaper.pageDown')"
          :title="tr('scorePaper.pageDownPageDown')"
          :disabled="atEnd"
          @click="turn(1)"
        >
          <ChevronDown :size="17" />
        </button>
      </div>
    </ScoreReaderBar>
    <div
      class="paper-scroll"
      :class="{ 'with-practice': practicePreview }"
      tabindex="0"
      ref="viewport"
      role="region"
      :aria-label="tr('scorePaper.multiLineScore')"
      v-on="gestures"
      @click.capture="beforeClick"
      @scroll.passive="locate"
      @wheel.passive="wheel"
      @touchmove.passive="browse"
      @pointerdown.self="browse"
    >
      <div v-if="rendered.above" aria-hidden="true" :style="{ height: rendered.above + 'px' }" />
      <div
        v-for="r in systems"
        v-measure
        :key="r.start"
        class="paper-system"
        :class="{ here: active === r.index }"
        :data-start="r.start"
      >
        <div class="paper-content" :style="{ zoom: factor, width: width + 'px' }">
          <StaffView
            row-mode
            :staff-steps="steps"
            :row-start="r.start"
            :row-lines="lines"
            :row-lyrics="lyrics"
            :instrument="instrument"
            :routes="routes"
            :tonic-octave="tonicOctave"
            :shift="shift"
            :free-octave="freeOctave"
            :feedback="feedback"
            :can-replay="canReplay"
            :replaying-index="replayingIndex"
            :breaths="breaths"
            :flags="flags"
            :edited-notes="editedNotes"
            :preview="preview"
            :practice-preview="practicePreview"
            :row-width="width"
            :inert="judging"
            :steps="r.steps"
            :errors="errors"
            :anchor="anchor === undefined ? undefined : anchor - r.start"
            :current="active === r.index ? current - r.start : -1"
            :hold-beat="active === r.index ? holdBeat : undefined"
            :countdown="active === r.index ? countdown : undefined"
            :left="left - r.start"
            :right="right - r.start"
            @seek="(j) => point(r.start + j)"
          />
        </div>
      </div>
      <div v-if="rendered.below" aria-hidden="true" :style="{ height: rendered.below + 'px' }" />
    </div>
  </div>
</template>
<style scoped>
.reader {
  container: sheetreader / inline-size;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  gap: 6px;
}
.scale-group {
  display: flex;
  align-items: center;
  height: 32px;
  border-radius: 9px;
  background: var(--surface);
  margin-left: auto;
}
.scale-group .zoom {
  width: 54px;
  padding: 0;
  font-weight: 650;
  box-shadow:
    inset 1px 0 var(--line),
    inset -1px 0 var(--line);
}
.scale-group button:not(:disabled) {
  color: var(--green);
}
.notation .locate {
  color: var(--green);
}
.notation .locate.detached {
  background: var(--sea);
}
.paper-scroll {
  position: relative;
  user-select: none;
  -webkit-user-select: none;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overflow-anchor: none;
  background: #fbfaf5;
  color: #242637;
  border-radius: 13px;
  color-scheme: light;
  scrollbar-color: #b2b0bb transparent;
  scrollbar-width: thin;
}
.paper-scroll:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.paper-system {
  position: relative;
  padding: 4px 16px;
  box-sizing: border-box;
}
.paper-system:not(:last-child)::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 16px;
  right: 16px;
  height: 1px;
  background: #29213b19;
}
.paper-system.here::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 14%;
  bottom: 14%;
  width: 4px;
  background: #7d60de;
  border-radius: 5px;
}
.paper-content {
  min-height: 1px;
}
@container sheetreader (max-width: 800px) {
  .scale-group .zoom {
    width: 46px;
  }
}
@container sheetreader (max-width: 660px) {
  .with-practice .paper-system {
    padding-block: 2px;
  }
  .notation .locate {
    font-size: 0;
    gap: 0;
  }
}
</style>
