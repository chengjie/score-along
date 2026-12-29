<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { label } from '../music'
import { pianoLayout, pianoNotes, pianoLow } from '../learning/piano'
import { noteGuide } from '../learning/scoreGuide'
import type { Step } from '../learning/score'

// The score cursor is the only clock. Do not move the keyboard window or
// retrigger notes when the reader scrolls, pauses or changes zoom.
const props = defineProps<{ step: Step; preparing: boolean }>()
const layout = pianoLayout(pianoNotes)
const keys = layout.keys.map((key) => ({
  ...key,
  left: (key.offset * 100) / layout.whiteCount + '%',
  landmark: key.midi === pianoLow || key.midi % 12 === 0 ? label(key.midi) : '',
}))
const description = computed(() => {
  const { step } = props
  if (step.midi === null) return tr('miniPiano.pianoKeyboardRest')
  return (
    (props.preparing ? tr('miniGuitar.ready') : tr('miniPiano.pianoKeyboard')) +
    step.name +
    ' · ' +
    noteGuide(step, 'piano')
  )
})
</script>

<template>
  <div
    class="mini-piano"
    role="img"
    :aria-label="description"
    :title="description"
    :class="{ preparing }"
    :style="{ '--unit': 100 / layout.whiteCount + '%' }"
  >
    <span
      v-for="key in keys"
      :key="key.midi"
      v-memo="[step.midi === key.midi]"
      :data-midi="key.midi"
      :style="{ left: key.left }"
      :class="{ black: key.black, active: key.midi === step.midi, middle: key.midi === 60 }"
      aria-hidden="true"
      >{{ key.landmark }}</span
    >
  </div>
</template>

<style scoped>
.mini-piano {
  position: relative;
  height: clamp(40px, 6.6vh, 72px);
  margin-bottom: 7px;
  border: 1px solid #787887;
  border-radius: 7px;
  overflow: hidden;
  background: #d5d5df;
  user-select: none;
  -webkit-user-select: none;
}
.mini-piano span {
  position: absolute;
  top: 0;
  width: var(--unit);
  height: 100%;
  display: flex;
  align-items: end;
  justify-content: center;
  padding-bottom: 2px;
  background: linear-gradient(#e9e9ef, #fdfdfd 65%);
  box-shadow:
    inset 1px 0 #9c9ca9,
    inset 0 -2px #0001;
  border-radius: 0 0 3px 3px;
  color: #626173;
  font-size: 10px;
  line-height: 1.2;
  font-weight: 600;
}
.mini-piano .middle {
  color: #5331af;
  font-weight: 800;
}
.mini-piano .black {
  z-index: 1;
  width: calc(var(--unit) * 0.62);
  transform: translateX(-50%);
  height: 61%;
  background: linear-gradient(#181724, #373646);
  box-shadow:
    inset 0 -3px #161521,
    0 1px 1px #0004;
}
.mini-piano .active {
  background: #7042e6;
  color: white;
  box-shadow: inset 0 -3px #47249e;
}
.mini-piano .black.active {
  background: #7843ee;
  box-shadow:
    inset 0 -3px #492491,
    0 0 0 2px #bda7ff;
}
.mini-piano .active::before {
  content: '';
  position: absolute;
  width: min(60%, 7px);
  aspect-ratio: 1;
  border-radius: 50%;
  bottom: 43%;
  background: white;
}
.mini-piano .active:not(.black):empty::before {
  bottom: 12%;
}
.mini-piano.preparing .active {
  background: #dcd1ff;
  color: #48278c;
  outline: 2px dashed #6036ce;
  outline-offset: -2px;
  box-shadow: none;
}
.mini-piano.preparing .active::before {
  display: none;
}
@media (max-height: 710px) {
  .mini-piano {
    height: 40px;
    margin-bottom: 5px;
  }
}
</style>
