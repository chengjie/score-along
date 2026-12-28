<script setup lang="ts">
import { computed, ref, onBeforeUnmount, watch } from 'vue'
import { Metronome } from './musicIcons'
import { VolumeX, ChevronDown, X, Headphones } from '@lucide/vue'
import { clicks, defaultClickVolume, divisions, type Rhythm } from '../learning/scorePlayback'
import type { MeterBeat } from '../learning/scoreMeter'
const rhythm = defineModel<Rhythm>({ required: true })
const headphones = defineModel<boolean>('headphones', { required: true })
const props = defineProps<{
  canMix: boolean
  stepwise: boolean
  bpm: number
  pulse: MeterBeat
  loading: boolean
  running: boolean
  preview: boolean
  silent: boolean
  scoring?: boolean
  disabled?: boolean
  guided?: boolean
}>()
const root = ref<HTMLElement>()
const opener = ref<HTMLButtonElement>()
const open = ref(false)
const free = computed(() => !props.guided && rhythm.value.mode === 'free')
const audible = computed(
  () =>
    !free.value &&
    !props.stepwise &&
    (props.scoring ? headphones.value : rhythm.value.audible) &&
    rhythm.value.volume > 0,
)
const meter = computed(() => props.pulse.beats + '/' + 4 / props.pulse.unit)
function setAudible(on: boolean) {
  if (props.scoring) headphones.value = on
  else rhythm.value.audible = on
}
function toggle() {
  if (free.value) return
  const on = !audible.value
  if (on && !rhythm.value.volume) rhythm.value.volume = defaultClickVolume
  setAudible(on)
}
function changeVolume(event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  rhythm.value.volume = value
  setAudible(value > 0)
}
function changeDemoVolume(event: Event) {
  const value = (event.target as HTMLInputElement).valueAsNumber
  rhythm.value.demoVolume = value
  if (props.canMix && !props.preview) rhythm.value.demoEnabled = value > 0
}
function dismiss(event: Event) {
  if (!root.value?.contains(event.target as Node)) open.value = false
}
function key(event: KeyboardEvent) {
  if (event.key === 'Escape' && open.value) {
    event.preventDefault()
    event.stopPropagation()
    open.value = false
    opener.value?.focus({ preventScroll: true })
  }
}
function remove() {
  document.removeEventListener('pointerdown', dismiss, true)
  document.removeEventListener('focusin', dismiss, true)
  window.removeEventListener('keydown', key, true)
}
watch([() => props.disabled, () => props.guided, () => props.scoring], () => (open.value = false))
watch(open, (on) => {
  if (!on) return remove()
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('focusin', dismiss, true)
  window.addEventListener('keydown', key, true)
})
onBeforeUnmount(remove)
</script>

<template>
  <div class="metro" ref="root">
    <button
      class="sound"
      :class="{ on: audible && !silent && !preview }"
      :disabled="disabled || free || preview"
      aria-label="节拍器"
      :title="
        stepwise
          ? '逐音练习由音高决定进度'
          : scoring
            ? audible
              ? '关闭耳机节拍'
              : '开启耳机节拍，评分时请戴耳机'
            : preview
              ? '单独示范不打拍'
              : free
                ? '自由读谱由你控制进度'
                : audible
                  ? '关闭节拍声'
                  : '开启节拍声'
      "
      :aria-pressed="audible"
      @click="toggle"
    >
      <Headphones v-if="scoring" :size="16" />
      <Metronome v-else-if="audible && !silent && !preview" :size="17" /><VolumeX v-else :size="16" />
      <span class="metro-label">节拍器</span><span class="meter">{{ meter }}</span>
    </button>
    <button
      ref="opener"
      class="options"
      :disabled="disabled || (free && !preview)"
      aria-label="节拍器设置"
      title="预备拍、细分和音量"
      :aria-expanded="open"
      @click="open = !open"
    >
      <ChevronDown :size="14" />
    </button>
    <section v-if="open" class="beat-settings" aria-label="节拍与示范">
      <div class="heading">
        <strong>节拍与示范</strong><small>♩ = {{ bpm }} BPM</small
        ><button aria-label="关闭节拍设置" @click="open = false"><X :size="16" /></button>
      </div>
      <p>
        {{
          scoring
            ? '评分只练一遍。请先戴好耳机，再点底栏「节拍器」开启耳机节拍。'
            : guided
              ? '跟练前固定预备一小节，按谱面拍号打拍。'
              : rhythm.mode === 'challenge'
                ? '两小节有声、两小节静默，循环时继续计数。'
                : rhythm.demoEnabled && canMix
                  ? '播放所选声部，节拍与示范共用速度。'
                  : '跟随曲谱的拍号，在每小节第一拍加重。'
        }}
      </p>
      <label
        class="quiet-choice"
        v-if="!scoring && !guided && (rhythm.mode === 'beat' || rhythm.mode === 'challenge')"
      >
        <input
          type="checkbox"
          aria-label="静默挑战"
          :checked="rhythm.mode === 'challenge'"
          :disabled="running || preview"
          @change="rhythm.mode = ($event.target as HTMLInputElement).checked ? 'challenge' : 'beat'"
        />
        静默挑战 · 两小节响拍，两小节静默
      </label>
      <div class="choices">
        <label
          >预备拍<select
            aria-label="预备拍"
            :value="guided ? 'bar' : rhythm.lead"
            :disabled="guided || running || loading"
            @change="rhythm.lead = ($event.target as HTMLSelectElement).value as Rhythm['lead']"
          >
            <option value="bar">一小节</option>
            <option value="two">两拍</option>
            <option value="off">不预备</option>
          </select></label
        >
        <label
          >每拍细分<select aria-label="每拍细分" v-model.number="rhythm.division">
            <option v-for="(v, i) in divisions" :key="v" :value="i + 1">{{ v }}</option>
          </select></label
        >
        <label
          >节拍音色<select aria-label="节拍音色" v-model="rhythm.click">
            <option v-for="(label, id) in clicks" :key="id" :value="id">{{ label }}</option>
          </select></label
        >
        <label
          >示范音色<select
            aria-label="示范音色"
            v-model="rhythm.voice"
            :disabled="running || loading || preview"
          >
            <option value="auto" title="人声练习使用钢琴">跟随练习对象</option>
            <option value="harmonica">口琴</option>
            <option value="guitar">钢弦吉他</option>
            <option value="piano">钢琴</option>
            <option value="violin">小提琴</option>
            <option value="flute">长笛</option>
          </select></label
        >
      </div>
      <label class="volume"
        >节拍音量<input
          aria-label="节拍音量"
          :value="rhythm.volume"
          @input="changeVolume"
          type="range"
          min="0"
          max="100"
        /><output>{{ rhythm.volume }}%</output></label
      >
      <label class="volume"
        >示范音量<input
          aria-label="示范音量"
          :value="rhythm.demoVolume"
          @input="changeDemoVolume"
          type="range"
          min="0"
          max="100"
        /><output>{{ rhythm.demoVolume }}%</output></label
      >
      <small>四分音符为一拍时，二等分为八分音符，四等分为十六分音符。</small>
    </section>
  </div>
