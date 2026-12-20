<script setup lang="ts">
import { computed } from 'vue'
const props = defineProps<{ hole: number; draw: boolean; slide: boolean }>()
// Fan two families of curves around the instrument. Geometry stays fixed while
// playing, only the light under the selected hole needs to move.
const silk = Array.from({ length: 64 }, (_, i) => {
  const t = i / 63
  return `M-50 ${54 + t * 167} C 160 ${305 - t * 145}, 288 ${-90 + t * 60}, 501 ${96 + t * 35} S 838 ${118 - 225 * t}, 1060 ${42 + t * 187}`
})
const echo = Array.from(
  { length: 38 },
  (_, i) =>
    `M-40 ${215 - i * 2} C 198 ${-88 + 4 * i}, 351 ${382 - i * 4}, 680 ${107 + i * 2} Q 863 ${-17 + 2 * i}, 1070 ${181 - i * 4}`,
)
const x = computed(() => 11.8 + (props.hole - 1) * 6.6)
</script>
<template>
  <div
    class="field"
    aria-hidden="true"
    :class="{ shifted: slide, reverse: draw }"
    :style="{ '--at': x + '%' }"
  >
    <svg viewBox="0 0 1000 280" preserveAspectRatio="none">
      <defs>
        <linearGradient id="aura">
          <stop stop-color="#4e51fa" />
          <stop offset=".16" stop-color="#9daaff" />
          <stop offset=".32" stop-color="#6650fb" />
          <stop offset=".52" stop-color="#d7b1ff" />
          <stop offset=".78" stop-color="#9d59ff" />
          <stop offset="1" stop-color="#ff87cb" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#aura)">
        <path
          v-for="(d, i) in silk"
          :key="d"
          :d="d"
          :opacity="0.17 + 0.48 * Math.pow(i / 63, 4)"
          style="stroke-width: 0.82"
        />
        <path
          v-for="(d, i) in echo"
          :key="d"
          :d="d"
          :opacity="0.14 + 0.26 * Math.pow(i / 37, 5)"
          style="stroke-width: 0.68"
        />
      </g>
    </svg>
  </div>
</template>
<style scoped>
.field {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: -1;
  overflow: hidden;
  background:
    radial-gradient(ellipse 43% 48% at 34% 31%, #684ef75c, transparent),
    radial-gradient(ellipse 36% 48% at 80% 38%, #c15dff38, transparent);
}
.field svg {
  width: 100%;
  height: 100%;
  transition:
    transform 0.65s cubic-bezier(0.2, 0.85, 0.28, 1),
    filter 0.42s;
}
.training .field {
  opacity: 0.65;
  mask-image: linear-gradient(90deg, black 0%, transparent 47%, transparent 53%, black 100%);
}
@media (prefers-reduced-motion: no-preference) {
  .instrument:has(~ .inspector .sounding) .field::after {
    animation: glow 1s ease-in-out infinite alternate;
  }
}
@keyframes glow {
  from {
    opacity: 0.55;
  }
  to {
    opacity: 0.95;
  }
}
.field.reverse svg {
  transform: translateY(5%) scale(1.07, 1.12);
  filter: hue-rotate(32deg);
}
.field.shifted svg {
  transform: translateX(-4%) scale(1.14, 1.25);
}
.field::after {
  position: absolute;
  content: '';
  width: 30%;
  height: 95%;
  bottom: -40%;
  left: var(--at);
  transform: translateX(-50%);
  background: radial-gradient(ellipse, var(--ray), transparent 68%);
  opacity: 0.33;
  transition: left 0.24s ease-out;
}
</style>
