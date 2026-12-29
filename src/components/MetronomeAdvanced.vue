<script setup lang="ts">
import { tr } from '../i18n'
import { AudioLines, Timer, TrendingUp, VolumeX } from '@lucide/vue'
import type { MetronomeSettings } from '../learning/metronome'

const settings = defineModel<MetronomeSettings>({ required: true })
defineProps<{ labels: string[] }>()
type Field = 'everyBars' | 'increment' | 'target' | 'soundBars' | 'silentBars' | 'minutes'
function setNumber(event: Event, key: Field) {
  const input = event.target as HTMLInputElement
  const n = input.valueAsNumber
  if (Number.isFinite(n))
    settings.value[key] = Math.max(+input.min, Math.min(+input.max, Math.round(n)))
  input.value = String(settings.value[key])
}
</script>

<template>
  <section class="advanced" :aria-label="tr('metronomeAdvanced.advancedPractice')">
    <div>
      <h3>
        <AudioLines />{{ tr('metronomeAdvanced.subdivideEachBeat')
        }}<small>{{ tr('metronomeAdvanced.clickToCycle') }}</small>
      </h3>
      <div class="patterns">
        <button
          v-for="(count, i) in settings.divisions"
          :key="i"
          :aria-label="tr('metronomeBeats.divisionAt', { n: i + 1, value: labels[count - 1] })"
          :title="labels[count - 1] + tr('metronomeAdvanced.clickToChangeTo') + labels[count % 4]"
          @click="settings.divisions[i] = (count % 4) + 1"
        >
          <svg width="38" height="32" viewBox="0 0 42 35" aria-hidden="true">
            <g :transform="'translate(' + (21 - (count - 1) * 5) + ' 0)'">
              <g v-for="n in count" :key="n" :transform="'translate(' + (n - 1) * 10 + ' 0)'">
                <ellipse
                  cx="-1"
                  cy="28"
                  rx="4.4"
                  ry="3.1"
                  transform="rotate(-22 -1 28)"
                  fill="currentColor"
                />
                <path d="M2.6 27V11" stroke="currentColor" stroke-width="1.5" />
              </g>
              <path
                v-if="count === 1 && settings.meter === '6/8'"
                d="M1.85 11q11 6 5 13q2-6-5-8"
                fill="currentColor"
              />
              <template v-else-if="count > 1">
                <rect
                  v-for="beam in (count === 4 ? 2 : 1) + (settings.meter === '6/8' ? 1 : 0)"
                  :key="beam"
                  x="1.85"
                  :y="11 + (beam - 1) * 4.3"
                  :width="(count - 1) * 10 + 1.5"
                  height="2.7"
                  fill="currentColor"
                />
                <text
                  v-if="count === 3"
                  x="12"
                  y="9"
                  fill="currentColor"
                  font-size="10"
                  text-anchor="middle"
                >
                  3
                </text>
              </template>
            </g>
          </svg>
          {{ tr('metronomeAdvanced.beat', { v0: i + 1 }) }}
        </button>
      </div>
    </div>
    <div>
      <label
        ><TrendingUp />{{ tr('metronomeAdvanced.gradualSpeedup')
        }}<input
          type="checkbox"
          v-model="settings.ramp"
          :aria-label="tr('metronomeAdvanced.gradualSpeedup')"
      /></label>
      <fieldset :disabled="!settings.ramp">
        {{ tr('metronomeAdvanced.every') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.barsBetweenTempoIncreases')"
          min="1"
          max="32"
          :value="settings.everyBars"
          @change="setNumber($event, 'everyBars')"
        />
        {{ tr('metronomeAdvanced.barsAdd') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.bpmPerStep')"
          min="1"
          max="20"
          :value="settings.increment"
          @change="setNumber($event, 'increment')"
        />
        {{ tr('metronomeAdvanced.bpmUpTo') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.targetBpm')"
          min="30"
          max="200"
          :value="settings.target"
          @change="setNumber($event, 'target')"
        />
      </fieldset>
      <p v-if="settings.ramp && settings.target <= settings.bpm">
        {{ tr('metronomeAdvanced.toSpeedUpSetTheTarget') }}
      </p>
    </div>
    <div>
      <label
        ><VolumeX />{{ tr('metronomeAdvanced.silentIntervals')
        }}<input
          type="checkbox"
          v-model="settings.gaps"
          :aria-label="tr('metronomeAdvanced.silentIntervals')"
      /></label>
      <fieldset :disabled="!settings.gaps">
        {{ tr('metronomeAdvanced.play') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.audibleBars')"
          min="1"
          max="32"
          :value="settings.soundBars"
          @change="setNumber($event, 'soundBars')"
        />
        {{ tr('metronomeAdvanced.barsMute') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.silentBars')"
          min="1"
          max="32"
          :value="settings.silentBars"
          @change="setNumber($event, 'silentBars')"
        />
        {{ tr('common.bars') }}
      </fieldset>
    </div>
    <div>
      <label
        ><Timer />{{ tr('metronomeAdvanced.practiceTimer')
        }}<input
          type="checkbox"
          v-model="settings.timer"
          :aria-label="tr('metronomeAdvanced.practiceTimer')"
      /></label>
      <fieldset :disabled="!settings.timer">
        {{ tr('composer.practice') }}
        <input
          type="number"
          :aria-label="tr('metronomeAdvanced.timerInMinutes')"
          min="1"
          max="120"
          :value="settings.minutes"
          @change="setNumber($event, 'minutes')"
        />
        {{ tr('metronomeAdvanced.minUntilStop') }}
      </fieldset>
    </div>
  </section>
</template>

<style scoped>
.advanced {
  padding: 26px 24px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  border-left: 1px solid var(--line);
  background: color-mix(in srgb, var(--panel) 62%, var(--desk));
}
.advanced > div + div {
  border-top: 1px solid var(--line);
  padding-top: 18px;
  margin-top: 14px;
}
h3,
label,
fieldset {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
h3 svg,
label svg {
  width: 17px;
  height: 17px;
  color: var(--green);
}
small {
  margin-left: auto;
  font-weight: 400;
  font-size: 12px;
}
.patterns {
  display: flex;
  gap: 5px;
  margin-top: 14px;
}
.patterns button {
  display: grid;
  justify-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  font-size: 12px;
  background: var(--surface);
  border-radius: 8px;
  padding: 4px 0 8px;
  color: var(--muted);
}
.patterns svg {
  color: var(--green);
}
.patterns button:hover {
  background: var(--sea);
  color: var(--green);
}
label {
  cursor: pointer;
}
input[type='checkbox'] {
  appearance: none;
  width: 32px;
  height: 19px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--muted) 48%, var(--panel));
  margin: 0 0 0 auto;
  cursor: pointer;
  padding: 3px;
}
input[type='checkbox']::before {
  content: '';
  display: block;
  width: 13px;
  height: 13px;
  background: white;
  border-radius: 50%;
}
input[type='checkbox']:checked {
  background: var(--green);
}
input[type='checkbox']:checked::before {
  transform: translateX(13px);
  background: var(--metro-on);
}
fieldset {
  margin: 12px 0 0;
  border: none;
  padding: 0;
  color: var(--muted);
  font-weight: 450;
  gap: 6px;
  font-size: 13px;
}
fieldset[disabled] {
  opacity: 0.72;
}
fieldset input {
  width: 46px;
  height: 30px;
  text-align: center;
  background: var(--surface);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 6px;
  font: inherit;
  font-variant-numeric: tabular-nums;
  appearance: textfield;
}
input::-webkit-inner-spin-button,
input::-webkit-outer-spin-button {
  appearance: none;
  margin: 0;
}
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
p {
  font-size: 12px;
  color: var(--green);
  margin-top: 6px;
}
@media (max-width: 830px) {
  .advanced {
    border-left: none;
    border-top: 1px solid var(--line);
  }
  fieldset {
    flex-wrap: wrap;
  }
}
</style>
