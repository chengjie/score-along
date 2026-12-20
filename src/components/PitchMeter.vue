<script setup lang="ts">
import { vReference } from '../referencePress'
import { playbackInfo } from '../tonePreference'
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
const signalText = {
  quiet: '声音太轻',
  unclear: '等待稳定单音',
  reference: '试听中',
  voiced: '正在检测',
}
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
        <h3>目标音</h3>
        <small v-if="playing" class="origin" :title="playbackInfo">{{
          playbackInfo.includes('备用') ? '合成备用' : playbackInfo
        }}</small>
        <button class="preview" title="点按试听，按住延长" v-reference="() => emit('preview')">
          <Volume2 :size="17" />{{ playing ? '播放中' : '试听' }}
        </button>
      </div>
      <div class="reading">
        <strong>{{ label(target) }}</strong
        ><span
          >{{ names[target % 12] }}<br /><small title="目标频率，单位为赫兹"
            >{{ goal.toFixed(2) }} Hz</small
          ></span
        >
      </div>
      <p v-if="reed"><Wind :size="16" />{{ reedText(reed) }}</p>
      <p v-else>标准音 A4 · {{ a4 }} Hz</p>
    </section>
    <section class="panel meter">
      <div class="row">
        <h3>实时音准</h3>
        <span v-if="!input" class="muted"
          ><i :class="{ lit: mic }"></i
          >{{ mic ? (reading ? signalText[reading.signal] : '等待声音') : '麦克风未开启' }}</span
        >
        <b v-else :class="{ good: accurate }"
          >{{ label(input.midiNote) }} · {{ cents! > 0 ? '+' : '' }}{{ Number(cents!.toFixed(1)) }} ¢</b
        >
      </div>
      <div
        class="dial"
        aria-hidden="true"
        title="中间为准确音高，左偏低、右偏高。100 音分等于一个半音。"
      >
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
        <span :title="'100 音分等于一个半音。偏差在 ±' + tolerance + ' 音分以内视为准确。'">{{
          input ? (accurate ? '音准稳定' : cents! < 0 ? '偏低，请升高' : '偏高，请降低') : '单位 · 音分'
        }}</span>
        <small v-if="mic && reading" class="level" title="麦克风输入电平">{{ reading.db }} dBFS</small>
        <button class="link" @click="emit('atlas')">查看谱位</button>
        <span title="音准容差，表示允许偏低或偏高的音分数">±{{ tolerance }} ¢</span>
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
