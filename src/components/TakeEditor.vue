<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { tracePeaks } from '../capture/process'
import type { Cut, Source } from '../capture/editor'
const props = defineProps<{
  source: Source
  cut: Cut
  denoise: boolean
  hasNoise: boolean
  locked: boolean
}>()
const emit = defineEmits<{ edit: [cut: Cut, denoise: boolean]; restore: [] }>()
const bars = computed(() => tracePeaks(props.source.samples, 120))
const n = computed(() => props.source.samples.length)
const rate = computed(() => props.source.rate)
const fields = computed(
  () =>
    [
      { key: 'start', label: tr('takeEditor.start'), min: 0, max: props.cut.end - rate.value },
      {
        key: 'loop',
        label: tr('takeEditor.loopPoint'),
        min: props.cut.start + Math.ceil(rate.value * 0.2),
        max: props.cut.end - Math.ceil(rate.value * 0.5),
      },
      { key: 'end', label: tr('takeEditor.end'), min: props.cut.start + rate.value, max: n.value },
    ] as const,
)
function change(key: keyof Cut, e: Event) {
  const cut = { ...props.cut, [key]: Number((e.target as HTMLInputElement).value) }
  cut.loop = Math.min(
    cut.end - Math.ceil(rate.value * 0.5),
    Math.max(cut.start + Math.ceil(rate.value * 0.2), cut.loop),
  )
  emit('edit', cut, props.denoise)
}
</script>
<template>
  <div class="cut">
    <div class="row">
      <h3>{{ tr('takeEditor.trimSustain') }}</h3>
      <label v-if="hasNoise"
        ><input
          type="checkbox"
          :checked="denoise"
          :disabled="locked"
          @change="emit('edit', cut, !denoise)"
        />{{ tr('takeEditor.lightNoiseReduction') }}</label
      >
      <button class="link" :disabled="locked" @click="emit('restore')">
        {{ tr('takeEditor.resetEdits') }}
      </button>
    </div>
    <svg
      viewBox="0 0 600 64"
      preserveAspectRatio="none"
      role="img"
      :aria-label="tr('takeEditor.selectionWaveformAndLoopPoint')"
    >
      <rect
        :x="(600 * cut.start) / n"
        :width="(600 * (cut.end - cut.start)) / n"
        height="64"
        fill="#d4ede2"
      />
      <rect
        :x="(600 * cut.loop) / n"
        :width="(600 * (cut.end - cut.loop)) / n"
        height="64"
        fill="#dbf6ba"
      />
      <path
        v-for="(v, i) in bars"
        :key="i"
        :d="'M' + (5 * i + 2) + ' ' + (32 - v) + 'v' + 2 * v"
        stroke-width="3"
        stroke="#216354"
      />
      <path :d="'M' + (600 * cut.loop) / n + ' 0v64'" stroke="#a35123" stroke-width="2" />
    </svg>
    <label class="slider" v-for="f in fields" :key="f.key">
      {{ f.label
      }}<input
        type="range"
        :aria-label="tr('takeEditor.edit') + f.label"
        :disabled="locked"
        :min="f.min"
        :max="f.max"
        :value="cut[f.key]"
        @input="change(f.key, $event)"
      />
      <output>{{ tr('practiceTools.s', { v0: (cut[f.key] / rate).toFixed(3) }) }}</output>
    </label>
    <small>{{ tr('takeEditor.theLightGreenSectionLoopsTo') }}</small>
  </div>
</template>
<style scoped>
.cut {
  font-size: 13px;
  display: grid;
  gap: 6px;
  margin-top: 12px;
}
svg {
  width: 100%;
  height: 56px;
  background: #edf1ed;
  border-radius: 10px;
}
input {
  accent-color: var(--green);
}
.slider {
  display: grid;
  align-items: center;
  grid-template-columns: 50px minmax(0, 1fr) 74px;
  gap: 8px;
}
output {
  text-align: right;
}
small {
  line-height: 1.55;
}
</style>
