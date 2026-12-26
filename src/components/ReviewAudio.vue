<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { Play, Square } from '@lucide/vue'
import { getItem, revision } from '../learning/shelf'
import type { PracticeReview } from '../learning/practiceReview'
import { matchesTape, reviewSamples, reviewWindow } from '../learning/reviewAudio'
import type { Step } from '../learning/score'
import { tapeUrl, type Tape } from '../learning/tape'

const props = defineProps<{
  previous: PracticeReview
  current: PracticeReview
  steps: Step[]
  index?: number
}>()
const emit = defineEmits<{ playing: [active: boolean] }>()
const rows = computed(() => [props.previous, props.current])
const span = computed(() => reviewWindow(props.steps, props.previous, props.current, props.index))
const names = ['前次', '本次']
const saved = shallowRef<(Tape | undefined)[]>([])
const playing = ref<number>()
const error = ref('')
const loading = ref(false)
let player: HTMLAudioElement | undefined

function stop() {
  if (!player) return
  const audio = player
  player = undefined
  audio.onended = audio.onerror = null
  audio.pause()
  URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  playing.value = undefined
  emit('playing', false)
}
defineExpose({ stop })
function hidden() {
  if (document.hidden) stop()
}
document.addEventListener('visibilitychange', hidden)
onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', hidden)
  stop()
})
watch(span, () => {
  stop()
  error.value = ''
})
watch(
  [rows, revision],
  async ([reviews], _, onCleanup) => {
    stop()
    error.value = ''
    saved.value = []
    let stale = false
    onCleanup(() => {
      stale = true
    })
    loading.value = true
    try {
      const tapes = await Promise.all(reviews.map((r) => (r.tape ? getItem<Tape>(r.tape) : undefined)))
      if (!stale) saved.value = tapes
    } catch {
      if (!stale) error.value = '暂时无法读取录音库。'
    } finally {
      if (!stale) loading.value = false
    }
  },
  { immediate: true },
)

function available(i: number) {
  return span.value && matchesTape(rows.value[i], saved.value[i], span.value.total)
}
const reason = computed(() => {
  if (error.value) return error.value
  if (!span.value) return '两次录音无法对齐。'
  if (loading.value) return '读取录音中…'
  if (!rows.value.some((r) => r.tape)) return '两次都未保存完整录音。保存评分时可另存录音供回听。'
  const missing = names.filter((_, i) => !available(i))
  if (missing.length) return missing.join('和') + '没有可用的对应录音。'
  return ''
})

async function play(i: number) {
  const same = playing.value === i
  stop()
  if (same) return
  const tape = saved.value[i]
  const range = span.value
  if (!range || !matchesTape(rows.value[i], tape, range.total)) {
    error.value = names[i] + '录音已失效。'
    return
  }
  const audio = (player = new Audio())
  const fail = () => {
    if (player !== audio) return
    stop()
    error.value = '录音无法播放，请检查音频输出。'
  }
  try {
    error.value = ''
    audio.src = tapeUrl(reviewSamples(tape, range))
    audio.onended = stop
    audio.onerror = fail
    playing.value = i
    emit('playing', true)
    await audio.play()
  } catch {
    fail()
  }
}
</script>

<template>
  <div class="review-audio" role="group" aria-label="对照回听">
    <div v-if="available(0) || available(1)" class="takes">
      <button
        v-for="(name, i) in names"
        :key="name"
        :disabled="!available(i)"
        :aria-pressed="playing === i"
        :aria-label="(playing === i ? '停止' : '听') + name + '录音'"
        @click="play(i)"
      >
        <Square v-if="playing === i" :size="14" /><Play v-else :size="14" />
        {{ playing === i ? '停止' : '听' }}{{ name }}
      </button>
    </div>
    <small>{{
      reason ||
      (index === undefined
        ? '按同一速度回听完整选段。'
        : '两次都从同一拍位听第 ' + (index + 1) + ' 音附近。')
    }}</small>
  </div>
</template>

<style scoped>
.review-audio {
  margin-block: 8px;
}
.takes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin-bottom: 5px;
}
.review-audio button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 32px;
  padding: 5px;
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
}
.review-audio button:enabled:hover,
.review-audio button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
.review-audio small {
  display: block;
  line-height: 1.5;
  color: var(--muted);
  font-size: 12px;
}
</style>
