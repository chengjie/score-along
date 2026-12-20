<script setup lang="ts">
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
    log.value = '检查音高，再松手重试。'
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
  log.value = '松开琴键再继续。'
  if (i.value === 8) {
    const score = Math.round(800 / (8 + errors.value))
    const detail = velocityReport(vel.value, pedal.value)
    log.value = '完成八度 · ' + score + ' 分 · ' + detail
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
    <h2>钢琴指法 · C 大调</h2>
    <p>
      拇指到小指依次为 1–5
      指。右手上行在三指后穿拇指，左手在拇指后跨三指。下行反向。先分手，再双手同步。反向练习从中央 C
      向两侧展开，共用起音轻按一次。
    </p>
    <div class="tools">
      <select aria-label="钢琴分手" v-model="hand" @change="i = -1">
        <option>左手</option>
        <option>右手</option>
        <option>双手</option>
        <option>反向双手</option>
      </select>
      <label><input type="checkbox" v-model="reverse" @change="i = -1" />下行</label>
      <button @click="begin">开始指法练习</button>
    </div>
    <div class="strip3">
      <span v-for="(p, j) in plan" :key="j" :class="{ now: i === j }"
        >{{ p.notes.map((n) => label(n)).join(' / ') }}<br />{{ hand !== '右手' ? '左 ' + p.left : '' }}
        {{ hand !== '左手' ? '右 ' + p.right : '' }}</span
      >
    </div>
    <div v-if="step">
      <p v-if="keys.device">
        按下目标后松手。{{ keys.pedal ? '踏板踩下' : '踏板松开' }} · 力度
        {{ keys.down.map((n) => keys.velocity?.[n] ?? '—').join(' / ') }}
      </p>
      <div v-else class="tools">
        <button @click="i = (i + 1) % plan.length">下一个指法</button>
        <span>跟着高亮位置练习，连接 MIDI 键盘后可自动前进。</span>
      </div>
    </div>
    <p role="status">{{ log }}</p>
  </section>
</template>
