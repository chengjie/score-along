<script setup lang="ts">
import { tr } from '../i18n'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { Step } from '../learning/score'
import {
  completeTies,
  compositionPitch,
  compositionRows,
  harmonyLane,
  harmonyPosition,
  selectionStrip,
  type StaffGrid,
} from '../learning/compositionPaper'
import { writtenLength } from '../learning/notation'
import { paperRows } from '../learning/paperRows'
import { firstIndex, rowForNote } from '../learning/reading'
import { barAt } from '../learning/scoreSession'
import { useScoreSelection, type ScoreSpan } from '../learning/useScoreSelection'
import StaffView from './StaffView.vue'

const props = defineProps<{
  steps: Step[]
  fixed?: boolean
  cursor: number
  selected: number
  end?: number
  playing: number
  holdBeat?: number
  gap?: number
  staff: boolean
  numbers: boolean
  tonicOctave: 4 | 5
  harmony?: boolean
  harmonyIndex?: number
  zoom: number
  beats: number
  fifths: number
}>()
const emit = defineEmits<{
  select: [index: number]
  harmony: [index: number]
  range: [first: number, last: number]
  position: [index: number, gap?: number]
  pitch: [midi: number, index: number, gap?: number]
}>()

const viewport = ref<HTMLElement>()
const factor = computed(() => props.zoom / 100)
const lines = computed(() => [props.staff, props.numbers])
const clientWidth = ref(0)
const width = computed(() => Math.max(120, Math.floor((clientWidth.value - 32) / factor.value)))
const height = ref(0)
const lane = computed(() => (props.harmony ? harmonyLane : 0))
const rowHeight = computed(
  () => ((props.staff ? 88 : 0) + (props.numbers ? 43 : 20) + 32 + lane.value) * factor.value,
)
const visibleRows = computed(() => Math.max(1, Math.floor(height.value / rowHeight.value)))
const sheet = computed(() => {
  if (props.fixed) {
    const score = props.steps
    const rows = paperRows(score, width.value, lines.value).map(({ start, end }) => ({
      start,
      end,
      steps: score.slice(start, end + 1),
    }))
    return { score, rows, insertion: score.length, end: 0 }
  }
  return compositionRows(
    props.steps,
    props.beats,
    props.fifths,
    width.value,
    lines.value,
    visibleRows.value,
    props.gap,
  )
})
const caret = computed(() => (props.cursor < props.steps.length ? props.cursor : sheet.value.insertion))
const current = computed(() => (props.playing >= 0 ? props.playing : props.selected))
const activeRow = computed(() =>
  rowForNote(sheet.value.rows, current.value < 0 ? caret.value : current.value),
)
const preview = shallowRef<ReturnType<typeof compositionPitch> & { index: number }>()

function selectSpan({ left, right }: ScoreSpan) {
  focus()
  emit('range', left, right)
}
function selectBar(index: number) {
  const span = barAt(props.steps, index)
  if (span) selectSpan(span)
}
// During a drag the gaps between notes also count. Resolve them against
// actual row geometry, including zoom, split measures and a partly blank tail.
function dragTarget(host: HTMLElement, x: number, y: number) {
  const bounds = host.getBoundingClientRect()
  const hit = document.elementFromPoint(
    Math.max(bounds.left + 18, Math.min(bounds.right - 18, x)),
    Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, y)),
  )
  const row = hit?.closest('.compose-row')
  if (!row || !host.contains(row)) return null
  let nearest: HTMLElement | null = null
  let distance = Infinity
  for (const note of row.querySelectorAll<HTMLElement>('button[data-note]')) {
    const box = note.getBoundingClientRect()
    const diff = Math.abs(x - box.left - box.width / 2)
    if (diff < distance) {
      nearest = note
      distance = diff
    }
  }
  return (
    nearest ?? host.querySelector<HTMLElement>('button[data-note="' + (props.steps.length - 1) + '"]')
  )
}
const {
  gestures,
  beforeClick,
  preview: dragging,
  origin,
} = useScoreSelection(
  () => props.steps,
  () => true,
  selectSpan,
  dragTarget,
)
const phrase = computed(() => {
  if (dragging.value) return completeTies(props.steps, dragging.value)
  if (props.selected >= 0 && props.end !== undefined && props.end > props.selected)
    return { left: props.selected, right: props.end }
})
function capture(event: MouseEvent) {
  beforeClick(event)
  if (!event.shiftKey || event.defaultPrevented) return
  const note = (event.target as Element).closest<HTMLElement>('button[data-note]')
  if (!note) return
  event.preventDefault()
  event.stopPropagation()
  const index = Number(note.dataset.note)
  const start = props.selected < 0 ? Math.min(props.cursor, props.steps.length - 1) : props.selected
  selectSpan({
    left: Math.min(start, index),
    right: index < start ? Math.max(start, props.end ?? start) : index,
  })
}

