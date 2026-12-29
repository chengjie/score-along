<script setup lang="ts">
import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ChevronDown, Minus, Plus, Repeat2 } from '@lucide/vue'
import { loopCounts, restTimes, type SessionMode } from '../learning/scoreModes'
import { practiceTempo } from '../learning/coach'

const props = withDefaults(
  defineProps<{
    base: number
    mode?: SessionMode
    scoring?: boolean
    disabled?: boolean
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
    e.stopPropagation()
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
watch([() => props.mode, () => props.disabled, () => props.scoring], () => (panel.value = undefined))
onBeforeUnmount(remove)
</script>
<template>
  <div class="play-options" ref="dock">
    <input
      :disabled="disabled"
      class="speed-slider"
      :title="tr('practiceSettings.dragToAdjustPracticeTempo')"
      type="range"
      :aria-label="tr('practiceSettings.playAlongTempo')"
      min="30"
      max="200"
      v-model.number="bpm"
    />
    <div class="adjust speed">
      <button
        class="step"
        :title="tr('metronomeTempo.decreaseBy1Bpm')"
        :aria-label="tr('practiceSettings.slower')"
        @click="bpm = practiceTempo(bpm - 1)"
        :disabled="disabled || bpm <= 30"
      >
        <Minus :size="15" />
      </button>
      <button
        class="value"
        :aria-label="tr('practiceSettings.tempoSettings')"
        :aria-expanded="panel === 'tempo'"
        :disabled="disabled"
        :title="bpm + tr('practiceSettings.bpmClickToAdjustSlowPractice')"
        @click="panel = panel === 'tempo' ? undefined : 'tempo'"
      >
        {{ bpm }} <small>BPM</small>
      </button>
      <button
        class="step"
        :title="tr('metronomeTempo.increaseBy1Bpm')"
        :aria-label="tr('practiceSettings.faster')"
        @click="bpm = practiceTempo(bpm + 1)"
        :disabled="disabled || bpm >= 200"
      >
        <Plus :size="15" />
      </button>
      <div v-if="panel === 'tempo'" class="controls-pop tempo-pop">
        <div class="split">
          <strong>{{ tr('practiceSettings.practiceTempo') }}</strong> <span>{{
            tr('practiceSettings.originalBpm', { v0: base })
          }}</span>
        </div>
        <input
          type="range"
          :aria-label="tr('practiceSettings.dragToChangeTempo')"
          min="30"
          max="200"
          v-model.number="bpm"
        />
        <label class="split">
          {{ tr('practiceSettings.exactTempo') }}
          <input
            :aria-label="tr('practiceSettings.exactTempo')"
            type="number"
            min="30"
            max="200"
            :value="bpm"
            @change="
              bpm = practiceTempo(($event.target as HTMLInputElement).valueAsNumber, bpm);
              ($event.target as HTMLInputElement).value = String(bpm)
            "
          />
          <span>BPM</span>
        </label>
        <div class="split">
          <button
            :aria-pressed="bpm === slow"
            @click="
              bpm = slow;
              panel = undefined
            "
          >
            {{ tr('practiceSettings.label75Speed') }}
          </button>
          <button
            :aria-pressed="bpm === base"
            @click="
              bpm = base;
              panel = undefined
            "
          >
            {{ tr('practiceBacking.originalTempo') }}
          </button>
        </div>
      </div>
    </div>
    <slot />
    <div class="adjust repetition">
      <slot name="repeats">
        <label
          class="repeat"
          :class="{ on: loop && !scoring }"
          :title="
            scoring
              ? tr('practiceSettings.onePassWhenScoring')
              : free
                ? tr('practiceSettings.returnToTheStartOfThe')
                : tr('practiceSettings.repeatSelection')
          "
          ><input
            :checked="loop && !scoring"
            :disabled="disabled || scoring"
            type="checkbox"
            :aria-label="tr('composer.loop')"
            @change="loop = !loop"
          /><Repeat2 :size="16" /><span>{{
            loop && !free && !scoring && count
              ? playing
                ? lap + 1 + '/' + count
                : count + tr('phrasePractice.passes')
              : tr('composer.loop')
          }}</span></label
        >
        <button
          :disabled="disabled || scoring || free"
          :aria-expanded="panel === 'repeat'"
          :aria-label="tr('practiceSettings.loopSettings')"
          :title="tr('practiceSettings.passesAndRestBetweenPasses')"
          class="repeat-config"
          @click="panel = panel === 'repeat' ? undefined : 'repeat'"
        >
          <ChevronDown :size="14" />
        </button>
        <div v-if="panel === 'repeat'" class="controls-pop repeat-pop">
          <strong>{{ tr('practiceSettings.loopPractice') }}</strong>
          <label
            >{{ tr('practiceSettings.totalPasses')
            }}<select
              v-model.number="count"
              @change="loop = true"
              :aria-label="tr('practiceSettings.loopCount')"
            >
              <option v-for="n in loopCounts" :value="n" :key="n">
                {{ n ? n + tr('phrasePractice.passes') : tr('practiceSettings.unlimited') }}
              </option>
            </select></label
          >
          <label
            >{{ tr('practiceSettings.restBetweenPasses')
            }}<select
              v-model.number="rest"
              @change="loop = true"
              :aria-label="tr('practiceSettings.restBetweenPasses')"
            >
              <option v-for="n in restTimes" :value="n" :key="n">
                {{
                  n
                    ? tr('practiceSettings.rest') + n + tr('captureStudio.s')
                    : tr('practiceSettings.continuous')
                }}
              </option>
            </select></label
          >
        </div>
      </slot>
    </div>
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
  gap: var(--transport-gap);
}
.speed-slider {
  min-width: 48px;
  flex: 1;
  max-width: 144px;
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
  height: var(--control-size);
  min-height: 0;
  padding: 0 10px;
  font-size: 13px;
  font-weight: 550;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid transparent;
  border-radius: 9px;
  margin: 0;
}
.play-options .step,
.play-options .value {
  padding: 0;
  border: none;
  border-radius: 0;
}
.play-options .step {
  width: 32px;
  border-radius: 9px 0 0 9px;
}
.play-options .value + .step {
  border-radius: 0 9px 9px 0;
}
.play-options .value {
  width: 76px;
  font-size: 15px;
  gap: 4px;
  font-variant-numeric: tabular-nums;
  font-weight: 650;
}
.value small {
  font-size: 11px;
  color: var(--muted);
}
.adjust {
  flex: none;
  position: relative;
  gap: 0;
}
.repetition {
  width: 100px;
  gap: 1px;
}
.play-options .repeat {
  flex: 1;
  padding: 0;
  position: relative;
  font-variant-numeric: tabular-nums;
  border-radius: 9px 0 0 9px;
}
.play-options .repeat-config {
  border-radius: 0 9px 9px 0;
  width: 25px;
  padding: 0;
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
.play-options .repeat:hover:has(input:enabled) {
  background: var(--sea);
  color: var(--green);
}
.play-options .repeat.on {
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--green) 20%, transparent);
}
.play-options .repeat:has(input:disabled),
.speed-slider:disabled {
  opacity: 0.52;
}
.repeat input:disabled,
.speed-slider:disabled {
  cursor: default;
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
.controls-pop .split span {
  font-size: 12px;
  color: var(--muted);
}

@container stand (max-width: 1090px) {
  .play-options .step {
    width: 28px;
  }
  .play-options .value {
    width: 70px;
  }
}
@container stand (max-width: 960px) {
  .repetition {
    width: 82px;
  }
  .play-options .repeat {
    gap: 3px;
    font-size: 12px;
  }
}
@container stand (max-width: 905px) {
  .play-options .value {
    width: 62px;
    gap: 2px;
    font-size: 14px;
  }
  .value small {
    font-size: 10px;
  }
}
@container stand (max-width: 810px) {
  .repetition {
    width: 68px;
  }
  .repeat svg {
    display: none;
  }
  .play-options .step {
    width: 23px;
  }
  .speed-slider {
    min-width: 36px;
  }
}
@container stand (max-width: 785px) {
  .play-options .step {
    width: 20px;
  }
  .play-options .value {
    width: 54px;
    font-size: 13px;
  }
  .repetition {
    width: 59px;
  }
  .play-options .repeat-config {
    width: 20px;
  }
}
</style>
