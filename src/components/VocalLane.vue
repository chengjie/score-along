<script setup lang="ts">
import { tr } from '../i18n'
import { ref, computed, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { atBeat, type Step } from '../learning/score'
import type { VocalFrame } from '../learning/vocal'
import type { Guide } from '../learning/vocalSession'
import { pitchDistance } from '../learning/vocalShift'
import { paperRows } from '../learning/paperRows'
import { label } from '../music'
const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{
  steps: Step[]
  tonicOctave?: 4 | 5
  bpm: number
  guide: Guide
  time: number
  frames: VocalFrame[]
  free: boolean
  tolerance: number
  locked: boolean
}>()
const emit = defineEmits<{ seek: [n: number] }>()
const box = ref<HTMLElement>()
const width = ref(800)
const observer = new ResizeObserver(() => {
  if (box.value?.clientWidth) width.value = box.value.clientWidth
})
onMounted(() => observer.observe(box.value!))
onBeforeUnmount(() => observer.disconnect())
const beat = computed(() => (props.time * props.bpm) / 60)
const index = computed(() => atBeat(props.steps, beat.value))
const showing = computed(() => [props.guide === 'staff', props.guide !== 'staff'])
const rowWidth = computed(() => Math.max(140, width.value - 30))
const rows = computed(() => paperRows(props.steps, rowWidth.value, showing.value))
const staff = computed(() => {
  const r = rows.value.find((r) => r.end >= index.value)!
  const steps = props.steps.slice(r.start, r.end + 1)
  return { steps, start: r.start }
})
const span = computed(() => Math.max(6, Math.min(12, width.value / 97)))
const left = computed(() => beat.value - span.value * 0.29)
const x = (b: number) => 50 + ((b - left.value) * (width.value - 50)) / span.value
const height = 240
const notes = computed(() =>
  props.steps.flatMap((s, i) => (s.midi === null ? [] : [{ ...s, midi: s.midi, i }])),
)
const visible = computed(() => {
  const first = atBeat(props.steps, left.value)
  const last = atBeat(props.steps, left.value + span.value)
  return props.steps.slice(first, last + 1).flatMap((s, i) =>
    s.midi === null
      ? []
      : [
          {
            m: s.midi,
            i: i + first,
            x: x(s.start),
            w: Math.max(3, x(s.start + s.length) - x(s.start) - 4),
          },
        ],
  )
})
const extent = computed(() => {
  const pitches = notes.value.map((s) => s.midi)
  const min = Math.min(...pitches),
    max = Math.max(...pitches)
  const spread = Math.max(10, Math.min(26, max - min + 4))
  const mid =
    max - min > 22
      ? (props.steps[index.value]?.midi ?? visible.value[0]?.m ?? 60)
      : Math.round((max + min) / 2)
  return { high: mid + Math.ceil(spread / 2), space: height / spread, spread }
})
const y = (m: number) => Math.min(height - 7, Math.max(7, (extent.value.high - m) * extent.value.space))
const guides = computed(() =>
  Array.from({ length: extent.value.spread - 1 }, (_, i) => extent.value.high - 1 - i),
)
const grid = computed(() =>
  Array.from({ length: Math.ceil(span.value) + 1 }, (_, i) => Math.ceil(left.value) + i),
)
const cursor = computed(() => x(beat.value))
function trace(frames: VocalFrame[]) {
  const paths: Record<string, string> = {}
  let prev: { x: number; y: number; time: number } | undefined
  let lo = 0,
    hi = frames.length
  const start = (left.value * 60) / props.bpm
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (frames[mid].time < start) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < frames.length; i++) {
    const f = frames[i],
      b = (f.time * props.bpm) / 60
    if (b > left.value + span.value) break
    if (f.midi === null) {
      prev = undefined
      continue
    }
    const target = props.steps[atBeat(props.steps, b)]?.midi
    const delta = target == null ? 0 : pitchDistance(f.midi, target, props.free)
    const color =
      target == null
        ? '#bbc1ce'
        : Math.abs(delta * 100) <= props.tolerance
          ? '#62f3d6'
          : delta < 0
            ? '#ffba70'
            : '#ff809d'
    const px = x(b),
      py = y(target == null ? f.midi : target + delta)
    const from = prev && f.time - prev.time < 0.12 ? prev : { x: px - 0.6, y: py }
    paths[color] =
      (paths[color] ?? '') +
      'M' +
      from.x.toFixed(1) +
      ' ' +
      from.y.toFixed(1) +
      'L' +
      px.toFixed(1) +
      ' ' +
      py.toFixed(1)
    prev = { x: px, y: py, time: f.time }
  }
  return paths
}
const curves = computed(() => {
  void props.time
  return trace(props.frames)
})
function point(e: MouseEvent) {
  if (props.locked || !box.value) return
  const b =
    left.value +
    ((e.clientX - box.value.getBoundingClientRect().left - 50) * span.value) / (width.value - 50)
  emit('seek', atBeat(props.steps, b))
}
</script>
<template>
  <div ref="box" class="voice-lane" :class="{ paper: guide !== 'lane' }">
    <svg
      v-if="guide === 'lane'"
      :viewBox="'0 0 ' + width + ' ' + height"
      preserveAspectRatio="none"
      :aria-label="tr('vocalLane.targetAndSungPitch')"
      role="img"
      @click="point"
    >
      <defs>
        <linearGradient id="target-note">
          <stop stop-color="#baa6ff" />
          <stop offset="1" stop-color="#9474f8" />
        </linearGradient>
        <clipPath id="voice-viewport">
          <rect x="50" y="0" :width="width - 50" :height="height" />
        </clipPath>
      </defs>
      <g v-for="m in guides" :key="m">
        <line x1="50" :x2="width" :y1="y(m)" :y2="y(m)" stroke="#ffffff10" />
        <text
          v-if="extent.spread < 16 || m % 2 === 0"
          x="38"
          :y="y(m) + 4"
          text-anchor="end"
          :fill="m === steps[index]?.midi ? '#ebdbff' : '#999bb6'"
          font-size="11"
        >
          {{ label(m) }}
        </text>
      </g>
      <g clip-path="url(#voice-viewport)">
        <line
          v-for="b in grid"
          :key="b"
          :x1="x(b)"
          :x2="x(b)"
          y1="0"
          :y2="height"
          stroke="#ffffff13"
          stroke-dasharray="3 4"
        />
        <rect x="50" y="0" :width="cursor - 50" :height="height" fill="#07071048" />
        <g v-for="n in visible" :key="n.i" :opacity="n.i < index ? 0.5 : 1" :data-vocal-note="n.i">
          <rect
            :x="n.x"
            :y="y(n.m) - Math.min(9, extent.space * 0.43)"
            :width="n.w"
            :height="Math.min(18, extent.space * 0.86)"
            rx="5"
            :fill="n.i === index ? '#e1d6ff' : 'url(#target-note)'"
          />
        </g>
        <path
          v-for="(d, color) in curves"
          :key="color"
          class="vocal-trace"
          :d="d"
          :stroke="String(color)"
          fill="none"
          stroke-width="3.3"
          stroke-linecap="round"
        />
        <line :x1="cursor" :x2="cursor" y1="0" :y2="height" stroke="#89fae2" stroke-width="1.7" />
        <path :d="'M' + (cursor - 6) + ' 0h12l-6 8z'" fill="#89fae2" />
        <!-- A perfectly centred pitch trace should not obscure the note name. -->
        <g
          v-if="extent.space > 15"
          font-size="11"
          font-weight="700"
          fill="#28213f"
          stroke="#d8ccff"
          stroke-width="2"
          stroke-linejoin="round"
          paint-order="stroke"
        >
          <text
            v-for="n in visible.filter((n) => n.w > 40)"
            :key="n.i"
            :opacity="n.i < index ? 0.5 : 1"
            :x="n.x + 8"
            :y="y(n.m) + 4"
          >
            {{ label(n.m) }}
          </text>
        </g>
      </g>
    </svg>
    <StaffView
      v-else
      row-mode
      :tonic-octave="tonicOctave"
      :staff-steps="steps"
      :row-width="rowWidth"
      :row-start="staff.start"
      :row-lines="showing"
      :steps="staff.steps"
      :left="0"
      :right="staff.steps.length - 1"
      :current="index - staff.start"
      :inert="locked"
      @seek="(i) => emit('seek', i + staff.start)"
    />
  </div>
</template>
<style scoped>
.voice-lane {
  width: 100%;
  min-width: 0;
  background: radial-gradient(ellipse at 75% -40%, #3b2d61, transparent 70%), #191924;
  color-scheme: dark;
  overflow: hidden;
}
.voice-lane svg {
  display: block;
  width: 100%;
  height: clamp(186px, 29vh, 305px);
  cursor: crosshair;
  font-variant-numeric: tabular-nums;
}
.voice-lane.paper {
  display: grid;
  align-items: center;
  min-height: 165px;
  background: #fbfaf6;
  padding: 10px 15px;
  color-scheme: light;
  color: #262236;
}
.vocal-trace {
  filter: drop-shadow(0 0 3px #36314f);
}
</style>
