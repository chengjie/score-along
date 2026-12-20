<script setup lang="ts">
import { InputProbe } from '../capture/health'
import { ref, shallowRef, watch } from 'vue'
import { liveBlock } from '../audio'
const open = ref(false),
  probe = new InputProbe()
const data = shallowRef<ReturnType<typeof probe.sample>>()
function reset() {
  probe.reset()
  data.value = undefined
}
watch(open, reset)
watch(liveBlock, (v) => {
  if (!v) {
    reset()
    return
  }
  if (!open.value) return
  const next = probe.sample(v.data, v.rate, v.now)
  if (next) data.value = next
})
</script>
<template>
  <details class="inputScope" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>输入诊断 · 波形与频谱</summary>
    <template v-if="data">
      <svg viewBox="0 0 480 70" aria-label="实时波形与 0 至 8 kHz 频谱">
        <path d="M0 35H200" stroke="#456078" />
        <polyline
          fill="none"
          stroke="#60f0df"
          stroke-width="1.6"
          :points="
            data.waveform.map((x, i) => [i * 1.25, 35 - 32 * Math.tanh(x * 5)].join(',')).join(' ')
          "
        />
        <rect
          v-for="(v, i) in data.bands"
          :key="i"
          :x="218 + i * 6.5"
          :y="66 - Math.min(64, (90 + v) * 0.7)"
          width="4"
          rx="2"
          :height="Math.min(64, (90 + v) * 0.7)"
          :fill="i < 12 ? '#87f7be' : '#af99ff'"
        />
      </svg>
      <div>
        {{ data.rate / 1000 }} kHz · 底噪 {{ data.floor ?? '—' }} dBFS · 估计信噪比
        {{ data.snr ?? '—' }} dB · {{ data.tip }} <button class="link" @click="reset">重测底噪</button>
      </div>
    </template>
  </details>
</template>
<style scoped>
.inputScope {
  flex-basis: 100%;
  font-size: 13px;
}
.inputScope summary {
  cursor: pointer;
}
.inputScope svg {
  display: block;
  width: min(100%, 600px);
  margin: 10px 0;
  background: linear-gradient(120deg, #081a29, #182338);
  border-radius: 13px;
  padding: 8px;
}
</style>
