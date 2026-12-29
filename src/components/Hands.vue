<script setup lang="ts">
import { tr } from '../i18n'
import { computed, ref, watch } from 'vue'
import { hands, velocityReport } from '../learning/hands'
import { label } from '../music'
const props = defineProps<{
  keys: {
    down: number[]
    held: number[]
    device: number
    pedal: boolean
    velocity?: Record<number, number>
  }
}>()
const hand = ref('右手'),
  reverse = ref(false),
  i = ref(-1),
  errors = ref(0),
  log = ref(''),
  vel = ref<number[]>([]),
  pedal = ref(0)
const plan = computed(() => hands(hand.value, reverse.value)),
  step = computed(() => plan.value[i.value])
let release = false,
  miss = false
function begin() {
  i.value = 0
  errors.value = pedal.value = 0
  log.value = ''
  vel.value = []
  release = miss = false
}
function play(down: number[]) {
  if (!step.value) return
  if (!down.length) {
    release = miss = false
    return
  }
  if (release) return
  const expected = [...new Set(step.value.notes)]
  if (down.some((n) => !expected.includes(n))) {
    if (!miss) errors.value++
    miss = true
    log.value = tr('hands.checkYourPitchReleaseTheKey')
    return
  }
  if (expected.some((n) => !down.includes(n))) return
  {
    for (const n of down) {
      const v = props.keys.velocity?.[n]
      if (v) vel.value.push(v)
    }
    if (props.keys.pedal || props.keys.held.length) pedal.value++
  }
  release = true
  i.value++
  log.value = tr('hands.releaseTheKeysToContinue')
  if (i.value === 8) {
    const score = Math.round(800 / (8 + errors.value))
    const detail = velocityReport(vel.value, pedal.value)
    log.value = tr('hands.octaveComplete') + score + tr('hands.pts') + detail
  }
}
watch(
  () => props.keys.device,
  () => {
    i.value = -1
    log.value = ''
  },
)
watch(
  () => props.keys,
  (k) => {
    if (k.device) play(k.down)
  },
)
</script>
<template>
  <section class="lab panel hands">
    <h2>{{ tr('hands.pianoFingeringCMajor') }}</h2>
    <p>{{ tr('hands.fingersAreNumbered15From') }}</p>
    <div class="tools">
      <select :aria-label="tr('hands.pianoHands')" v-model="hand" @change="i = -1">
        <option value="左手">{{ tr('hands.leftHand') }}</option>
        <option value="右手">{{ tr('hands.rightHand') }}</option>
        <option value="双手">{{ tr('hands.bothHands') }}</option>
        <option value="反向双手">{{ tr('hands.contraryMotion') }}</option>
      </select>
      <label
        ><input type="checkbox" v-model="reverse" @change="i = -1" />{{ tr('hands.descending') }}</label
      >
      <button @click="begin">{{ tr('hands.startFingeringPractice') }}</button>
    </div>
    <div class="strip3">
      <span v-for="(p, j) in plan" :key="j" :class="{ now: i === j }"
        >{{ p.notes.map((n) => label(n)).join(' / ') }}<br />{{
          hand !== '右手' ? tr('hands.l') + p.left : ''
        }}
        {{ hand !== '左手' ? tr('hands.r') + p.right : '' }}</span
      >
    </div>
    <div v-if="step">
      <p v-if="keys.device">
        {{
          tr('hands.playTheTargetAndReleaseVelocity', {
            v0: keys.pedal ? tr('hands.pedalDown') : tr('hands.pedalUp'),
            v1: keys.down.map((n) => keys.velocity?.[n] ?? '—').join(' / '),
          })
        }}
      </p>
      <div v-else class="tools">
        <button @click="i = (i + 1) % plan.length">{{ tr('hands.nextFingering') }}</button>
        <span>{{ tr('hands.followTheHighlightsConnectAMidi') }}</span>
      </div>
    </div>
    <p role="status">{{ log }}</p>
  </section>
</template>
