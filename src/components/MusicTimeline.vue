<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { ZoomIn, ZoomOut } from '@lucide/vue'
import { tr } from '../i18n'
import { label } from '../music'
import type { Melody, Note } from '../learning/musicTypes'
import type { Step } from '../learning/score'
import { reviewRisk } from '../learning/vocalReview'
import { draggedNote, musicTime, type DragPart } from '../learning/musicEdit'
import { quantizedOffsetSeconds } from '../learning/vocalRhythm'

const props = defineProps<{
  source?: AudioBuffer
  melody: Melody
  duration: number
  position: number
  steps: Step[]
  phrase?: { start: number; end: number }
  playing: boolean
}>()
const emit = defineEmits<{
  seek: [time: number]
  scrub: [time: number]
  select: [index: number]
  adjust: [index: number, note: Note]
  loop: [times: [number, number]]
  zoom: [seconds: number]
}>()
const lane = ref<SVGSVGElement>()
const size = shallowRef({ w: 600, h: 186 })
let observer: ResizeObserver
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect
    if (width > 0 && height > 0) size.value = { w: width, h: height }
  })
  observer.observe(lane.value!)
})
onBeforeUnmount(() => observer.disconnect())

// A fixed resolution overview avoids rescanning PCM on every resize or tick.
const wave = computed(() => {
  const input = props.source
  if (!input) return ''
  const data = input.getChannelData(0)
  const span = data.length / 360,
    stride = Math.max(1, Math.floor(span / 550))
  const bars = Array.from({ length: 360 }, (_, i) => {
    let peak = 0
    for (let j = Math.floor(i * span); j < (i + 1) * span && j < data.length; j += stride)
      peak = Math.max(peak, Math.abs(data[j]))
    return Math.sqrt(peak)
  })
  const max = Math.max(0.01, ...bars)
  return bars
    .map((peak, i) => {
      const amp = Math.max(1, Math.round((peak * 16) / max))
      return 'M' + (2 * i + 1) + ' ' + (20 - amp) + 'v' + 2 * amp
    })
    .join('')
})
const dots = computed(() => {
  const bins = new Map<number, boolean>()
  for (const note of props.melody.notes) {
    const risk = reviewRisk(note)
    if (risk === 'pass' || (props.melody.highOnly && risk !== 'high')) continue
    const x = Math.round((note.start / props.duration) * 240) * 3
    bins.set(x, risk === 'high' || !!bins.get(x))
  }
  return Array.from(bins, ([x, high]) => ({ x, high }))
})
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const zoom = computed(() => props.melody.zoom ?? 8)
const span = computed(() => Math.min(props.duration, zoom.value))
const start = ref(0)
const dragging = shallowRef<{
  id: number
  left: number
  top: number
  time: number
  part: DragPart | 'range'
  index: number
}>()
const ghost = shallowRef<Note>()
const selection = shallowRef<[number, number]>()
const range = computed(() => selection.value ?? props.melody.loop)
function center(force = false) {
  if (dragging.value) return
  const time = props.position,
    seconds = span.value
  if (!force && time >= start.value + seconds * 0.04 && time < start.value + seconds * 0.94) return
  start.value = clamp(time - seconds * (props.playing ? 0.18 : 0.33), 0, props.duration - seconds)
}
watch([zoom, () => props.duration], () => center(true), { immediate: true })
watch(
  () => props.position,
  () => center(),
)
const view = computed(() => {
  const { notes, baseline } = props.melody
  const visible = notes.flatMap((note, index) =>
    note.start < start.value + span.value && note.end > start.value ? [{ note, index }] : [],
  )
  const before =
    baseline?.filter(
      (note) =>
        note.start < start.value + span.value &&
        note.end > start.value &&
        !visible.some(
          (row) =>
            row.note.midi === note.midi && row.note.start === note.start && row.note.end === note.end,
        ),
    ) ?? []
  const pitches = [...visible.map((row) => row.note.midi), ...before.map((n) => n.midi)]
  const low = pitches.length ? Math.min(...pitches) : 57
  const high = pitches.length ? Math.max(...pitches) : 69
  const extent = Math.max(10, high - low + 3)
  const step = (size.value.h - 30) / extent
  const mid = (high + low) / 2
  const y = (pitch: number) => 15 + (mid - pitch + extent / 2) * step
  const guides = []
  const stride = step > 11 ? 2 : step > 6 ? 3 : 6
  for (let n = 0; n < 128; n += stride)
    if (y(n) >= 20 && y(n) < size.value.h - 6) guides.push({ pitch: n, y: y(n) })
  return { visible, before, y, step, guides }
})
const x = (sec: number) => ((sec - start.value) / span.value) * size.value.w
const noteWidth = (n: Note) => Math.max(4, x(n.end) - x(n.start) - 1)
const handles = (n: Note) => Math.min(7, noteWidth(n) * 0.25)
const axes = computed(() => {
  const { bpm, meter, downbeat } = props.melody.timing
  const seconds = 60 / bpm,
    beat = seconds * (meter === '6/8' ? 0.5 : 1)
  const beats = [],
    ticks = []
  if (bpm >= 30 && bpm <= 200 && Number.isFinite(downbeat)) {
    const first = Math.ceil((start.value - downbeat) / beat)
    for (let i = first; i <= first + Math.ceil(span.value / beat); i++)
      beats.push({ left: x(downbeat + i * beat), strong: i % Number(meter[0]) === 0 })
  }
  const stride = span.value <= 4 ? 1 : span.value <= 8 ? 2 : 4
  for (let t = Math.ceil(start.value / stride) * stride; t < start.value + span.value; t += stride)
    if (x(t) < size.value.w - 29) ticks.push({ left: x(t), time: musicTime(t) })
  const segments = []
  if (props.melody.standard) {
    const offset = quantizedOffsetSeconds(props.melody.timing)
    for (const note of props.steps) {
      const begin = note.start * seconds - offset
      const end = begin + note.length * seconds
      if (begin > start.value + span.value) break
      if (note.midi === null || end < start.value) continue
      segments.push({ left: x(begin), right: x(end), y: view.value.y(note.midi) + 10 })
    }
  }
  return { beats, ticks, segments }
})
function at(e: PointerEvent) {
  return (
    start.value +
    span.value * clamp((e.clientX - lane.value!.getBoundingClientRect().left) / size.value.w, 0, 1)
  )
}
function begin(e: PointerEvent, part: DragPart | 'range', index = -1) {
  if (e.button !== 0 || dragging.value) return
  dragging.value = { id: e.pointerId, left: e.clientX, top: e.clientY, time: at(e), part, index }
  lane.value!.setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  const d = dragging.value
  if (!d || e.pointerId !== d.id) return
  const dx = e.clientX - d.left,
    dy = e.clientY - d.top
  if (d.part === 'range') {
    const t = at(e)
    selection.value =
      Math.abs(t - d.time) >= 0.12 ? [Math.min(t, d.time), Math.max(t, d.time)] : undefined
  } else if (Math.abs(dx) + Math.abs(dy) > 3 || ghost.value) {
    const delta = d.part === 'pitch' ? -dy / view.value.step : (dx / size.value.w) * span.value
    ghost.value = draggedNote(props.melody.notes, d.index, d.part, delta, props.duration)
  }
}
function end(e: PointerEvent) {
  const d = dragging.value
  if (!d || e.pointerId !== d.id) return
  const n = ghost.value
  if (d.part === 'range') {
    if (selection.value) emit('loop', selection.value)
    else emit('seek', d.time)
  } else {
    const old = props.melody.notes[d.index]
    if (n && (old.midi !== n.midi || old.start !== n.start || old.end !== n.end))
      emit('adjust', d.index, n)
    else emit('select', d.index)
  }
  cancel()
}
function cancel() {
  dragging.value = undefined
  ghost.value = undefined
  selection.value = undefined
}
</script>

