<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { ref } from 'vue'
import { Guitar, Grid3x3 } from '@lucide/vue'
import FretSkills from './FretSkills.vue'
import { positions, chords, type Tuning } from '../learning/instruments'
import { GUITAR_TUNINGS } from '../utils/guitarTunings'
import { label } from '../music'
defineProps<{ target: number }>()
const tuning = defineModel<Tuning>('tuning', { required: true })
const emit = defineEmits<{ tune: [note: number] }>()
const shape = ref(0)
</script>
<template>
  <section class="panel lesson" id="special">
    <h2><Guitar :size="19" />{{ tr('guitarLab.openStringTuning') }}</h2>
    <p>{{ tr('guitarLab.chooseAStringAndTurnOn') }}</p>
    <div class="sources">
      <button
        v-for="(m, i) in GUITAR_TUNINGS[tuning].midi"
        :key="i"
        :aria-pressed="m === target"
        @click="emit('tune', m)"
      >
        {{ tr('guitarLab.string', { v0: 6 - i, v1: label(m) }) }}
      </button>
    </div>
  </section>
  <section class="panel lesson">
    <h2><Grid3x3 :size="19" />{{ tr('guitarLab.chordDiagramsAndShifts') }}</h2>
    <template v-if="tuning === 'standard'">
      <div class="sources">
        <button v-for="(c, i) in chords" :key="i" :aria-pressed="i === shape" @click="shape = i">
          {{ uiLabel(c.name) }}
        </button>
      </div>
      <div class="row">
        <svg
          viewBox="0 0 172 140"
          width="180"
          role="img"
          :aria-label="
            uiLabel(chords[shape].name) + tr('guitarLab.strings6To1') + chords[shape].frets.join(' ')
          "
        >
          <path
            v-for="i in 5"
            :key="i"
            :d="'M26 ' + (3 + i * 25) + 'h120'"
            stroke="var(--muted)"
            :stroke-width="i === 1 ? 4 : 1"
          />
          <g
            v-for="(f, i) in chords[shape].frets"
            :key="i"
            :transform="'translate(' + (26 + i * 24) + ' 0)'"
          >
            <path d="M0 28V128" stroke="var(--muted)" />
            <circle v-if="f > 0" :cy="15 + 25 * f" r="8" fill="var(--green)" />
            <text v-else fill="var(--ink)" y="18" text-anchor="middle">{{ f === 0 ? '○' : '×' }}</text>
          </g>
        </svg>
        <div>
          <p>
            {{ tr('guitarLab.string6OnTheLeftOpen') }}<br />{{
              tr('guitarLab.formTheChordShownMoveTo')
            }}
          </p>
        </div>
      </div>
    </template>
    <div v-else>
      <p>{{ tr('guitarLab.chordDiagramsShiftsAndChordChanges') }}</p>
      <button
        class="link"
        @click="
          tuning = 'standard';
          if (!positions('standard').some((p) => p.midi === target)) emit('tune', 40)
        "
      >
        {{ tr('guitarLab.restoreStandardTuning') }}
      </button>
    </div>
  </section>
  <FretSkills :tuning="tuning" @tune="emit('tune', $event)" />
</template>