</template>
<style scoped>
.metro {
  position: relative;
  flex: 0 0 132px;
  display: flex;
  align-items: center;
  gap: 1px;
  white-space: nowrap;
}
.metro button {
  padding: 0;
  height: var(--control-size);
  background: var(--surface);
  color: var(--ink);
  border-radius: 9px 0 0 9px;
  font-size: 13px;
  gap: 4px;
}
.metro .sound {
  flex: 1;
  font-variant-numeric: tabular-nums;
}
.metro button.on,
.metro button:hover:enabled,
.metro .options[aria-expanded='true'] {
  background: var(--sea);
  color: var(--green);
}
.metro .sound.on {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 20%, transparent);
}
.metro button:disabled {
  opacity: 0.58;
}
.metro .options {
  border-radius: 0 9px 9px 0;
  width: 25px;
}
.beat-settings {
  position: absolute;
  z-index: 30;
  bottom: calc(100% + 10px);
  right: 0;
  max-height: calc(100dvh - 105px);
  overflow-y: auto;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 12px 42px #16132e35;
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 14px 17px;
  width: 320px;
  white-space: normal;
}
.beat-settings .quiet-choice {
  justify-content: flex-start;
  margin-block: 10px 14px;
}
.beat-settings .quiet-choice input {
  flex: none;
}
@container stand (max-width: 1090px) {
  .metro {
    flex-basis: 88px;
  }
  .metro .sound {
    font-size: 12px;
    gap: 3px;
  }
  .metro-label {
    display: none;
  }
}
@container stand (max-width: 905px) {
  .metro {
    flex-basis: 72px;
  }
  .metro .sound {
    font-size: 11px;
    gap: 2px;
  }
  .metro .sound svg {
    width: 14px;
  }
}
@container stand (max-width: 785px) {
  .metro {
    flex-basis: 62px;
  }
  .metro .options {
    width: 21px;
  }
  .metro .sound {
    gap: 1px;
  }
}
.heading,
.volume {
  display: flex;
  align-items: center;
  gap: 10px;
}
.heading strong {
  font-size: 15px;
}
.heading button {
  margin-left: auto;
  height: 26px;
  padding: 5px;
  border-radius: 7px;
}
.beat-settings p,
.beat-settings small {
  font-size: 12px;
  color: var(--muted);
  line-height: 1.45;
}
.beat-settings p {
  margin: 7px 0 12px;
}
.choices {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
  margin-bottom: 12px;
}
.beat-settings label {
  min-height: 0;
  border: none;
  padding: 0;
  margin: 0;
  display: flex;
  font-size: 13px;
  font-weight: 500;
  gap: 5px;
}
.choices label {
  flex-direction: column;
  align-items: stretch;
}
.beat-settings select {
  font: inherit;
  height: 32px;
  padding: 4px 6px;
  margin: 0;
  width: 100%;
}
.beat-settings input {
  flex: 1;
  accent-color: var(--green);
  min-width: 0;
}
.beat-settings output {
  font-variant-numeric: tabular-nums;
  text-align: right;
  min-width: 36px;
}
.beat-settings .volume {
  gap: 10px;
  margin: 8px 0;
}
</style>