<template>
  <div class="music-timeline">
    <div class="overview">
      <svg viewBox="0 0 720 44" preserveAspectRatio="none" aria-hidden="true">
        <path v-if="wave" :d="wave" fill="none" stroke="currentColor" stroke-width="1.36" />
        <path v-else d="M0 20H720" stroke="var(--line)" />
        <rect
          :x="(start / duration) * 720"
          :width="Math.max(5, (span / duration) * 720)"
          height="38"
          fill="var(--green)"
          opacity=".18"
          rx="2"
        />
        <rect
          v-for="d in dots"
          :key="d.x"
          :x="d.x"
          y="39"
          width="3"
          height="4"
          :fill="d.high ? 'var(--danger)' : 'var(--flag)'"
        />
        <line
          :x1="(position / duration) * 720"
          :x2="(position / duration) * 720"
          y1="0"
          y2="39"
          stroke="var(--green)"
        />
      </svg>
      <input
        type="range"
        :aria-label="tr('vocalImport.previewPosition')"
        :aria-valuetext="musicTime(position)"
        min="0"
        :max="duration"
        step=".01"
        :value="position"
        @input="emit('scrub', Number(($event.target as HTMLInputElement).value))"
        @change="emit('seek', Number(($event.target as HTMLInputElement).value))"
      />
    </div>
    <div class="axis-labels">
      <span class="timestamp">{{ musicTime(position) }} <span>/ {{ musicTime(duration) }}</span></span>
      <span class="hint">{{ tr('musicEditor.dragHelp') }}</span>
      <button
        :aria-label="tr('musicEditor.zoomOut')"
        :disabled="zoom >= 16 || span === duration"
        @click="emit('zoom', zoom * 2)"
      >
        <ZoomOut :size="15" />
      </button>
      <span>{{ tr('musicEditor.duration', { v0: Number(span.toFixed(1)) }) }}</span>
      <button
        :aria-label="tr('musicEditor.zoomIn')"
        :disabled="zoom <= 2 || duration <= 2"
        @click="emit('zoom', Math.max(...[2, 4, 8].filter((s) => s < zoom && s < duration)))"
      >
        <ZoomIn :size="15" />
      </button>
    </div>
    <svg
      ref="lane"
      class="lane"
      :viewBox="'0 0 ' + size.w + ' ' + size.h"
      preserveAspectRatio="none"
      :aria-label="tr('vocalImport.detectedMelodyClickANoteTo')"
      @pointerdown.prevent="begin($event, 'range')"
      @pointermove="move"
      @pointerup="end"
      @pointercancel="cancel"
      @lostpointercapture="cancel"
    >
      <rect
        v-if="phrase"
        :x="x(phrase.start)"
        :width="x(phrase.end) - x(phrase.start)"
        :height="size.h"
        fill="var(--green)"
        opacity=".055"
      />
      <g v-for="g in view.guides" :key="g.pitch">
        <line x1="0" :x2="size.w" :y1="g.y" :y2="g.y" stroke="var(--line)" stroke-width=".7" />
        <text x="4" :y="g.y + 3" class="pitch-label">{{ label(g.pitch) }}</text>
      </g>
      <line
        v-for="b in axes.beats"
        :key="b.left"
        :x1="b.left"
        :x2="b.left"
        :y2="size.h"
        stroke="var(--muted)"
        :opacity="b.strong ? 0.3 : 0.12"
        :stroke-width="b.strong ? 1.3 : 0.9"
      />
      <text v-for="t in axes.ticks" :key="t.left" :x="t.left + 3" y="12">{{ t.time }}</text>
      <rect
        v-if="range"
        :x="x(range[0])"
        :width="x(range[1]) - x(range[0])"
        :height="size.h"
        class="range"
      />
      <line
        v-for="(line, i) in axes.segments"
        :key="i"
        class="quantized"
        :x1="line.left"
        :x2="Math.max(line.left + 1, line.right - 1)"
        :y1="line.y"
        :y2="line.y"
        stroke="var(--green)"
        stroke-width="2"
      />
      <rect
        v-for="n in view.before"
        :key="n.start"
        class="before"
        :x="x(n.start)"
        :width="noteWidth(n)"
        :y="view.y(n.midi) - 9"
        height="18"
        rx="4"
      />
      <g
        v-for="{ index: i, note: n } in view.visible"
        :key="i"
        class="target"
        :class="{
          chosen: i === melody.index,
          uncertain: reviewRisk(n) !== 'pass',
          urgent: reviewRisk(n) === 'high',
          reviewed: n.reviewed,
          muted: melody.highOnly && reviewRisk(n) === 'check',
        }"
        @pointerdown.stop.prevent="begin($event, 'pitch', i)"
      >
        <title>
          {{ label(n.midi) }} · {{ n.start.toFixed(2) }} – {{ n.end.toFixed(2)
          }}{{
            reviewRisk(n) !== 'pass'
              ? tr('vocalImport.checkNeeded')
              : n.reviewed
                ? tr('vocalImport.checked')
                : ''
          }}
        </title>
        <rect
          class="block"
          :x="x(n.start)"
          :y="view.y(n.midi) - 7"
          :width="noteWidth(n)"
          height="14"
          rx="4"
        />
        <text
          v-if="noteWidth(n) >= 31"
          :x="x(n.start) + noteWidth(n) / 2"
          :y="view.y(n.midi) + 3.5"
          text-anchor="middle"
        >
          {{ label(n.midi) }}
        </text>
        <circle
          v-if="reviewRisk(n) !== 'pass'"
          :cx="x(n.start) + Math.min(5, noteWidth(n) / 2)"
          :cy="view.y(n.midi) - 11"
          r="2.5"
        />
        <rect
          class="handle"
          :x="x(n.start)"
          :y="view.y(n.midi) - 9"
          :width="handles(n)"
          height="18"
          @pointerdown.stop.prevent="begin($event, 'start', i)"
        />
        <rect
          class="handle"
          :x="x(n.start) + noteWidth(n) - handles(n)"
          :y="view.y(n.midi) - 9"
          :width="handles(n)"
          height="18"
          @pointerdown.stop.prevent="begin($event, 'end', i)"
        />
      </g>
      <g v-if="ghost" pointer-events="none">
        <rect
          :x="x(ghost.start)"
          :y="view.y(ghost.midi) - 7"
          :width="noteWidth(ghost)"
          height="14"
          rx="4"
          fill="var(--green)"
        />
        <text
          class="ghost-label"
          :x="clamp(x(ghost.start), 4, size.w - 88)"
          :y="clamp(view.y(ghost.midi) - 12, 12, size.h - 4)"
        >
          {{ label(ghost.midi) }} · {{ ghost.start.toFixed(2) }} – {{ ghost.end.toFixed(2) }}
        </text>
      </g>
      <g :transform="'translate(' + x(position) + ' 0)'" pointer-events="none">
        <line y1="0" :y2="size.h" stroke="var(--cursor)" stroke-width="1.5" />
        <path d="M-5 0H5V4L0 9L-5 4Z" fill="var(--cursor)" />
      </g>
    </svg>
  </div>
