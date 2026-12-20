<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, Repeat2 } from '@lucide/vue'
import { loopCounts, restTimes, type SessionMode } from '../learning/scoreModes'
import { practiceTempo } from '../learning/coach'

const props = withDefaults(
  defineProps<{
    base: number
    mode?: SessionMode
    compact?: boolean
    scoring?: boolean
    playing?: boolean
    lap?: number
  }>(),
  { mode: 'beat', lap: 0 },
)
const free = computed(() => props.mode === 'free')
const slow = computed(() => practiceTempo(props.base * 0.75))
const bpm = defineModel<number>('bpm', { required: true })
const loop = defineModel<boolean>('loop', { required: true })
const count = defineModel<number>('count', { required: true })
const rest = defineModel<number>('rest', { required: true })
const panel = ref<'tempo' | 'repeat'>()
const dock = ref<HTMLElement>()
function dismiss(e: Event) {
  if (!(e.target instanceof Element) || !dock.value?.contains(e.target) || !e.target.closest('.adjust'))
    panel.value = undefined
}
function esc(e: KeyboardEvent) {
  if (panel.value && e.key === 'Escape') {
    e.preventDefault()
    const target = dock.value?.querySelector<HTMLElement>('.adjust button[aria-expanded=true]')
    panel.value = undefined
    target?.focus({ preventScroll: true })
  }
}
function remove() {
  document.removeEventListener('pointerdown', dismiss, true)
  document.removeEventListener('focusin', dismiss, true)
  window.removeEventListener('keydown', esc, true)
}
watch(panel, (on) => {
  if (!on) return remove()
  document.addEventListener('pointerdown', dismiss, true)
  document.addEventListener('focusin', dismiss, true)
  window.addEventListener('keydown', esc, true)
})
watch(
  () => props.mode,
  () => (panel.value = undefined),
)
onBeforeUnmount(remove)
</script>
<template>
  <div class="play-options" ref="dock" :class="{ compact }">
    <input
      v-if="!compact && mode !== 'wait'"
      class="speed-slider"
      title="拖动调整练习速度"
      type="range"
      aria-label="跟谱速度"
      min="30"
      max="200"
      v-model.number="bpm"
    />
    <div class="adjust speed" v-show="mode !== 'wait'">
      <button
        class="value"
        aria-label="速度设置"
        :aria-expanded="panel === 'tempo'"
        title="统一练习速度，点击调整慢练与原速"
        @click="panel = panel === 'tempo' ? undefined : 'tempo'"
      >
        <template v-if="compact">速度</template><template v-else>{{ bpm }} <small>BPM</small></template
        ><ChevronDown :size="13" />
      </button>
      <div v-if="panel === 'tempo'" class="controls-pop tempo-pop">
        <div class="split"><strong>练习速度</strong> <span>原速 {{ base }} BPM</span></div>
        <input
          v-if="compact"
          type="range"
          aria-label="跟谱速度"
          min="30"
          max="200"
          v-model.number="bpm"
        />
        <div class="split">
          <button aria-label="减速" @click="bpm = practiceTempo(bpm - 1)" :disabled="bpm <= 30">
            −
          </button>
          <input
            aria-label="精确速度"
            type="number"
            min="30"
            max="200"
            :value="bpm"
            @change="
              bpm = practiceTempo(($event.target as HTMLInputElement).valueAsNumber, bpm);
              ($event.target as HTMLInputElement).value = String(bpm)
            "
          />
          <button aria-label="加速" @click="bpm = practiceTempo(bpm + 1)" :disabled="bpm >= 200">
            +
          </button>
        </div>

        <div class="split">
          <button
            :aria-pressed="bpm === slow"
            @click="
              bpm = slow;
              panel = undefined
            "
          >
            75% 慢练
          </button>
          <button
            :aria-pressed="bpm === base"
            @click="
              bpm = base;
              panel = undefined
            "
          >
            原速
          </button>
        </div>
      </div>
    </div>
    <slot />
    <div class="adjust repetition" v-if="!scoring">
      <label
        class="repeat"
        :class="{ on: loop }"
        :title="free ? '读到结尾后回到选段开头' : '重复当前选段'"
        ><input v-model="loop" type="checkbox" aria-label="循环" /><Repeat2 :size="16" /><span>{{
          loop && !free && count
            ? playing
              ? lap + 1 + '/' + count
              : count + ' 遍'
            : compact && loop
              ? '不限'
              : '循环'
        }}</span></label
      >
      <button
        v-if="!free"
        :aria-expanded="panel === 'repeat'"
        aria-label="循环设置"
        class="repeat-config"
        @click="panel = panel === 'repeat' ? undefined : 'repeat'"
      >
        <ChevronDown :size="14" />
      </button>
      <div v-if="panel === 'repeat'" class="controls-pop repeat-pop">
        <strong>循环练习</strong>
        <label
          >总遍数<select v-model.number="count" @change="loop = true" aria-label="循环遍数">
            <option v-for="n in loopCounts" :value="n" :key="n">{{ n ? n + ' 遍' : '不限' }}</option>
          </select></label
        >
        <label
          >每遍间隔<select v-model.number="rest" @change="loop = true" aria-label="每遍间隔">
            <option v-for="n in restTimes" :value="n" :key="n">
              {{ n ? '休息 ' + n + ' 秒' : '连续练习' }}
            </option>
          </select></label
        >
      </div>
    </div>
    <span v-else-if="mode === 'wait'" class="free-hint">奏对后前进</span>
  </div>
