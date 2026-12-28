<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import { Minus, Plus, ChevronUp, ChevronDown, LocateFixed, Rows3 } from '@lucide/vue'
import StaffView, { type PracticePreview } from './StaffView.vue'
import ScoreReaderBar from './ScoreReaderBar.vue'
import type { CountIn } from './CountInSpotlight.vue'
import type { Step } from '../learning/score'
import { paperRows } from '../learning/paperRows'
import type { BookmarkFlags, NoteFeedback, ScoreInstrument } from '../learning/scoreGuide'
import { useScoreDisplay } from '../learning/useScoreDisplay'
import { useScoreSelection } from '../learning/useScoreSelection'
import { zoomLevels, readingOffset, pageOffset, type LineBox } from '../learning/reading'

const props = defineProps<{
  steps: Step[]
  current: number
  holdBeat?: number
  countdown?: CountIn
  left: number
  right: number
  errors: Record<number, string>
  anchor?: number
  picking: boolean
  running: boolean
  judging: boolean
  practicePreview?: PracticePreview
  instrument?: ScoreInstrument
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
const miniPiano = defineModel<boolean | undefined>('miniPiano', { default: undefined })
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
  const spacious = !lines.value[0] && (props.instrument === 'harmonica' || props.instrument === 'voice')
  return (zoom.value / 100) * (spacious ? 1.4 : 1)
})
const viewport = ref<HTMLElement>()
const width = ref(0)
const manual = ref(false)
const atTop = ref(true),
  atEnd = ref(false)
const firstVisible = ref(0),
  lastVisible = ref(0)
const blocks = shallowRef<LineBox[]>([])
const layout = computed(() => (width.value ? paperRows(props.steps, width.value, lines.value) : []))
const systems = computed(() =>
  layout.value.map(({ start, end }) => {
    const issues: Record<number, string> = {}
    for (let i = start; i <= end; i++) if (props.errors[i]) issues[i - start] = props.errors[i]
    return {
      start,
      end,
      steps: props.steps.slice(start, end + 1),
      issues,
    }
  }),
)
const rowFor = (note: number) => layout.value.findIndex((r) => note >= r.start && note <= r.end)
const active = computed(() => rowFor(props.current))
// Looking at a suggested exercise must not move the performance cursor.
const previewNote = computed(() =>
  props.practicePreview?.active ? undefined : props.practicePreview?.targetLeft,
)
const readingLine = computed(() =>
  previewNote.value === undefined ? active.value : rowFor(previewNote.value),
)
const rendered = ref({ from: 0, to: 11 })
const estimated = computed(() =>
  Math.round(
    (35 +
      (lines.value[0] ? 98 : 0) +
      (lines.value[1] ? 47 : 0) +
      (lines.value[2] ? (props.instrument === 'guitar' ? 74 : 32) : 0)) *
      factor.value,
  ),
)
const heights = new Map<number, number>()
const visible = (index: number) => index >= rendered.value.from && index <= rendered.value.to
let target: number | undefined,
  frame = 0
