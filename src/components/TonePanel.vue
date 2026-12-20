<script setup lang="ts">
import { vReference } from '../referencePress'
import { Volume2, Repeat2 } from '@lucide/vue'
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
      <h2>试听音色</h2>
      <div class="dynamics" role="group" aria-label="试听力度">
        <button
          v-for="(title, key) in levels"
          :key="key"
          :aria-pressed="level === key"
          @click="
            level = key;
            emit('audition')
          "
        >
          {{ title }}
        </button>
      </div>
    </div>
    <p>点按试听 A4（{{ a4 }} Hz）并选用音色，按住可延长。人声和练耳默认用钢琴。</p>
    <div class="gallery">
      <button
        class="follow"
        aria-label="自动跟随乐器"
        :aria-pressed="toneChoice === 'auto'"
        @click="toneChoice = 'auto'"
      >
        <span>自动跟随<Repeat2 :size="17" /></span><small>按练习乐器切换</small>
      </button>
      <button
        v-for="{ id, bars } in tones"
        :key="id"
        :aria-pressed="toneChoice === id"
        :aria-label="'试听并使用' + toneLabels[id]"
        v-reference="() => pick(id)"
      >
        <span
          >{{ toneLabels[id] }}<Volume2 :size="16" :class="{ live: playing && toneChoice === id }"
        /></span>
        <svg viewBox="0 0 144 28" preserveAspectRatio="none" aria-hidden="true">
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
      {{
        playing && playbackInfo
          ? playbackInfo
          : toneChoice === 'harmonica'
            ? 'Hohner Super 64 · 普通与重音实录，邻近音移调'
            : toneChoice === 'pure'
              ? '纯音 · 单一频率'
              : '六种乐器实录 · 音域外或加载失败时使用合成音'
      }}
    </div>
  </section>
</template>
<style scoped>
.tones p {
  margin: 10px 0 16px;
  font-size: 13px;
}
.origin {
  margin-top: 13px;
  color: #557468;
  font-size: 12px;
}
.follow small {
  line-height: 28px;
  font-size: 12px;
  text-align: left;
  opacity: 0.85;
}
.dynamics {
  display: flex;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 18px;
  color: var(--green);
}
.dynamics button {
  padding: 5px 14px;
  font-size: 13px;
  border-radius: 13px;
}
.dynamics button[aria-pressed='true'] {
  background: #174c41;
  color: white;
}
.gallery {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.gallery button {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 12px;
  padding: 14px 13px;
  background: #f6f8f4;
  border-radius: 12px;
  border: 1px solid var(--line);
  color: #254f43;
}
.gallery button:hover {
  border-color: var(--green);
}
.gallery button[aria-pressed='true'] {
  background: #174c41;
  color: #fff;
  border-color: #174c41;
}
.gallery span {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.gallery svg[viewBox='0 0 144 28'] {
  width: 100%;
  height: 28px;
  color: #74a08c;
}
.gallery [aria-pressed='true'] svg[viewBox='0 0 144 28'],
.gallery .live {
  color: var(--lime);
}
</style>