// Only engrave nearby rows on long drafts. The active row is always mounted,
// including when playback jumps to the beginning or a draft opens at its end.
const range = shallowRef({ from: 0, to: 10 })
function locate() {
  const el = viewport.value
  if (!el || sheet.value.rows.length <= 12) return
  const rows = el.children as HTMLCollectionOf<HTMLElement>
  const top = el.scrollTop
  const bottom = top + el.clientHeight
  const first = firstIndex(rows.length, (i) => rows[i].offsetTop + rows[i].offsetHeight > top)
  const after = firstIndex(rows.length, (i) => rows[i].offsetTop > bottom)
  const from = Math.max(0, first - 3)
  const to = Math.min(rows.length - 1, after + 3)
  if (from !== range.value.from || to !== range.value.to) range.value = { from, to }
}
function follow() {
  const el = viewport.value
  const row = el?.children[activeRow.value] as HTMLElement | undefined
  if (!el || !row || origin.value !== undefined) return
  const bottom = row.offsetTop + row.offsetHeight
  if (row.offsetTop < el.scrollTop || row.offsetHeight >= el.clientHeight) el.scrollTop = row.offsetTop
  else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight
  locate()
}
function focus() {
  viewport.value?.focus({ preventScroll: true })
}
defineExpose({ focus })
const observer = new ResizeObserver(() => {
  const el = viewport.value
  if (!el?.clientWidth) return
  clientWidth.value = el.clientWidth
  height.value = el.clientHeight
})
onMounted(() => observer.observe(viewport.value!))
onBeforeUnmount(() => observer.disconnect())
watch(
  [sheet, activeRow, current, caret, height],
  () => {
    preview.value = undefined
    void nextTick(follow)
  },
  { flush: 'post' },
)

function choose(index: number) {
  focus()
  emit('select', index)
}
function insert(index: number) {
  focus()
  emit('position', index)
}
function candidate(event: MouseEvent, grid: StaffGrid, index: number) {
  if (!props.staff || (event.type === 'click' && !event.detail)) return
  const el = event.currentTarget as HTMLElement
  const bounds = el.getBoundingClientRect()
  const pitch = compositionPitch(
    ((event.clientY - bounds.top) * el.offsetHeight) / bounds.height,
    grid,
    props.fifths,
    sheet.value.score[index]?.clef,
  )
  return pitch ? { ...pitch, index } : undefined
}
function useBeat(event: MouseEvent, grid: StaffGrid, index: number) {
  const point = candidate(event, grid, index)
  const gap = sheet.value.score[index].start - sheet.value.end
  focus()
  if (point) emit('pitch', point.midi, props.steps.length, gap)
  else emit('position', props.steps.length, gap)
}
function beatLabel(step: Step) {
  return tr('scorePractice.atBeat', { v0: step.bar, v1: writtenLength(step.offset + 1) })
}
</script>

