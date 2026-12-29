<script setup lang="ts">
import { tr } from '../i18n'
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
const names = computed(() => [tr('practiceHistory.previous'), tr('practiceHistory.current2')])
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
      if (!stale) error.value = tr('reviewAudio.recordingsAreTemporarilyUnavailable')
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
  if (!span.value) return tr('reviewAudio.couldnTAlignTheTwoTakes')
  if (loading.value) return tr('reviewAudio.loadingRecording')
  if (!rows.value.some((r) => r.tape)) return tr('reviewAudio.neitherTakeHasAFullRecording')
  const missing = names.value.filter((_, i) => !available(i))
  if (missing.length)
    return missing.join(tr('reviewAudio.and')) + tr('reviewAudio.noMatchingRecordingAvailable')
  return ''
})

async function play(i: number) {
  const same = playing.value === i
  stop()
  if (same) return
  const tape = saved.value[i]
  const range = span.value
  if (!range || !matchesTape(rows.value[i], tape, range.total)) {
    error.value = names.value[i] + tr('reviewAudio.recordingUnavailable')
    return
  }
  const audio = (player = new Audio())
  const fail = () => {
    if (player !== audio) return
    stop()
    error.value = tr('reviewAudio.couldnTPlayTheRecordingCheck')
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
  <div class="review-audio" role="group" :aria-label="tr('reviewAudio.compareAudio')">
    <div v-if="available(0) || available(1)" class="takes">
      <button
        v-for="(name, i) in names"
        :key="name"
        :disabled="!available(i)"
        :aria-pressed="playing === i"
        :aria-label="
          (playing === i ? tr('common.stop') : tr('reviewAudio.listen')) + name + tr('common.recording')
        "
        @click="play(i)"
      >
        <Square v-if="playing === i" :size="14" /><Play v-else :size="14" />
        {{ playing === i ? tr('common.stop') : tr('reviewAudio.listen') }}{{ name }}
      </button>
    </div>
    <small>{{
      reason ||
      (index === undefined
        ? tr('reviewAudio.playTheFullSelectionAtThe')
        : tr('reviewAudio.playBothTakesFromTheSame') + (index + 1) + tr('reviewAudio.symbol'))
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
