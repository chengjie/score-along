<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { vReference } from '../referencePress'
import { AudioLines, Check, Disc3, Repeat2, Volume2 } from '@lucide/vue'
import { toneLabels, renderTone, type Tone } from '../tones'
import previews from '../samplePreviews.json'
import { levels } from '../samples'
import { level, playbackInfo, toneChoice } from '../tonePreference'
defineProps<{ a4: number; playing: boolean }>()
const emit = defineEmits<{ audition: [] }>()
function pick(id: Tone) {
  toneChoice.value = id
  emit('audition')
}
// Use peaks from the bundled recordings. Only the pure reference is synthesized.
function envelope(id: Tone) {
  let bars: number[]
  if (id === 'pure') {
    const data = renderTone('pure', 440, 24000)
    bars = Array.from({ length: 36 }, (_, i) => Math.max(...data.subarray(i * 720, (i + 1) * 720)))
  } else bars = previews[id]
  const max = Math.max(...bars)
  return bars.map((v) => Math.max(0.65, Math.sqrt(v / max) * 12))
}
const tones = (Object.keys(toneLabels) as Tone[]).map((id) => ({ id, bars: envelope(id) }))
</script>
<template>
  <section class="panel lesson tones">
    <div class="row">
      <h2><AudioLines :size="18" />{{ tr('tonePanel.previewSound') }}</h2>
      <div class="dynamics" role="group" :aria-label="tr('tonePanel.previewDynamics')">
        <button
          v-for="(title, key) in levels"
          :key="key"
          :aria-pressed="level === key"
          @click="
            level = key;
            emit('audition')
          "
        >
          {{ uiLabel(title) }}
        </button>
      </div>
    </div>
    <p>{{ tr('tonePanel.clickToPreviewA4HzAnd', { v0: a4 }) }}</p>
    <div class="gallery">
      <button
        class="follow"
        :aria-label="tr('tonePanel.followInstrumentAutomatically')"
        :aria-pressed="toneChoice === 'auto'"
        @click="toneChoice = 'auto'"
      >
        <span
          >{{ tr('tonePanel.auto') }}<Check v-if="toneChoice === 'auto'" :size="16" /><Repeat2
            v-else
            :size="16"
        /></span>
        <small>{{ tr('tonePanel.matchPracticeInstrument') }}</small>
      </button>
      <button
        v-for="{ id, bars } in tones"
        :key="id"
        :aria-pressed="toneChoice === id"
        :aria-label="tr('tonePanel.previewUseName', { name: uiLabel(toneLabels[id]) })"
        v-reference="() => pick(id)"
      >
        <span>
          {{ uiLabel(toneLabels[id]) }}
          <Check v-if="toneChoice === id && !playing" :size="16" />
          <Volume2 v-else :size="16" :class="{ live: playing && toneChoice === id }" />
        </span>
        <svg class="wave" viewBox="0 0 144 28" preserveAspectRatio="none" aria-hidden="true">
          <path
            v-for="(a, i) in bars"
            :key="i"
            :d="'M' + (2 + 4 * i) + ' ' + (14 - a) + 'v' + 2 * a"
            stroke="currentColor"
            stroke-width="2.3"
            stroke-linecap="round"
          />
        </svg>
      </button>
    </div>
    <div class="origin" role="status">
      <Disc3 :size="15" />
      {{
        playing && playbackInfo
          ? playbackInfo
          : toneChoice === 'harmonica'
            ? tr('tonePanel.hohnerSuper64RecordedNormalAnd')
            : toneChoice === 'pure'
              ? tr('tonePanel.pureToneSingleFrequency')
              : tr('tonePanel.sixSampledInstrumentsSynthesizedFallbackOutside')
      }}
    </div>
  </section>
</template>
<style scoped>
.tones .row {
  gap: 8px;
  flex-wrap: wrap;
}
.tones .origin {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-top: 14px;
  color: var(--muted);
  font-size: 12px;
}
.dynamics {
  display: flex;
  padding: 3px;
  border-radius: var(--control-radius);
  background: var(--surface);
}
.dynamics button {
  height: 28px;
  padding: 0 14px;
  font-size: 13px;
  color: var(--muted);
  border-radius: calc(var(--control-radius) - 2px);
}
.dynamics button:hover {
  color: var(--ink);
}
.dynamics button[aria-pressed='true'] {
  color: var(--green);
  background: var(--panel);
  box-shadow: var(--shadow-sm);
}
.gallery {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.gallery button {
  flex-direction: column;
  align-items: stretch;
  padding: 11px 13px;
  background: var(--field);
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 13px;
}
.gallery button:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow-sm);
}
.gallery button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
  border-color: var(--accent);
}
.gallery span {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.gallery button:not([aria-pressed='true']) svg {
  color: var(--muted);
}
.follow small,
.wave {
  width: 100%;
  height: 26px;
}
.follow small {
  line-height: 26px;
  color: inherit;
  text-align: left;
  font-weight: 450;
  font-size: 12px;
}
.gallery button[aria-pressed='false'] .wave {
  opacity: 0.68;
}
.gallery .live {
  fill: currentColor;
}
@container preferences (max-width: 580px) {
  .gallery {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