</template>
<style scoped>
.play-options,
.adjust,
.split,
.repeat {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.play-options {
  min-width: 0;
  flex: 1;
  justify-content: center;
  gap: 10px;
}
.speed-slider {
  min-width: 48px;
  flex: 1 1 90px;
  max-width: 170px;
  height: 22px;
  cursor: pointer;
  accent-color: var(--green);
  margin: 0;
}
.play-options button,
.play-options select,
.play-options .repeat {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 5px;
  height: 36px;
  min-height: 0;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 550;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid transparent;
  border-radius: 9px;
  margin: 0;
  cursor: pointer;
}
.play-options .value {
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}
.value small {
  font-size: 11px;
  color: inherit;
}
.adjust {
  position: relative;
  gap: 1px;
}
.repeat {
  position: relative;
}
.play-options .repeat:has(+ button) {
  border-radius: 9px 0 0 9px;
}
.play-options .repeat-config {
  border-radius: 0 9px 9px 0;
  padding: 0 6px;
}
.repeat input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
  width: 100%;
  height: 100%;
  margin: 0;
}
.repeat:has(input:focus-visible) {
  outline: 2px solid var(--green);
}
.repetition:has(.repeat-config:focus-visible) {
  outline: 2px solid var(--green);
  outline-offset: 2px;
  border-radius: 9px;
}
.repetition .repeat-config:focus-visible {
  outline: none;
}
.play-options .on,
.play-options button[aria-pressed='true'],
.play-options button[aria-expanded='true'],
.play-options button:enabled:hover,
.play-options .repeat:hover {
  background: var(--sea);
  color: var(--green);
}
.play-options .repeat.on {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 20%, transparent);
}
.play-options.compact {
  flex: none;
}
.controls-pop {
  position: absolute;
  bottom: calc(100% + 9px);
  right: 0;
  z-index: 34;
  display: grid;
  gap: 13px;
  background: var(--panel);
  color: var(--ink);
  border: 1px solid var(--line);
  box-shadow: 0 14px 52px #1413243a;
  padding: 16px;
  border-radius: 15px;
  width: 226px;
}
.controls-pop.tempo-pop {
  width: 245px;
}
.controls-pop .split,
.controls-pop label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 0;
  gap: 10px;
  min-height: 0;
  border: 0;
}
.controls-pop input[type='number'] {
  font: inherit;
  font-weight: 650;
  padding: 6px;
  width: 6em;
  border: 1px solid var(--line);
  color: var(--ink);
  background: var(--surface);
  border-radius: 8px;
  text-align: center;
}
.controls-pop .split button {
  min-width: 34px;
}
.controls-pop input[type='range'] {
  width: 100%;
  accent-color: var(--green);
}
.controls-pop .split span,
.free-hint {
  font-size: 12px;
  color: var(--muted);
}

@container stand (max-width: 940px) {
  .play-options {
    gap: 6px;
  }
  .play-options button,
  .play-options .repeat {
    padding-inline: 7px;
    gap: 4px;
  }
  .play-options .repeat-config {
    padding-inline: 4px;
  }
}
@container stand (max-width: 780px) {
  .play-options {
    gap: 5px;
  }
  .speed-slider {
    min-width: 36px;
    max-width: 94px;
  }
  .play-options:not(.compact) .value svg {
    display: none;
  }
  .play-options button,
  .play-options .repeat {
    padding-inline: 6px;
    gap: 3px;
  }
  .play-options .repeat-config {
    padding-inline: 3px;
  }
}
</style>
