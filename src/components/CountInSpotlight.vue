<script lang="ts">
export type CountIn = { remaining: number; total: number }
</script>

<script setup lang="ts">
import { tr } from '../i18n'
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'

defineProps<{
  countdown: CountIn
  bar: string
  box: { x: number; y: number; width: number; height: number }
}>()

const anchor = ref<HTMLElement>()
const bubble = ref<HTMLElement>()
const position = reactive({
  left: '',
  top: '',
  width: '',
  height: '',
  '--shift': '0px',
  visibility: 'hidden' as 'hidden' | 'visible',
})
const above = ref(false)
let frame = 0

onMounted(() => {
  const marker = anchor.value!
  const label = bubble.value!
  const paper = marker.parentElement!
  const reader = paper.closest('.paper-scroll, .single-reader') ?? paper
  // CSS zoom, virtualized rows and scrolling can all move the stave during the lead-in.
  function place() {
    const rect = marker.getBoundingClientRect()
    const page = paper.getBoundingClientRect()
    const view = reader.getBoundingClientRect()
    const left = Math.max(rect.left, page.left, view.left, 0)
    const right = Math.min(rect.right, page.right, view.right, window.innerWidth)
    const top = Math.max(rect.top, page.top, view.top, 0)
    const bottom = Math.min(rect.bottom, page.bottom, view.bottom, window.innerHeight)
    if (right <= left || bottom <= top) {
      position.visibility = 'hidden'
    } else {
      const center = (left + right) / 2
      const margin = label.offsetWidth / 2 + 10
      const shift = Math.max(margin, Math.min(center, window.innerWidth - margin)) - center
      const room = label.offsetHeight + 18
      above.value = bottom + room > Math.min(view.bottom, window.innerHeight) && top > room
      Object.assign(position, {
        left: left + 'px',
        top: top + 'px',
        width: right - left + 'px',
        height: bottom - top + 'px',
        '--shift': shift + 'px',
        visibility: 'visible',
      })
    }
    frame = requestAnimationFrame(place)
  }
  place()
})
onBeforeUnmount(() => cancelAnimationFrame(frame))
</script>

<template>
  <span
    ref="anchor"
    class="count-in-anchor"
    :style="{
      left: box.x + 'px',
      top: box.y + 'px',
      width: box.width + 'px',
      height: box.height + 'px',
    }"
  ></span>
  <Teleport to="body">
    <div class="count-in-spotlight" :data-bar="bar" aria-hidden="true" :style="position">
      <div ref="bubble" class="count-in-bubble" :class="{ above }">
        {{ tr('countInSpotlight.ready') }}
        <template v-if="countdown.total <= 6">
          <b
            v-for="n in countdown.total"
            :key="n"
            :class="{
              lit: countdown.total - n + 1 === countdown.remaining,
              past: countdown.total - n + 1 > countdown.remaining,
            }"
            >{{ countdown.total - n + 1 }}</b
          >
        </template>
        <b v-else class="lit">{{ countdown.remaining }}</b>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.count-in-anchor {
  position: absolute;
  pointer-events: none;
}
.count-in-spotlight {
  position: fixed;
  z-index: 100;
  pointer-events: none;
  border-radius: 9px;
  box-shadow:
    0 0 0 2px #fbfaf5,
    0 0 0 4px #b7a3ff,
    0 0 0 150vmax rgb(19 16 40 / 49%);
}
.count-in-bubble {
  position: absolute;
  top: calc(100% + 16px);
  left: calc(50% + var(--shift));
  transform: translateX(-50%);
  width: max-content;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 11px 14px;
  background: #241e40;
  color: #f8f6ff;
  border-radius: 14px;
  box-shadow: 0 6px 22px #120f273b;
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.count-in-bubble.above {
  top: auto;
  bottom: calc(100% + 16px);
}
.count-in-bubble::before {
  content: '';
  position: absolute;
  top: -7px;
  left: calc(50% - var(--shift) - 8px);
  width: 16px;
  height: 16px;
  transform: rotate(45deg);
  border-radius: 3px;
  background: inherit;
}
.count-in-bubble.above::before {
  top: auto;
  bottom: -7px;
}
.count-in-bubble b {
  display: grid;
  place-items: center;
  width: 35px;
  height: 35px;
  font-size: 20px;
  line-height: 1;
  border-radius: 50%;
  background: #ffffff18;
}
.count-in-bubble b:first-child {
  margin-left: 5px;
}
.count-in-bubble .lit {
  color: #201837;
  background: #bdacff;
  box-shadow: 0 0 0 3px #beadff35;
}
.count-in-bubble .past {
  opacity: 0.42;
}
</style>
