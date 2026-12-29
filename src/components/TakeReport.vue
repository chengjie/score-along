<script setup lang="ts">
import { tr, locale } from '../i18n'
import { computed, ref, shallowRef, watch, onBeforeUnmount } from 'vue'
import { Headphones } from '@lucide/vue'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { review } from '../learning/review'
import type { Tape } from '../learning/tape'
import type { Sheet } from '../learning/scoreFiles'
import PerformanceComment from './PerformanceComment.vue'

const props = defineProps<{
  t: Tape
  sheet: Sheet
  tapes: Tape[]
  left: number
  a4: number
  tolerance: number
}>()
const emit = defineEmits<{ seek: [l: number, r: number] }>()
const id = ref(''),
  msg = ref(''),
  busy = ref(false)
const report = shallowRef<ReturnType<typeof review>>(),
  prior = shallowRef<ReturnType<typeof review>>()
const matches = computed(() =>
  props.tapes.filter((t) => t.id !== props.t.id && t.sheet === props.sheet.id),
)
const second = computed(() => matches.value.find((t) => t.id === id.value))
const comparable = computed(
  () =>
    second.value?.bpm === props.t.bpm &&
    (second.value.harmonicaShift ?? 0) === (props.t.harmonicaShift ?? 0) &&
    report.value?.notes.length === prior.value?.notes.length &&
    !report.value?.commentary.check &&
    !prior.value?.commentary.check,
)
let generation = 0
function reset() {
  generation++
  report.value = prior.value = undefined
  busy.value = false
  msg.value = ''
}
watch(
  [
    () => props.t.id,
    () => props.t.audio,
    () => props.t.title,
    () => props.t.note,
    () => props.t.bpm,
    () => props.t.start,
    () => props.t.harmonicaShift,
    () => props.sheet.id,
    () => props.left,
    () => props.a4,
    () => props.tolerance,
    second,
  ],
  reset,
  { flush: 'sync' },
)
onBeforeUnmount(reset)

async function run() {
  reset()
  const ticket = generation
  busy.value = true
  await new Promise((r) => setTimeout(r, 20))
  if (ticket !== generation) return
  try {
    report.value = review(props.t, props.sheet, props.a4, props.tolerance, props.left)
    if (second.value)
      prior.value = review(second.value, props.sheet, props.a4, props.tolerance, props.left)
  } catch (e) {
    msg.value =
      (report.value ? tr('takeReport.couldnTAnalyzeTheComparisonRecording') : '') +
      (e instanceof Error ? e.message : String(e))
  } finally {
    busy.value = false
  }
}
async function save() {
  const ticket = generation
  if (!report.value) return
  const source =
    tr('takeReport.currentRecording') +
    report.value.text +
    (prior.value ? tr('takeReport.comparisonRecording') + prior.value.text : '')
  try {
    if (isTauri()) {
      const file = await invoke('save_document', { source, report: true })
      if (ticket === generation) msg.value = tr('takeReport.exported') + file
    } else {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([source]))
      a.download = 'ScoreAlong-Review.txt'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
  } catch {
    if (ticket === generation) msg.value = tr('takeReport.couldnTExportReport')
  }
}
</script>
<template>
  <section class="take-review" :aria-label="tr('takeReport.recordingFeedback')">
    <div class="tools">
      <h3>{{ tr('performanceComment.performanceFeedback') }}</h3>
      <select
        v-if="matches.length"
        v-model="id"
        :aria-label="tr('takeReport.compareTakesOfTheSamePiece')"
      >
        <option value="">{{ tr('takeReport.thisTakeOnly') }}</option>
        <option v-for="v in matches" :value="v.id" :key="v.id">
          {{ v.title }} · {{ new Date(v.time).toLocaleString(locale) }}
        </option>
      </select>
      <button class="primary" @click="run" :disabled="busy">
        {{ busy ? tr('takeReport.analyzing') : tr('takeReport.analyzeTake') }}
      </button>
      <button v-if="report" @click="save">{{ tr('takeReport.exportReport') }}</button>
    </div>
    <small>{{
      tr('takeReport.analysisUsesCompleteSingleNotesAt', {
        v0: second ? tr('takeReport.bothTakesShouldStartAtThe') : '',
      })
    }}</small>
    <p v-if="msg" role="status">{{ msg }}</p>
    <template v-for="(r, i) in [report, prior]" :key="i">
      <div v-if="r" class="review-body">
        <b
          >{{ i ? tr('takeReport.comparisonRecording2') : tr('takeReport.currentRecording2') }} ·
          {{ r.summary[0] }}</b
        >
        <PerformanceComment :commentary="r.commentary">
          <button
            v-if="!i"
            class="listen"
            :title="tr('takeReport.loopThisTakeAloneAtThe')"
            @click="emit('seek', r.excerpt.from, r.excerpt.to)"
          >
            <Headphones :size="15" />{{
              r.commentary.focus ? tr('takeReport.playFeedbackClip') : tr('takeReport.playAnalyzedClip')
            }}
            <span>{{
              tr('takeReport.s', { v0: r.excerpt.from.toFixed(2), v1: r.excerpt.to.toFixed(2) })
            }}</span>
          </button>
        </PerformanceComment>
        <details>
          <summary>
            {{
              r.commentary.check
                ? tr('takeReport.viewSyncDetails')
                : tr('takeReport.viewAnalysisDetails') + r.score + tr('practiceHistory.pts2')
            }}
          </summary>
          <p v-for="s in r.summary.slice(1)" :key="s">{{ s }}</p>
          <small>{{ tr('takeReport.positiveValuesIndicateALateAttack') }}</small>
          <div v-if="!i && !r.commentary.check && r.errors.length" class="tools errors">
            <button v-for="e in r.errors" :key="e.detail" @click="emit('seek', e.from, e.to)">
              {{ e.detail }}
            </button>
          </div>
        </details>
      </div>
    </template>
    <p v-if="prior && report">
      <template v-if="comparable">{{
        tr('takeReport.scoreDifferenceBetweenTakesPoints', { v0: report.score - prior.score })
      }}</template>
      <template v-else>{{ tr('takeReport.scoresAreComparedOnlyWhenBoth') }}</template>
    </p>
  </section>
</template>
<style scoped>
.take-review {
  margin: 18px 0;
  padding: 6px 0 14px;
  border-block: 1px solid var(--line);
}
.take-review h3 {
  margin: 0 auto 0 0;
  font-size: 16px;
}
.take-review select {
  max-width: min(280px, 100%);
}
.take-review small {
  line-height: 1.5;
}
.review-body {
  margin-top: 16px;
  font-size: 14px;
}
.review-body > b {
  display: block;
  margin-bottom: 8px;
}
.take-review .listen {
  justify-self: start;
  gap: 7px;
  flex-wrap: wrap;
  font-size: 13px;
}
.listen span {
  font-variant-numeric: tabular-nums;
  color: var(--muted);
}
.errors {
  overflow: auto;
  max-height: 160px;
}
</style>
