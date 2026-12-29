<script setup lang="ts">
import { tr } from '../i18n'
import { vReference } from '../referencePress'
import { playbackInfo, usingSynthFallback } from '../tonePreference'
import type { Reading } from '../detector'
import { computed } from 'vue'
import { Volume2, Wind } from '@lucide/vue'
import { label, names, reedText, type Reed } from '../music'
import { pitchError } from '../music'
import { frequencyToNote } from '../utils/noteUtils'
const props = defineProps<{
  target: number
  goal: number
  reed: Reed | null
  playing: boolean
  mic: boolean
  reading: Reading | null
  a4: number
  tolerance: number
}>()
const emit = defineEmits<{ preview: []; atlas: [] }>()
const signalText = computed(() => ({
  quiet: tr('inputDevice.tooQuiet'),
  unclear: tr('inputDevice.waitingForASteadyNote'),
  reference: tr('pitchMeter.previewing'),
  voiced: tr('pitchMeter.detecting'),
}))
const input = computed(() =>
  props.reading?.hz ? frequencyToNote(props.reading.hz, undefined, props.a4) : null,
)
const cents = computed(() => (props.reading?.hz ? pitchError(props.reading.hz, props.goal) : null))
const offset = computed(() => Math.max(-50, Math.min(50, cents.value ?? 0)))
const accurate = computed(() => cents.value !== null && Math.abs(cents.value) <= props.tolerance + 1e-9)
// Exact horizontal mapping in cents. The vertical curve is purely visual.
const point = (cents: number) => ({ left: 50 + cents + '%', top: cents * cents * 0.01 + 'px' })
const ticks = Array.from({ length: 101 }, (_, i) => ({ cents: i - 50, position: point(i - 50) }))
</script>
<template>
  <div class="inspector">
    <section class="panel readout" :class="{ sounding: playing }">
      <div class="grooves" aria-hidden="true" :style="{ '--turn': (target % 12) * 30 + 'deg' }">
        <i />
      </div>
      <div class="row">
        <h3>{{ tr('pitchMeter.targetNote') }}</h3>
        <small v-if="playing" class="origin" :title="playbackInfo">{{
          usingSynthFallback ? tr('pitchMeter.synthFallback') : playbackInfo
        }}</small>
        <button
          class="preview"
          :title="tr('pitchMeter.clickToPreviewHoldToSustain')"
          v-reference="() => emit('preview')"
        >
          <Volume2 :size="17" />{{ playing ? tr('pitchMeter.playing') : tr('common.preview') }}
        </button>
      </div>
      <div class="reading">
        <strong>{{ label(target) }}</strong
        ><span
          >{{ names[target % 12] }}<br /><small :title="tr('pitchMeter.targetFrequencyInHertz')"
            >{{ goal.toFixed(2) }} Hz</small
          ></span
        >
      </div>
      <p v-if="reed"><Wind :size="16" />{{ reedText(reed) }}</p>
      <p v-else>{{ tr('pitchMeter.referenceA4Hz', { v0: a4 }) }}</p>
    </section>
    <section class="panel meter">
      <div class="row">
        <h3>{{ tr('pitchMeter.liveTuning') }}</h3>
        <span v-if="!input" class="muted"
          ><i :class="{ lit: mic }"></i
          >{{
            mic
              ? reading
                ? signalText[reading.signal]
                : tr('pitchMeter.waitingForSound')
              : tr('pitchMeter.microphoneOff')
          }}</span
        >
        <b v-else :class="{ good: accurate }"
          >{{ label(input.midiNote) }} · {{ cents! > 0 ? '+' : '' }}{{ Number(cents!.toFixed(1)) }} ¢</b
        >
      </div>
      <div class="dial" aria-hidden="true" :title="tr('pitchMeter.centerIsInTuneLeftIs')">
        <i
          v-for="tick in ticks"
          :key="tick.cents"
          :style="tick.position"
          :class="{ inside: Math.abs(tick.cents) <= tolerance, major: tick.cents % 5 === 0 }"
        ></i>
        <span v-for="n in [-50, -25, 0, 25, 50]" :key="'mark' + n" :style="point(n)"
          >{{ n > 0 ? '+' : '' }}{{ n }}</span
        >
        <b :style="point(offset)" :class="{ locked: accurate, off: input && !accurate }"></b>
      </div>
      <div class="row">
        <span
          :title="
            tr('pitchMeter.label100CentsEqualOneSemitoneWithin') +
            tolerance +
            tr('pitchMeter.centsCountsAsInTune')
          "
          >{{
            input
              ? accurate
                ? tr('pitchMeter.pitchStable')
                : cents! < 0
                  ? tr('pitchMeter.flatRaisePitch')
                  : tr('pitchMeter.sharpLowerPitch')
              : tr('pitchMeter.unitCents')
          }}</span
        >
        <small v-if="mic && reading" class="level" :title="tr('pitchMeter.microphoneInputLevel')"
          >{{ reading.db }} dBFS</small
        >
        <button class="link" @click="emit('atlas')">{{ tr('pitchMeter.showOnStaff') }}</button>
        <span :title="tr('pitchMeter.pitchToleranceInCentsAboveOr')">±{{ tolerance }} ¢</span>
      </div>
    </section>
  </div>
</template>
<style scoped>
.reading small {
  display: inline-block;
  margin-top: 3px;
  color: color-mix(in srgb, var(--muted) 45%, var(--ink));
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}
.inspector .readout p,
.inspector .meter .row:last-child,
.inspector .meter .muted {
  color: color-mix(in srgb, var(--muted) 65%, var(--ink));
}
.origin {
  font-size: 12px;
  color: #57776c;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.readout h3,
.readout .preview {
  flex: none;
  white-space: nowrap;
}
@media (max-width: 1080px) {
  .readout .preview {
    gap: 5px;
    padding-inline: 8px;
  }
}

.dial {
  position: relative;
  margin: auto 13px;
  height: 76px;
  flex: none;
  color: var(--muted);
}
.dial i,
.dial b {
  position: absolute;
  transform: translateX(-50%);
  background: currentColor;
}
.dial i {
  width: 1px;
  height: 8px;
  margin-top: 16px;
  opacity: 0.5;
}
.dial .inside {
  color: var(--accent);
  opacity: 0.86;
}
.dial i.major {
  height: 17px;
  margin-top: 7px;
  opacity: 1;
}
.dial span {
  position: absolute;
  margin-top: 30px;
  transform: translateX(-50%);
  font:
    12px ui-monospace,
    monospace;
  color: var(--muted);
}
.dial b {
  width: 2px;
  height: 28px;
  border-radius: 2px;
  color: var(--accent);
  box-shadow: 0 0 10px currentColor;
}
.dial b:before {
  content: '';
  position: absolute;
  top: -1px;
  left: -4px;
  border: 5px solid transparent;
  border-top: 7px solid currentColor;
}
.dial b.locked {
  color: #40d3a3;
}
.dial b.off {
  color: #ff9366;
}
</style>
