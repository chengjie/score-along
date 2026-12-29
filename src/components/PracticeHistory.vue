<script setup lang="ts">
import { tr, uiLabel, locale } from '../i18n'
import { computed, onMounted, ref, watch } from 'vue'
import { Check, ChevronRight, History, Trash2 } from '@lucide/vue'
import type { ReviewBook } from '../learning/usePracticeHistory'
import type { PracticeReview } from '../learning/practiceReview'
import type { Step } from '../learning/score'
import { noteRangeLabel, type ScoreInstrument } from '../learning/scoreGuide'
import {
  compareReviews,
  harmonicaDifference,
  mismatch,
  reliable,
  weakSpots,
} from '../learning/reviewAnalysis'
import { scoreMeter } from '../learning/scoreMeter'
import { issueList, noteAdvice, noteComparison, scoreFeedback } from '../learning/scoreFeedback'
import { vocalLabel } from '../learning/vocalShift'
import { harmonicaShiftLabel } from '../learning/harmonicaShift'
import { targetName, targetShift } from '../learning/follow'
import ReviewAudio from './ReviewAudio.vue'

const props = defineProps<{
  book: ReviewBook
  steps: Step[]
  instrument: ScoreInstrument
  topD: boolean
  shift: number
  freeOctave: boolean
  index?: number
}>()
const emit = defineEmits<{
  playing: [value: boolean]
  pick: [index: number, title: string, detail: string, bpm: number]
  clear: []
  storeSheet: []
}>()
const instruments = computed(() => ({
  harmonica: tr('common.harmonica'),
  voice: tr('common.voice'),
  piano: tr('common.piano'),
  guitar: tr('common.guitar'),
}))
const dimensions = computed(
  () =>
    [
      ['pitch', tr('practiceHistory.pitch')],
      ['timing', tr('practiceHistory.onset')],
      ['duration', tr('practiceHistory.duration')],
      ['missed', tr('practiceHistory.missed')],
      ['extra', tr('practiceHistory.extra')],
    ] as const,
)
const audio = ref<InstanceType<typeof ReviewAudio>>()
function stop() {
  audio.value?.stop()
}
onMounted(() => {
  void props.book.open()
})
const mode = ref<'compare' | 'long'>('compare')
const chosen = ref('')
const baseline = ref('')
const manage = ref(false)
const deleting = ref<'one' | 'all'>()
const limit = ref(6)
const grid = computed(() => scoreMeter(props.steps, 0, props.steps.length - 1))
const when = (t: number) =>
  new Date(t).toLocaleString(locale.value, {
    year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
function where(index: number) {
  const s = props.steps[index]
  return tr('scoreJudge.barBeat', {
    v0: s.bar,
    v1: grid.value.at(s.start - grid.value.start).beat,
    v2: uiLabel(targetName(s, selected.value ?? {})),
  })
}
const rows = computed(() => {
  const { saved, live, recorded } = props.book
  return live && !recorded ? [live, ...saved] : saved
})
const selected = computed(() => {
  const matches = rows.value.filter(
    (r) => r.version === props.book.version && r.instrument === props.instrument,
  )
  return (
    rows.value.find((r) => r.id === chosen.value) ??
    props.book.live ??
    matches.find((r) => r.instrument !== 'harmonica' || targetShift(r) === props.shift) ??
    matches[0] ??
    rows.value[0]
  )
})
const older = computed(() => {
  const a = selected.value
  return a ? rows.value.filter((r) => r.id !== a.id && r.time <= a.time) : []
})
const previous = computed(() => {
  const a = selected.value
  if (!a) return
  return (
    older.value.find((r) => r.id === baseline.value) ??
    older.value.find((r) => !mismatch(r, a)) ??
    older.value[0]
  )
})
const invalid = computed(() => {
  const r = selected.value
  if (!r) return ''
  if (r.version !== props.book.version) return tr('practiceHistory.thisResultBelongsToAnotherScore')
  if (!reliable(props.steps, r)) return tr('practiceHistory.thisResultNeedsReviewAndIs')
  return ''
})
const playbackWarning = computed(() => {
  const r = selected.value
  if (!r) return ''
  if (r.instrument !== props.instrument)
    return (
      tr('practiceHistory.switchThePracticeInstrumentTo') +
      instruments.value[r.instrument] +
      tr('practiceHistory.toPractice')
    )
  if (r.instrument === 'harmonica') {
    if (r.topD !== props.topD) return tr('practiceHistory.theLastHarmonicaHoleDiffersFrom')
    const difference = harmonicaDifference(r.harmonicaShift, props.shift)
    if (difference)
      return (
        tr('practiceHistory.current') + difference + tr('practiceHistory.differsFromTheSavedSettingYou')
      )
  }
  if (
    r.instrument === 'voice' &&
    ((r.register === 'free') !== props.freeOctave || targetShift(r) !== props.shift)
  )
    return tr('practiceHistory.restoreTheSavedVocalRangeAnd')
  return ''
})
const display = computed(() =>
  mode.value === 'compare' && selected.value && !invalid.value && !playbackWarning.value
    ? scoreFeedback(selected.value.notes)
    : undefined,
)
defineExpose({ stop, point, display })
const difference = computed(() => {
  const a = selected.value,
    b = previous.value
  if (mode.value !== 'compare' || !a || !b || invalid.value) return
  return compareReviews(props.steps, b, a)
})
const analysis = computed(() => {
  const a = selected.value
  if (mode.value !== 'long' || !a || invalid.value) return
  const matches = props.book.saved.filter((r) => !mismatch(a, r))
  return weakSpots(props.steps, matches, Date.now())
})
function label(r: PracticeReview) {
  const temp = r.id === props.book.live?.id && !props.book.recorded
  return (
    (temp ? tr('practiceHistory.unsaved') : '') +
    when(r.time) +
    ' · ' +
    r.score +
    tr('practiceHistory.pts') +
    r.bpm +
    ' BPM · ' +
    instruments.value[r.instrument] +
    (r.instrument === 'harmonica' ? ' · ' + harmonicaShiftLabel(r.harmonicaShift) : '') +
    ' · ' +
    noteRangeLabel(r.left, r.right)
  )
}
function info(r: PracticeReview) {
  const config =
    r.instrument === 'voice'
      ? vocalLabel(r)
      : r.instrument === 'harmonica'
        ? harmonicaShiftLabel(r.harmonicaShift) +
          tr('practiceHistory.lastHoleSlideInDraw') +
          (r.topD ? 'D7' : 'C7')
        : ''
  return [
    instruments.value[r.instrument],
    r.mode === '智能提速' ? tr('common.speedTraining') : tr('common.playAlong'),
    config,
    'A4 ' + r.a4 + ' Hz',
    '±' + r.tolerance + tr('practiceHistory.cents'),
  ]
    .filter(Boolean)
    .join(' · ')
}
function issues(values: string[]) {
  return values.length ? issueList(values) : tr('practiceHistory.onTarget')
}
function point(i: number, title = tr('practiceHistory.compareThisNote'), tip?: string) {
  const a = selected.value
  if (!a || invalid.value || playbackWarning.value || i < a.left || i > a.right) return
  const n = a.notes[i - a.left]
  emit('pick', i, title, tip ?? (n.issues.length ? noteAdvice(n) : where(i)), a.bpm)
}
function detail(row: PracticeReview, index: number) {
  const n = row.notes[index - row.left]
  return noteComparison(props.steps, n, row.bpm, row.right, row.left) || issues(n.issues)
}
const focus = computed(() =>
  props.index !== undefined &&
  selected.value &&
  props.index >= selected.value.left &&
  props.index <= selected.value.right
    ? props.index
    : undefined,
)
function clearTarget() {
  stop()
  emit('clear')
  limit.value = 6
  deleting.value = undefined
}
watch([mode, () => selected.value?.id], () => {
  baseline.value = ''
  clearTarget()
})
watch(() => previous.value?.id, clearTarget)
watch(() => [props.instrument, props.topD, props.shift, props.freeOctave], clearTarget)
async function remove() {
  const all = deleting.value === 'all'
  const id = selected.value?.id
  if (!all && !id) return
  stop()
  if (await props.book.erase(all ? undefined : id)) {
    clearTarget()
    chosen.value = baseline.value = ''
    manage.value = false
  }
}
</script>
<template>
  <section class="history" :aria-label="tr('practiceHistory.practiceReview')">
    <div class="row top">
      <strong
        ><History :size="15" />{{
          tr('practiceHistory.attemptsSavedForThisPiece', { v0: book.saved.length })
        }}</strong
      >
      <button
        v-if="book.saved.length"
        class="text"
        :aria-expanded="manage"
        @click="
          manage = !manage;
          deleting = undefined
        "
      >
        {{ manage ? tr('common.collapse') : tr('practiceHistory.manageHistory') }}
      </button>
    </div>
    <div class="row save-line" v-if="book.canStore">
      <label
        ><input
          type="checkbox"
          :checked="book.enabled"
          :disabled="book.busy"
          @change="book.toggle(($event.target as HTMLInputElement).checked)"
        />{{ tr('practiceHistory.autoSaveResultsForThisPiece') }}</label
      >
      <button
        class="text"
        v-if="book.latest && !book.recorded"
        :disabled="book.busy"
        @click="book.save()"
      >
        {{ tr('practiceHistory.saveThisResult') }}
      </button>
    </div>
    <button v-else class="store" @click="emit('storeSheet')">
      {{ tr('practiceHistory.saveTheScoreBeforeSavingResults') }}
    </button>
    <p v-if="book.error" role="alert">{{ book.error }}</p>
    <p v-if="book.enabled || !rows.length || manage">
      {{
        tr('practiceHistory.recordingsMustBeSavedSeparatelyBoth', {
          v0: book.enabled
            ? tr('practiceHistory.validResultsWillBeSavedAutomatically')
            : tr('practiceHistory.onlyResultsYouSaveManuallyWill'),
        })
      }}
    </p>
    <div v-if="manage" class="manage">
      <p>{{ tr('practiceHistory.includesAllVersionsAndInstrumentsFor') }}</p>
      <div v-if="!deleting" class="row">
        <button
          v-if="selected && book.saved.some((r) => r.id === selected?.id)"
          @click="deleting = 'one'"
        >
          <Trash2 :size="14" />{{ tr('practiceHistory.deleteSelectedResult') }}
        </button>
        <button @click="deleting = 'all'">
          {{ tr('practiceHistory.clearAllResultsForThisPiece') }}
        </button>
      </div>
      <template v-else>
        <p role="alert">
          {{
            deleting === 'all'
              ? tr('practiceHistory.clearAll') +
                book.saved.length +
                tr('practiceHistory.resultsForThisPiece')
              : tr('practiceHistory.deleteTheResultFrom') +
                when(selected!.time) +
                tr('practiceHistory.forThisPiece')
          }}
        </p>
        <div class="row">
          <button @click="deleting = undefined">{{ tr('common.cancel') }}</button>
          <button @click="remove" :disabled="book.busy">
            {{ tr('captureStudio.confirmDeletion') }}
          </button>
        </div>
      </template>
    </div>
    <div class="history-tabs">
      <button :aria-pressed="mode === 'compare'" @click="mode = 'compare'">
        {{ tr('practiceHistory.compareAttempts') }}
      </button>
      <button :aria-pressed="mode === 'long'" @click="mode = 'long'">
        {{ tr('practiceHistory.recurringIssues') }}
      </button>
    </div>
    <template v-if="selected">
      <label class="choice"
        ><span>{{
          mode === 'compare' ? tr('practiceHistory.current2') : tr('practiceHistory.reference')
        }}</span>
        <select
          :aria-label="tr('practiceHistory.chooseCurrentResult')"
          :title="label(selected)"
          :value="selected.id"
          @change="chosen = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="r in rows" :key="r.id" :value="r.id">{{ label(r) }}</option>
        </select>
      </label>
      <label v-if="mode === 'compare' && previous" class="choice"
        ><span>{{ tr('practiceHistory.previous') }}</span>
        <select
          :aria-label="tr('practiceHistory.choosePreviousResult')"
          :title="label(previous)"
          :value="previous.id"
          @change="baseline = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="r in older" :key="r.id" :value="r.id">
            {{ mismatch(r, selected) ? '[' + mismatch(r, selected) + '] ' : '' }}{{ label(r) }}
          </option>
        </select>
      </label>
      <p class="condition">
        {{
          tr('practiceHistory.bpmNotes', {
            v0: info(selected),
            v1: selected.bpm,
            v2: selected.left + 1,
            v3: selected.right + 1,
          })
        }}
      </p>
      <p v-if="invalid" role="status">{{ invalid }}</p>
      <template v-else>
        <p v-if="playbackWarning" role="status">{{ playbackWarning }}</p>
        <template v-if="mode === 'compare'">
          <div
            v-if="previous && difference"
            role="group"
            :aria-label="tr('practiceHistory.compareAttempts')"
          >
            <div class="comparison">
              <div><small>{{ tr('practiceHistory.previous') }}</small><b>{{ previous.score }}</b></div>
              <ChevronRight :size="18" />
              <div><small>{{ tr('practiceHistory.current2') }}</small><b>{{ selected.score }}</b></div>
              <span>{{
                difference.delta === 0
                  ? tr('practiceHistory.noChange')
                  : (difference.delta > 0 ? '+' : '') + difference.delta + tr('practiceHistory.pts2')
              }}</span>
            </div>
            <table>
              <thead>
                <tr>
                  <th>{{ tr('practiceHistory.onTargetExpected') }}</th>
                  <th>{{ tr('practiceHistory.previous') }}</th>
                  <th>{{ tr('practiceHistory.current2') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="[key, name] in dimensions" :key="key">
                  <th>{{ name }}</th>
                  <td v-for="side in ['before', 'after'] as const" :key="side">
                    {{ difference[side][key]
                    }}<template v-if="key !== 'missed' && key !== 'extra'">
                      / {{ difference[side].total }}</template
                    ><template v-else>
                      {{
                        key === 'missed' ? tr('practiceHistory.notes2') : tr('practiceHistory.times')
                      }}</template
                    >
                  </td>
                </tr>
              </tbody>
            </table>
            <ReviewAudio
              ref="audio"
              :previous="previous"
              :current="selected"
              :steps="steps"
              :index="focus"
              @playing="emit('playing', $event)"
            />
            <div class="row subtitle">
              <b>{{ tr('practiceHistory.noteChanges', { v0: difference.changes.length }) }}</b>
              <button v-if="focus !== undefined" class="text" @click="emit('clear')">
                {{ tr('practiceHistory.backToFullPassage') }}
              </button>
            </div>
            <p v-if="!difference.changes.length">
              {{ tr('practiceHistory.bothAttemptsShowTheSameIssues') }}
            </p>
            <button
              v-for="c in difference.changes.slice(0, limit)"
              :key="c.index"
              class="spot"
              :disabled="!!playbackWarning"
              :aria-pressed="focus === c.index"
              @click="point(c.index, tr('practiceHistory.noteChanges2'))"
            >
              <span
                >{{ where(c.index) }}<small>{{ issues(c.before) }} → {{ issues(c.after) }}</small></span
              >
              <Check v-if="!c.after.length" :size="16" /><ChevronRight v-else :size="16" />
            </button>
            <button v-if="difference.changes.length > limit" class="text" @click="limit += 6">
              {{ tr('practiceHistory.moreChanges') }}
            </button>
            <div v-if="focus !== undefined" class="measure">
              <b>{{ where(focus) }}</b>
              <p>{{ tr('practiceHistory.previous2', { v0: detail(previous, focus) }) }}</p>
              <p>{{ tr('practiceHistory.current3', { v0: detail(selected, focus) }) }}</p>
            </div>
          </div>
          <div v-else class="empty">
            <b>{{ tr('practiceHistory.currentPts', { v0: selected.score }) }}</b>
            <template v-if="previous">
              <p>
                {{
                  tr('practiceHistory.resultsAreShownSeparatelyForThese', {
                    v0: mismatch(previous, selected) || tr('practiceHistory.insufficientEvidence'),
                  })
                }}
              </p>
              <b>{{
                tr('practiceHistory.previousPtsBpm', { v0: previous.score, v1: previous.bpm })
              }}</b>
              <p>
                {{
                  tr('practiceHistory.notes3', {
                    v0: info(previous),
                    v1: previous.left + 1,
                    v2: previous.right + 1,
                  })
                }}
              </p>
            </template>
            <p v-else>{{ tr('practiceHistory.noEarlierResultsPracticeAgainUnder') }}</p>
          </div>
        </template>
        <template v-else-if="analysis">
          <div class="row subtitle">
            <b>{{ tr('practiceHistory.last30Days') }}</b
            ><span>{{
              tr('practiceHistory.daysAttempts', { v0: analysis.days, v1: analysis.total })
            }}</span>
          </div>
          <p>{{ tr('practiceHistory.usesTheLast10SavedAttempts') }}</p>
          <div v-if="!analysis.spots.length" class="empty">
            <b v-if="analysis.days < 2 || analysis.total < 3">{{
              tr('practiceHistory.practiceOnAnotherDay')
            }}</b>
            <b v-else>{{ tr('practiceHistory.noRecurringIssuesFound') }}</b>
            <p v-if="analysis.days < 2 || analysis.total < 3">
              {{ tr('practiceHistory.atLeast3ValidAttemptsUnder') }}
            </p>
          </div>
          <p v-else>{{ tr('practiceHistory.oldestToNewestPresentAbsent') }}</p>
          <button
            v-for="spot in analysis.spots.slice(0, limit)"
            :key="spot.index + spot.issue"
            :disabled="!!playbackWarning"
            class="weak-spot spot"
            :aria-pressed="focus === spot.index"
            @click="point(spot.index, uiLabel(spot.issue), spot.advice)"
          >
            <span>
              <b
                >{{ spot.resolved ? tr('practiceHistory.improved') : tr('practiceHistory.recurring') }}
                · {{ uiLabel(spot.issue) }}</b
              >
              <small>{{ where(spot.index) }}</small>
              <small>{{
                tr('practiceHistory.ofAttemptsHadThisIssueAcross', {
                  v0: spot.total,
                  v1: spot.hits,
                  v2: spot.days,
                })
              }}</small>
              <span class="observations">
                <span
                  v-for="(o, i) in spot.observations"
                  :key="i"
                  :class="{ hit: o.hit }"
                  :title="
                    when(o.time) + (o.hit ? ' · ' + uiLabel(spot.issue) : tr('practiceHistory.absent'))
                  "
                  >{{ o.hit ? '●' : '–' }}</span
                >
                <small>{{
                  tr('practiceHistory.latest', {
                    v0: new Date(spot.last).toLocaleDateString(locale, {
                      month: '2-digit',
                      day: '2-digit',
                    }),
                  })
                }}</small>
              </span>
              <small>{{ spot.advice }}</small>
            </span>
            <ChevronRight :size="16" />
          </button>
          <button v-if="analysis.spots.length > limit" class="text" @click="limit += 6">
            {{ tr('practiceHistory.moreSpots') }}
          </button>
        </template>
      </template>
    </template>
    <div v-else class="empty">
      <b>{{
        book.busy ? tr('practiceHistory.loadingResults') : tr('practiceHistory.noSavedResultsYet')
      }}</b>
      <p>{{ tr('practiceHistory.turnOnScoreInPlayAlong') }}</p>
      <p v-if="mode === 'long'">{{ tr('practiceHistory.recurringIssuesRequireAtLeast3') }}</p>
    </div>
  </section>
</template>
<style scoped>
.history {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
}
.history .row,
.history-tabs,
.choice,
.history strong,
.history label,
.comparison,
.spot {
  display: flex;
  gap: 6px;
  align-items: center;
}
.row,
.spot {
  justify-content: space-between;
}
.history .row {
  flex-wrap: wrap;
}
.history .top {
  margin-top: 5px;
  min-height: 34px;
}
.history label {
  height: auto;
  min-height: 0;
  padding: 0;
  border: none;
  background: none;
  margin: 0;
  font-weight: 500;
  color: var(--ink);
}
.history input {
  margin: 0;
  accent-color: var(--green);
}
.history .save-line {
  margin: 4px 0;
}
.history .text {
  background: none;
  padding: 3px;
  color: var(--green);
  font-size: 12px;
  min-height: 25px;
}
.history button {
  background: var(--surface);
  padding: 5px 8px;
  font-size: 13px;
  font-weight: 550;
  border-radius: 8px;
  min-height: 30px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  justify-content: center;
}
.history button:hover:enabled,
.history button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
.history .history-tabs {
  margin: 9px 0;
  border-block: 1px solid var(--line);
  gap: 10px;
}
.history .history-tabs button {
  flex: 1;
  background: none;
  border-radius: 0;
  color: var(--muted);
  font-weight: 580;
  border-bottom: 2px solid transparent;
  padding: 8px 4px;
}
.history .history-tabs button[aria-pressed='true'] {
  background: none;
  color: var(--green);
  border-color: currentColor;
}
.history .choice {
  margin-top: 7px;
  gap: 9px;
  font-size: 12px;
  color: var(--muted);
}
.choice select {
  flex: 1;
  width: 0;
  min-width: 0;
  height: 31px;
  font-size: 12px;
  font-weight: 500;
  border: 1px solid var(--line);
  background: var(--surface);
  border-radius: 7px;
  padding: 0 4px;
  color: var(--ink);
  text-overflow: ellipsis;
}
.history small,
.history p {
  display: block;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.55;
  margin: 5px 0;
  overflow-wrap: anywhere;
  font-weight: 450;
}
.history .condition {
  margin: 8px 0;
}
.history [role='alert'] {
  color: var(--peach, #94450e);
}
.manage,
.empty,
.measure {
  background: var(--surface);
  padding: 9px 11px;
  border-radius: 9px;
  margin: 10px 0;
}
.manage button {
  background: var(--panel);
}
.comparison {
  background: var(--sea);
  border-radius: 10px;
  padding: 8px 12px;
  gap: 11px;
  color: var(--green);
}
.comparison b {
  font-size: 22px;
  font-weight: 650;
  line-height: 1.2;
}
.comparison small {
  margin: 0;
  color: inherit;
}
.comparison span {
  margin-left: auto;
  font-weight: 620;
}
.history table {
  border-collapse: collapse;
  width: 100%;
  margin: 8px 0 12px;
  font-size: 12px;
}
.history th,
.history td {
  text-align: right;
  padding: 4px 2px;
  border: 0;
  border-bottom: 1px solid var(--line);
  font-weight: 510;
}
.history th:first-child {
  text-align: left;
}
.history thead th,
.history tbody th {
  color: var(--muted);
  font-weight: 450;
}
.history td:last-child {
  font-weight: 650;
}
.history .subtitle {
  margin-top: 12px;
  min-height: 28px;
}
.history .spot {
  background: transparent;
  min-height: 42px;
  text-align: left;
  justify-content: space-between;
  width: 100%;
  padding: 7px 8px;
  margin-top: 4px;
}
.spot svg {
  flex: none;
  color: var(--green);
}
.spot span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.spot small {
  margin: 2px 0 0;
}
.spot[aria-pressed='true'] small {
  color: inherit;
}
.observations {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  color: var(--muted);
  margin: 4px 0;
  gap: 3px;
}
.observations > span {
  text-align: center;
  width: 14px;
  font-size: 12px;
}
.observations .hit {
  color: var(--green);
}
.observations small {
  margin: 0 0 0 4px;
}
.history .weak-spot {
  background: var(--surface);
  padding: 10px;
}
.history .store {
  color: var(--green);
  width: 100%;
}
</style>