<template>
  <div
    ref="viewport"
    class="composition-paper"
    :class="{ 'staff-only': !numbers, 'has-phrase': phrase && playing < 0 }"
    tabindex="0"
    role="region"
    :aria-label="tr('compositionPaper.scoreEditor')"
    v-on="gestures"
    @click.capture="capture"
    @scroll.passive="locate"
  >
    <template v-if="clientWidth">
      <div
        v-for="(row, r) in sheet.rows"
        :key="row.start"
        class="compose-row"
        :style="{ minHeight: Math.max(rowHeight, Math.floor(height / visibleRows)) + 'px' }"
      >
        <StaffView
          v-if="
            sheet.rows.length <= 12 ||
            r === activeRow ||
            (r >= range.from && r <= range.to) ||
            (origin !== undefined && origin >= row.start && origin <= row.end)
          "
          row-mode
          :style="{ zoom: factor, width: width + 'px' }"
          :steps="row.steps"
          :staff-steps="sheet.score"
          :row-start="row.start"
          :row-width="width"
          :row-lines="lines"
          :tonic-octave="tonicOctave"
          :blank-from="steps.length"
          :harmony-lane="lane"
          :current="r === activeRow && current >= 0 ? current - row.start : -1"
          :hold-beat="playing >= row.start && playing <= row.end ? holdBeat : undefined"
          :left="0"
          :right="row.steps.length - 1"
          @seek="choose(row.start + $event)"
        >
          <template #overlay="{ positions, grid, measures }">
            <template v-for="bar in measures" :key="bar.first">
              <button
                v-if="row.start + bar.first < steps.length && row.steps[bar.first]"
                class="measure-select"
                :aria-label="tr('compositionPaper.selectMeasure', { v0: row.steps[bar.first].bar })"
                :data-measure="row.steps[bar.first].bar"
                :style="{
                  left: bar.x + 'px',
                  top: bar.y + 'px',
                  width: Math.min(bar.width, 36 + 7 * row.steps[bar.first].bar.length) + 'px',
                }"
                :title="tr('compositionPaper.selectEntireBar')"
                @click="selectBar(row.start + bar.first)"
              />
            </template>
            <span
              v-if="phrase && phrase.left <= row.end && phrase.right >= row.start && positions.length"
              class="phrase-highlight"
              v-bind="selectionStrip(positions, row.start, width, phrase)"
              aria-hidden="true"
            />
            <template v-for="(col, i) in positions" :key="i">
              <template v-if="i < row.steps.length">
                <button
                  v-if="
                    harmony &&
                    !fixed &&
                    row.start + i < steps.length &&
                    (row.steps[i].harmony || row.start + i === harmonyIndex)
                  "
                  class="harmony-mark"
                  :class="{ 'has-symbol': !!row.steps[i].harmony, active: current === row.start + i }"
                  :data-harmony="row.start + i"
                  :aria-label="
                    (row.steps[i].harmony
                      ? tr('compositionPaper.editChord') + row.steps[i].harmony
                      : tr('composer.addChord')) +
                    '，' +
                    beatLabel(row.steps[i])
                  "
                  :title="row.steps[i].harmony || tr('composer.addChord')"
                  :style="harmonyPosition(col)"
                  @click="emit('harmony', row.start + i)"
                >
                  {{ row.steps[i].harmony || tr('compositionPaper.chord') }}
                </button>
                <button
                  v-if="row.start + i >= steps.length"
                  class="empty-beat"
                  :aria-label="tr('compositionPaper.goTo') + beatLabel(row.steps[i])"
                  :data-gap="row.steps[i].start - sheet.end"
                  :style="{
                    top: col.top + 'px',
                    left: col.x + 'px',
                    width: col.size + 'px',
                    height: col.pad + (col.numbers || 20) + 'px',
                  }"
                  tabindex="-1"
                  @pointermove="preview = candidate($event, grid, row.start + i)"
                  @pointerleave="preview = undefined"
                  @click="useBeat($event, grid, row.start + i)"
                >
                  <span
                    class="beat-dot"
                    :class="{ pending: row.start + i < sheet.insertion }"
                    :style="{ top: col.pad + col.baseline + 10 + 'px' }"
                  ></span>
                  <span
                    v-if="preview?.index === row.start + i"
                    class="hover-note"
                    :style="{ top: preview.y + 'px' }"
                  >
                    <i v-for="y in preview.ledger" :key="y" :style="{ top: y + 'px' }" />
                    <span>{{ preview.name }}</span>
                  </span>
                </button>
                <button
                  v-else-if="!fixed && !row.steps[i].tieIn"
                  class="insert-gap"
                  :aria-label="
                    tr('compositionPaper.insertBeforeNote') +
                    (row.start + i + 1) +
                    tr('compositionPaper.inTheScore')
                  "
                  :data-position="row.start + i"
                  :class="{ caret: current < 0 && row.start + i === caret }"
                  tabindex="-1"
                  :style="{
                    top: col.top + 'px',
                    height: col.pad + col.numbers + 'px',
                    left: (i ? (positions[i - 1].x + col.x) / 2 : col.x - 17) + 'px',
                    width: (i ? Math.max(10, col.x - positions[i - 1].x - 26) : 12) + 'px',
                  }"
                  @click="insert(row.start + i)"
                />
                <span
                  v-if="
                    playing === row.start + i ||
                    (current < 0 && caret === row.start + i && caret >= steps.length)
                  "
                  class="marker"
                  :class="playing >= 0 ? 'playhead' : 'caret'"
                  :style="{
                    top: col.top + 'px',
                    height: col.pad + col.numbers + 'px',
                    left: (playing >= 0 ? col.x - 13 : col.x) + 'px',
                  }"
                  aria-hidden="true"
                />
              </template>
            </template>
          </template>
        </StaffView>
      </div>
    </template>
  </div>
</template>

