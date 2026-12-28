<script setup lang="ts">
// Centre the digit itself on the notehead. Prefixes and duration marks
// must not drag the octave dots or the reduction lines off that axis.
defineProps<{
  digit: string
  accidental: string
  oct: number
  bars?: number
  dots?: number
  extra?: number
  holdBeat?: number
  override?: string
}>()
</script>
<template>
  <span class="degree" :data-octave="oct">
    <span v-if="accidental" class="alter">{{ accidental }}</span>
    <span class="octaves high" v-if="oct > 0"><i v-for="n in oct" :key="n" /></span>
    <b class="digit" :class="{ 'hold-beat': holdBeat === 0 }">{{ digit }}</b>
    <span v-if="dots" class="augment"><i v-for="n in dots" :key="n" /></span>
    <span v-if="extra" class="extend" :class="{ silent: digit === '0' }">
      <span v-for="n in extra" :key="n" :class="{ 'hold-beat': holdBeat === n }">{{
        digit === '0' ? '0' : '–'
      }}</span>
    </span>
    <span v-if="override" class="exact">{{ override }}</span>
    <span class="octaves low" v-if="oct < 0" :style="{ top: 20 + 3 * (bars ?? 0) + 'px' }"
      ><i v-for="n in -oct" :key="n"
    /></span>
  </span>
</template>
<style scoped>
.degree {
  display: inline-flex;
  position: relative;
  height: 20px;
  flex: none;
  width: 13px;
  align-items: center;
  justify-content: center;
  font:
    650 19px/20px Arial,
    sans-serif;
  color: inherit;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.degree .digit {
  font: inherit;
  color: inherit;
}
.degree .hold-beat {
  position: relative;
  isolation: isolate;
  color: #fff;
}
.hold-beat::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 50%;
  transform: translateX(-50%);
  width: min(22px, var(--hold-step, 14px));
  border-radius: 5px;
  background: #6040c1;
  z-index: -1;
  pointer-events: none;
}
.alter,
.augment,
.octaves,
.extend,
.exact {
  position: absolute;
  display: flex;
  align-items: center;
}
.alter {
  right: 100%;
  top: -3px;
  font-size: 14px;
  line-height: 16px;
  font-weight: 600;
  letter-spacing: -1px;
}
.octaves {
  left: 50%;
  transform: translateX(-50%);
  flex-direction: column;
  gap: 1.5px;
}
.high {
  bottom: 100%;
}
.augment {
  left: calc(100% + 1px);
  top: 8px;
  gap: 2px;
}
.octaves i,
.augment i {
  display: block;
  flex: none;
  background: currentColor;
  width: 3.5px;
  height: 3.5px;
  border-radius: 50%;
}
.extend,
.exact {
  left: calc(100% + 2px);
  top: 0;
}
/* The staff supplies the spacing of quarter beats. Standalone glyphs
   keep their compact spacing (for example, in the note atlas). */
.extend {
  left: calc(50% + var(--hold-step, 15.5px) - 7px);
  gap: calc(var(--hold-step, 14px) - 14px);
}
.extend span {
  display: inline-block;
  text-align: center;
  width: 14px;
}
.extend:not(.silent) span {
  font-weight: 500;
}
.exact {
  font-size: 11px;
  line-height: 20px;
  font-weight: 500;
}
</style>