</template>

<style scoped>
.music-timeline {
  display: flex;
  flex: 1 1 226px;
  min-height: 190px;
  min-width: 0;
  flex-direction: column;
  --cursor: #df591e;
}
.overview {
  position: relative;
  border-radius: 6px;
  color: color-mix(in srgb, var(--green) 52%, var(--muted));
}
.overview svg {
  display: block;
  height: 44px;
  width: 100%;
}
.overview input {
  padding: 0;
  margin: 0;
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.overview:focus-within {
  outline: var(--focus);
}
.axis-labels {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  color: var(--muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.axis-labels button {
  width: 24px;
  height: 24px;
  border-radius: 6px;
  color: var(--ink);
}
.axis-labels button:enabled:hover {
  background: var(--hover);
}
.timestamp {
  flex: none;
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
}
.timestamp span {
  color: var(--muted);
  font-weight: 400;
}
.hint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
  text-align: center;
}
.lane {
  width: 100%;
  height: 0;
  min-height: 112px;
  flex: 1;
  border-radius: 8px;
  box-shadow: inset 0 0 0 1px var(--line);
  background: var(--field);
  cursor: crosshair;
  touch-action: none;
  user-select: none;
}
.lane text {
  fill: var(--muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}
.lane .pitch-label {
  stroke: var(--field);
  stroke-width: 3;
  paint-order: stroke;
}
.target {
  color: var(--green);
  cursor: ns-resize;
}
.target.uncertain {
  color: var(--flag);
}
.target.urgent {
  color: var(--danger);
}
.target.reviewed {
  color: var(--success);
}
.target.muted {
  opacity: 0.55;
}
.target .block {
  fill: color-mix(in srgb, currentColor 14%, var(--panel));
  stroke: currentColor;
  stroke-width: 1.1;
}
.target text,
.target circle {
  fill: currentColor;
  font-weight: 600;
}
.target.chosen .block {
  fill: currentColor;
  stroke: currentColor;
  stroke-width: 2;
}
.target.chosen text {
  fill: var(--on-primary);
}
.target .handle {
  cursor: ew-resize;
  fill: transparent;
}
.target .handle:hover {
  fill: currentColor;
  opacity: 0.48;
}
.target:hover .block {
  stroke-width: 2;
}
.lane .before {
  fill: none;
  stroke: var(--muted);
  stroke-dasharray: 3 2;
  stroke-width: 1.2;
  opacity: 0.8;
}
.lane .ghost-label {
  fill: var(--ink);
  stroke: var(--panel);
  stroke-width: 4;
  paint-order: stroke;
}
.lane .range {
  fill: var(--green);
  fill-opacity: 0.11;
  stroke: var(--green);
  stroke-width: 1.25;
}
:root[data-theme='night'] .music-timeline {
  --cursor: #ffb160;
}
</style>
