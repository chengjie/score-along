<script setup lang="ts">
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
    <h2><Guitar :size="19" />空弦调音</h2>
    <p>选择一根弦并开启麦克风，一次拨响一根弦。上方音准表显示偏差。</p>
    <div class="sources">
      <button
        v-for="(m, i) in GUITAR_TUNINGS[tuning].midi"
        :key="i"
        :aria-pressed="m === target"
        @click="emit('tune', m)"
      >
        {{ 6 - i }} 弦 {{ label(m) }}
      </button>
    </div>
  </section>
  <section class="panel lesson">
    <h2><Grid3x3 :size="19" />和弦图与换把</h2>
    <template v-if="tuning === 'standard'">
      <div class="sources">
        <button v-for="(c, i) in chords" :key="i" :aria-pressed="i === shape" @click="shape = i">
          {{ c.name }}
        </button>
      </div>
      <div class="row">
        <svg
          viewBox="0 0 172 140"
          width="180"
          role="img"
          :aria-label="chords[shape].name + ' 六弦到一弦 ' + chords[shape].frets.join(' ')"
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
          <p>左起 6 弦 · ○ 空弦 · × 不弹<br />按图摆好，手移至第 5 把位再回原位，检查能否准确复位。</p>
        </div>
      </div>
    </template>
    <div v-else>
      <p>和弦图、换把和换和弦练习使用标准调弦。切换后请核对实琴的空弦音。</p>
      <button
        class="link"
        @click="
          tuning = 'standard';
          if (!positions('standard').some((p) => p.midi === target)) emit('tune', 40)
        "
      >
        切回标准调弦
      </button>
    </div>
  </section>
  <FretSkills :tuning="tuning" @tune="emit('tune', $event)" />
</template>