function schedule() {
  if (!frame)
    frame = requestAnimationFrame(() => {
      frame = 0
      measure()
    })
}
const observer = new ResizeObserver(schedule)
function observe(el: Element | null) {
  if (el) observer.observe(el)
}
function locate() {
  const el = viewport.value
  if (!el) return
  const top = el.scrollTop,
    bottom = top + el.clientHeight
  atTop.value = top <= 1
  atEnd.value = bottom >= el.scrollHeight - 1
  if (atTop.value && atEnd.value) manual.value = false
  const boxes = blocks.value
  const first = Math.max(
    0,
    boxes.findIndex((b) => b.bottom > top + 1),
  )
  const after = boxes.findIndex((b) => b.top >= bottom - 1)
  const last = after < 0 ? Math.max(0, boxes.length - 1) : Math.max(first, after - 1)
  // A sliver of the next system is not a readable line.
  firstVisible.value = first < last && boxes[first].bottom - top < 18 ? first + 1 : first
  lastVisible.value = last > firstVisible.value && bottom - boxes[last].top < 18 ? last - 1 : last
  if (boxes.length > 16) {
    const from = Math.max(0, first - 4),
      to = last + 4
    if (from !== rendered.value.from || to !== rendered.value.to) {
      rendered.value = { from, to }
      void nextTick(schedule)
    }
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
  const nodes = Array.from(el.querySelectorAll<HTMLElement>('.paper-system'))
  if (!nodes.length) return
  const first = firstVisible.value
  const before = blocks.value[first]?.top
  const boxes = nodes.map((n, i) => {
    if (visible(i) && n.querySelector('svg')) heights.set(i, n.offsetHeight)
    return { top: n.offsetTop, bottom: n.offsetTop + n.offsetHeight }
  })
  blocks.value = boxes
  if (target !== undefined && boxes[target]) {
    el.scrollTop = boxes[target].top
    if (visible(target) && heights.has(target)) target = undefined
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
  el.scrollTop = pageOffset(blocks.value, el.scrollTop, el.clientHeight, direction)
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
watch(layout, (rows, old) => {
  const reading = manual.value ? old[target ?? firstVisible.value]?.start : undefined
  target =
    reading === undefined
      ? undefined
      : Math.max(
          0,
          rows.findIndex((r) => r.end >= reading),
        )
  heights.clear()
  blocks.value = []
  const index = target ?? Math.max(0, readingLine.value)
  rendered.value =
    rows.length <= 16 ? { from: 0, to: 15 } : { from: Math.max(0, index - 4), to: index + 7 }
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
      :mini-piano="instrument === 'piano' ? miniPiano : undefined"
      @update:mini-piano="miniPiano = $event"
    >
      <button
        v-if="!editedNotes"
        class="mode"
        @click="emit('legacy')"
        title="切换到横向滚动的谱面"
        aria-label="单行滚动"
      >
        <Rows3 :size="15" />单行
      </button>
      <div class="scale-group" role="group" aria-label="谱面大小">
        <button
          aria-label="缩小谱面"
          title="缩小谱面 · −"
          :disabled="zoom === zoomLevels[0]"
          @click="changeZoom(-1)"
        >
          <Minus :size="15" />
        </button>
        <button class="zoom" title="恢复 100% · 0" aria-label="恢复谱面大小" @click="changeZoom(0)">
          {{ zoom }}%
        </button>
        <button
          aria-label="放大谱面"
          title="放大谱面 · +"
          :disabled="zoom === zoomLevels.at(-1)"
          @click="changeZoom(1)"
        >
          <Plus :size="15" />
        </button>
      </div>
      <button
        class="locate"
        :class="{ detached: manual }"
        aria-label="回到当前行"
        :title="manual ? '恢复自动跟随' : '当前行与下一行自动跟随'"
        @click="follow"
      >
        <LocateFixed :size="15" />{{ manual ? '回到当前行' : '跟随' }}
      </button>
      <div class="page-group" role="group" aria-label="翻谱">
        <button aria-label="向上翻谱" title="向上翻谱 · Page Up" :disabled="atTop" @click="turn(-1)">
          <ChevronUp :size="17" />
        </button>
        <span
          >{{ firstVisible + 1 }}{{ firstVisible === lastVisible ? '' : '–' + (lastVisible + 1) }} /
          {{ systems.length }} 行</span
        >
        <button aria-label="向下翻谱" title="向下翻谱 · Page Down" :disabled="atEnd" @click="turn(1)">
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
      aria-label="多行曲谱"
      v-on="gestures"
      @click.capture="beforeClick"
      @scroll.passive="locate"
      @wheel.passive="wheel"
      @touchmove.passive="browse"
      @pointerdown.self="browse"
    >
      <div
        v-for="(r, i) in systems"
        :key="r.start"
        class="paper-system"
        :class="{ here: active === i }"
        :data-start="r.start"
        :style="visible(i) ? undefined : { height: (heights.get(i) ?? estimated) + 'px' }"
      >
        <div
          v-if="visible(i)"
          class="paper-content"
          :ref="(el) => observe(el as Element | null)"
          :style="{ zoom: factor, width: width + 'px' }"
        >
          <StaffView
            row-mode
            :staff-steps="steps"
            :row-start="r.start"
            :row-lines="lines"
            :row-lyrics="lyrics"
            :instrument="instrument"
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
            :errors="r.issues"
            :anchor="anchor === undefined ? undefined : anchor - r.start"
            :current="active === i ? current - r.start : -1"
            :hold-beat="active === i ? holdBeat : undefined"
            :countdown="active === i ? countdown : undefined"
            :left="left - r.start"
            :right="right - r.start"
            @seek="(j) => point(r.start + j)"
          />
        </div>
      </div>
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