<style scoped>
.composition-paper {
  background: #fbf9f3;
  border-radius: 12px;
  color: #26263b;
  color-scheme: light;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overflow-anchor: none;
  position: relative;
  scrollbar-color: #b7b5bc transparent;
  scrollbar-width: thin;
  user-select: none;
  -webkit-user-select: none;
}
.composition-paper:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.compose-row {
  display: flex;
  align-items: center;
  padding: 3px 16px;
  box-sizing: border-box;
}
.staff-only :deep(.row-mode .paper) {
  padding-bottom: 20px;
}
.compose-row :deep(.row-mode .paper button[data-note]) {
  max-width: 32px;
}
.has-phrase .compose-row :deep(.row-mode .paper button[data-note].selected) {
  background: transparent;
  box-shadow: none;
}
.measure-select {
  position: absolute;
  min-height: 0;
  height: 21px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
}
.measure-select:hover,
.measure-select:focus-visible {
  background: #7650e52b;
  box-shadow: inset 0 -2px #7854d5;
}
.harmony-mark {
  position: absolute;
  min-height: 0;
  height: 22px;
  padding: 0 4px;
  width: max-content;
  border: 1px dashed #8663d4;
  border-radius: 6px;
  color: #6338b5;
  background: #efe8ff;
  font:
    700 14px/18px Arial,
    sans-serif;
  letter-spacing: normal;
  white-space: nowrap;
  transition: none;
}
.harmony-mark.has-symbol {
  border-style: solid;
  border-color: transparent;
  background: #eee9f8;
  color: #51388b;
}
.harmony-mark.has-symbol.active,
.harmony-mark:hover,
.harmony-mark:focus-visible {
  background: #7044be;
  color: white;
  border-color: #7044be;
}
.phrase-highlight {
  position: absolute;
  pointer-events: none;
  background: #976eff30;
  border-block: 1px solid #9874e8;
}
.phrase-highlight.first {
  border-left: 3px solid #7145cf;
  border-top-left-radius: 6px;
  border-bottom-left-radius: 6px;
}
.phrase-highlight.last {
  border-right: 3px solid #7145cf;
  border-top-right-radius: 6px;
  border-bottom-right-radius: 6px;
}
.phrase-highlight.first::before,
.phrase-highlight.last::after {
  content: '';
  position: absolute;
  width: 8px;
  height: 8px;
  background: #7145cf;
  border-radius: 50%;
}
.phrase-highlight.first::before {
  top: -2px;
  left: -4px;
}
.phrase-highlight.last::after {
  bottom: -2px;
  right: -4px;
}
.empty-beat,
.insert-gap,
.marker {
  position: absolute;
  transform: translateX(-50%);
  padding: 0;
  border: 0;
  border-radius: 5px;
  display: block;
  background: transparent;
  min-height: 0;
  transition: none;
}
.empty-beat:hover {
  background: #8163ce13;
  cursor: pointer;
}
.beat-dot {
  position: absolute;
  left: 50%;
  border-radius: 50%;
  width: 5px;
  height: 5px;
  transform: translate(-50%, -50%);
  background: #a9a7b0;
}
.empty-beat:hover .beat-dot {
  background: #7450cb;
}
.beat-dot.pending {
  width: 10px;
  height: 15px;
  border: 2px dashed #aa97ca;
  background: transparent;
}
.hover-note,
.hover-note::before,
.hover-note i,
.hover-note span {
  position: absolute;
  left: 50%;
  pointer-events: none;
  z-index: 1;
  transform: translate(-50%, -50%);
  color: #663acf;
}
.hover-note::before {
  content: '';
  width: 13px;
  height: 9px;
  background: currentColor;
  border-radius: 50%;
  transform: translate(-50%, -50%) rotate(-18deg);
}
.hover-note i {
  width: 22px;
  height: 1px;
  background: currentColor;
}
.hover-note span {
  font-size: 12px;
  font-weight: 650;
  background: #ede6ff;
  border-radius: 4px;
  top: -16px;
  padding: 1px 3px;
}
.marker {
  width: 3px;
  pointer-events: none;
}
.insert-gap {
  cursor: text;
}
.caret::before,
.insert-gap:hover::before,
.playhead::before {
  content: '';
  position: absolute;
  bottom: 1px;
  top: 0;
  left: 50%;
  width: 2.5px;
  transform: translateX(-50%);
  border-radius: 3px;
  background: #865aea;
}
.insert-gap:not(.caret):hover::before {
  opacity: 0.42;
}
.caret::after,
.playhead::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 0;
  transform: translateX(-50%);
  background: #865aea;
  border-radius: 4px;
  width: 17px;
  height: 4px;
}
.playhead::after,
.playhead::before {
  background: #147562;
}
.playhead::after {
  clip-path: polygon(0 0, 100% 0, 50% 100%);
  height: 10px;
  width: 15px;
  border-radius: 0;
}
</style>
