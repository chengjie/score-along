<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { ArrowDown, ArrowUp } from '@lucide/vue'
import { holes, reedText, type Reed } from '../music'
import type { Step } from '../learning/score'

// Use the same sounding note and physical reed as the demo, including locks,
// repeated notes and the user's choice of last-hole tuning.
const props = defineProps<{ step: Step; reed: Reed | null; preparing: boolean }>()
const description = computed(() => {
  const { reed, step } = props
  if (step.midi === null) return tr('miniHarmonica.harmonicaRest')
  const cue = reed ? reedText(reed) : tr('miniHarmonica.outsideHarmonicaRange')
  return (
    (props.preparing ? tr('miniGuitar.ready') : tr('miniHarmonica.harmonica')) + step.name + ' · ' + cue
  )
})
</script>

<template>
  <div
    class="mini-harmonica"
    :class="{ preparing, inhale: reed?.draw, pressed: reed?.slide }"
    role="img"
    :aria-label="description"
    :title="description"
  >
    <div class="mouthpiece" aria-hidden="true">
      <span
        v-for="hole in holes"
        :key="hole"
        :class="{ active: hole === reed?.hole }"
        :data-hole="hole"
        :data-draw="hole === reed?.hole ? reed.draw : undefined"
        :data-slide="hole === reed?.hole ? reed.slide : undefined"
      >
        {{ hole }}
        <b>
          <template v-if="hole === reed?.hole">
            <component :is="reed.draw ? ArrowDown : ArrowUp" :size="14" />
            {{ reed.draw ? tr('compositionHarmonica.draw') : tr('compositionHarmonica.blow') }}
          </template>
        </b>
      </span>
    </div>
    <div class="slider" aria-hidden="true">
      {{ tr('common.slide') }}
      <b>{{
        !reed ? '—' : reed.slide ? tr('compositionHarmonica.press') : tr('compositionHarmonica.release')
      }}</b>
    </div>
  </div>
</template>

<style scoped>
.mini-harmonica {
  --cue: #663ade;
  --legend: white;
  display: grid;
  grid-template-columns: 1fr 58px;
  align-items: center;
  height: clamp(48px, 7vh, 68px);
  margin-bottom: 7px;
  font-variant-numeric: tabular-nums;
  user-select: none;
  -webkit-user-select: none;
}
.inhale {
  --cue: #ffc078;
  --legend: #442006;
}
.mouthpiece {
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  align-self: stretch;
  gap: 1.3%;
  padding: 2px 1.6% 5px;
  border-radius: 9px;
  border: 1px solid #88899b;
  color: #343449;
  background: linear-gradient(#fcfcff, #d5d6e2 39%, #a1a2b4 42%, #e9eaf2 92%, #adaec3);
  box-shadow: inset 0 1px 1px white;
}
.mouthpiece span {
  display: grid;
  grid-template-rows: 42% 1fr;
  place-items: center;
  font-size: 12px;
  line-height: 1;
  font-weight: 700;
}
.mouthpiece b {
  width: 100%;
  max-width: 62px;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  border-radius: 6px;
  background: linear-gradient(#151521, #373745);
  box-shadow:
    inset 0 3px 3px #090913aa,
    0 1px 1px #fff;
}
.active b {
  background: var(--cue);
  color: var(--legend);
  box-shadow:
    0 0 0 2px white,
    0 0 0 3px #4a365e;
}
.slider {
  position: relative;
  display: grid;
  justify-items: center;
  justify-self: end;
  width: 44px;
  gap: 2px;
  border-radius: 6px;
  padding: 5px 0;
  font-size: 11px;
  line-height: 1.15;
  color: #424359;
  background: linear-gradient(100deg, #bcbecf, #eeeef7, #cdcddd);
  border: 1px solid #9090a4;
}
.slider::before {
  content: '';
  position: absolute;
  right: 100%;
  top: calc(50% - 5px);
  width: 15px;
  height: 10px;
  background: linear-gradient(#89899b, #dcdeec, #858697);
}
.pressed .slider {
  transform: translateX(-11px);
  border-color: #5531b8;
  color: white;
  background: #6941d8;
}
.pressed .slider::before {
  width: 4px;
}
.preparing .active b,
.preparing.pressed .slider {
  color: #48278c;
  background: #e6ddff;
  outline: 2px dashed #6036ce;
  outline-offset: -2px;
  box-shadow: none;
}
@media (max-height: 710px) {
  .mini-harmonica {
    height: 44px;
    margin-bottom: 5px;
  }
}
</style>
