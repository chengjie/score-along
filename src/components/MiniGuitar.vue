<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { fretFor, lastFret, noteGuide } from '../learning/scoreGuide'
import type { Step } from '../learning/score'

const props = defineProps<{ step: Step; preparing: boolean }>()
const position = computed(() => fretFor(props.step.midi))
const description = computed(() => {
  const { step } = props
  if (step.midi === null) return tr('miniGuitar.guitarFretboardRest')
  return (
    (props.preparing ? tr('miniGuitar.ready') : tr('miniGuitar.guitarFretboard')) +
    step.name +
    ' · ' +
    noteGuide(step, 'guitar')
  )
})

// A fixed nut and the full neck keep the target still during position changes.
// Each successive fret is narrower by the twelfth root of two.
const frets = Array.from({ length: lastFret + 1 }, (_, i) => i)
const columns = frets.map((i) => (i ? 2 ** ((1 - i) / 12) + 'fr' : '0.7fr')).join(' ')
const inlays = [3, 5, 7, 9, 12, 15, 17, 19]
const stringTop = (n: number) => ((n - 1) * 100) / 5 + '%'
</script>

<template>
  <div
    class="mini-guitar"
    :class="{ preparing }"
    role="img"
    :aria-label="description"
    :title="description"
  >
    <div class="string-number" aria-hidden="true">
      <b>{{ position?.string ?? '–' }}</b>{{ tr('miniGuitar.string') }}
    </div>
    <div class="board" aria-hidden="true" :style="{ gridTemplateColumns: columns }">
      <div v-for="fret in frets" :key="fret" class="fret" :class="{ target: fret === position?.fret }">
        <i v-if="inlays.includes(fret)" :class="{ double: fret === 12 }"></i>
        <b>{{ fret }}</b>
        <span
          v-if="fret === position?.fret"
          class="active"
          :data-fret="fret"
          :data-string="position.string"
          :style="{ top: stringTop(position.string) }"
        ></span>
      </div>
      <span
        v-for="n in 6"
        :key="n"
        class="wire"
        :class="{ playing: n === position?.string }"
        :style="{ top: stringTop(n), height: (n < 4 ? 1 : 2) + 'px' }"
      ></span>
    </div>
  </div>
</template>

<style scoped>
.mini-guitar {
  display: grid;
  grid-template-columns: 44px minmax(0, 1fr);
  height: clamp(62px, 9vh, 90px);
  margin-bottom: 7px;
  border-radius: 7px;
  overflow: hidden;
  background: #302d39;
  color: #f7f5fe;
  font-variant-numeric: tabular-nums;
  user-select: none;
  -webkit-user-select: none;
}
.string-number {
  display: flex;
  gap: 2px;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  background: #24232f;
}
.string-number b {
  font-size: 16px;
}
.board {
  position: relative;
  display: grid;
  margin: 8px 0 22px;
  background: linear-gradient(#59423c, #71534a, #513f3c);
}
.fret {
  position: relative;
  box-shadow:
    inset -1px 0 #dac9b2,
    inset -3px 0 #211d2299;
}
.fret:first-child {
  background: #37343f;
  box-shadow: inset -4px 0 #efe7d7;
}
.fret i {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 5px;
  height: 5px;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  background: #e8d5c2a8;
}
.fret .double {
  background: none;
  box-shadow:
    0 -8px #e8d5c2a8,
    0 8px #e8d5c2a8;
}
.fret b {
  position: absolute;
  top: calc(100% + 6px);
  width: 100%;
  text-align: center;
  font-size: 11px;
  line-height: 16px;
  color: #e3dfe9;
  font-weight: 500;
}
.wire {
  position: absolute;
  width: 100%;
  transform: translateY(-50%);
  background: #e6dbceaf;
  box-shadow: 0 1px #2d1d1ba8;
}
.wire.playing {
  background: #efe5ff;
  box-shadow:
    0 -1px #b393ff,
    0 1px #b393ff;
}
.target {
  background: #9367ff4f;
}
.target b {
  background: #7042e6;
  color: white;
  font-weight: 750;
}
.active {
  position: absolute;
  z-index: 1;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 12px;
  height: 12px;
  border: 2px solid white;
  border-radius: 50%;
  background: #7042e6;
  box-shadow: 0 0 0 2px #44249d;
}
.preparing .active {
  border: 2px dashed #4d2699;
  background: #e5dbff;
  box-shadow: 0 0 0 1px white;
}
.preparing .target b {
  background: #e5dbff;
  color: #412d78;
}
@media (max-height: 710px) {
  .mini-guitar {
    height: 48px;
    margin-bottom: 5px;
  }
  .board {
    margin: 6px 0 16px;
  }
  .fret b {
    top: calc(100% + 4px);
    line-height: 12px;
  }
  .active {
    width: 10px;
    height: 10px;
    box-shadow: 0 0 0 1px #44249d;
  }
}
</style>
