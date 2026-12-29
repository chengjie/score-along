<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, nextTick, ref } from 'vue'
import {
  AudioLines,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  Headphones,
  Play,
  SlidersHorizontal,
  Square,
  Target,
  Volume2,
  X,
} from '@lucide/vue'
import { label } from '../music'
import { earStats } from '../learning/earStats'
import {
  degreeName,
  degreeSymbol,
  descending,
  earConfig,
  earLabel,
  earLevels,
  earModes,
  randomKey,
  singleNote,
  type EarConfig,
} from '../learning/earTraining'
import { useEarTraining } from '../learning/useEarTraining'
import EarFeedback from './EarFeedback.vue'
import EarHistory from './EarHistory.vue'
import EarRange from './EarRange.vue'
import NumberGlyph from './NumberGlyph.vue'

const props = defineProps<{ a4: number }>()
const {
  config,
  tone,
  view,
  round,
  question,
  answer,
  reviews,
  stats,
  loadError,
  loading,
  pending,
  retry,
  begin,
  apply,
  change,
  open,
  playing,
  playingLabel,
  error,
  stop,
  select,
  ask,
  compare,
  next,
} = useEarTraining(props.a4)
const tabs = [
  { key: 'free', name: 'earHistory.freePractice', icon: Headphones },
  { key: 'daily', name: 'earHistory.dailyEarTraining', icon: CalendarDays },
  { key: 'weak', name: 'earHistory.targetedDrills', icon: Target },
  { key: 'history', name: 'earTraining.history', icon: ChartNoAxesColumn },
] as const
const waveform = [3, 9, 16, 10, 18, 30, 16, 7, 16, 19, 30, 42, 19, 14, 30, 48, 28, 14, 17, 30, 18, 8, 5]
const range = ref(false)
const playButton = ref<HTMLButtonElement>()
const nextButton = ref<HTMLButtonElement>()
const choices = computed(() => round.value?.review.config.choices ?? [])
const shown = (v: number) => earLabel(config.value, v)
const oneNote = computed(() => singleNote(config.value))
const degree = computed(() => config.value.mode === 'degree' && !oneNote.value)
const custom = computed(
  () => earConfig(config.value.mode, config.value.level).choices.length !== config.value.choices.length,
)
const status = computed(() => {
  const c = config.value
  if (c.mode === 'height')
    return [tr('earTraining.isTheSecondNoteHigherLower'), tr('earTraining.useTheFirstNoteAsA')]
  if (c.mode === 'interval')
    return [
      tr('earTraining.whatIntervalDoYouHear'),
      descending(c) ? tr('earTraining.descendingHighToLow') : tr('earTraining.ascendingLowToHigh'),
    ]
  if (oneNote.value) return [tr('earTraining.whichNoteDoYouHear'), tr('earTraining.oneNoteNoReference')]
  const tonic = randomKey(c) ? tr('earTraining.randomKey') : '1 = ' + label(60 + c.tonic, false)
  return [tr('earTraining.whichSolfGeSyllableIsThe'), tonic + tr('earTraining.hearTheTonic1DoThen')]
})
const answers = computed(() => round.value?.review.answers ?? [])
const correct = computed(() => answers.value.filter((a) => a.answer === a.choice).length)
const mistakes = computed(() => answers.value.filter((a) => a.answer !== a.choice))
const recommended = computed(() => {
  const { level, mode } = config.value
  if (!round.value || view.value === 'weak' || level + 1 >= earLevels[mode].length || custom.value)
    return false
  return correct.value >= round.value.questions.length * 0.8
})
const drill = computed(() => {
  const pair = round.value && earStats([round.value.review], config.value).pairs[0]
  return pair ? [pair.answer, pair.choice] : []
})
const playable = computed(
  () => question.value && round.value?.ready && !answer.value && playing.value !== 'ask',
)
const audioBusy = computed(() => !!playing.value)
const explanation = computed(() => {
  if (view.value === 'weak') {
    const [first, second] = choices.value
    return tr('earTraining.drillSummary', { v0: shown(first), v1: shown(second) })
  }
  if (view.value === 'daily') {
    const today = new Date().toDateString()
    const count = reviews.value.reduce(
      (n, r) =>
        n + (r.source === 'daily' && new Date(r.time).toDateString() === today ? r.answers.length : 0),
      0,
    )
    return tr('earTraining.practiceCount', {
      v0: count,
      v1: stats.value.weak.length
        ? tr('earTraining.focusOnWeakSpotsFirst')
        : tr('earTraining.buildAFirstTryHistoryWith'),
    })
  }
  return tr('earTraining.label5QuestionsPerRoundFirstAnswers')
})
function updateRange(c: EarConfig) {
  range.value = false
  apply(c)
}
function choose(value: number) {
  select(value)
  if (answer.value) void nextTick(() => nextButton.value?.focus({ preventScroll: true }))
}
function advance() {
  next()
  void nextTick(() => playButton.value?.focus({ preventScroll: true }))
}
function keydown(e: KeyboardEvent) {
  if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.repeat || !question.value || range.value)
    return
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    ask()
  }
  if (!answer.value && degree.value && /^[1-7]$/.test(e.key)) {
    const v = choices.value.find((x) => x >= 0 && x < 12 && degreeSymbol(x) === e.key)
    if (v !== undefined) {
      e.preventDefault()
      choose(v)
    }
  }
}
defineExpose({ audioBusy, stop, keydown })
</script>

<template>
  <div class="ear-training">
    <Teleport to="#ear-actions">
      <div class="ear-audio">
        <span>A4 = {{ a4 }} Hz</span>
        <label
          ><Volume2 :size="16" /><select
            :aria-label="tr('earTraining.earTrainingTone')"
            :value="tone"
            @change="
              apply(
                config,
                ($event.target as HTMLSelectElement).value === 'harmonica' ? 'harmonica' : 'piano',
              )
            "
          >
            <option value="piano">{{ tr('common.piano') }}</option>
            <option value="harmonica">{{ tr('common.harmonica') }}</option>
          </select></label
        >
      </div>
    </Teleport>
    <div class="tabs" role="group" :aria-label="tr('earTraining.practiceMode')">
      <button
        v-for="t in tabs"
        :key="t.key"
        :class="{ on: view === t.key }"
        :aria-pressed="view === t.key"
        :disabled="loading"
        @click="open(t.key)"
      >
        <component :is="t.icon" :size="17" />{{ tr(t.name) }}
      </button>
    </div>
    <div class="ear-settings">
      <div class="ear-modes" role="group" :aria-label="tr('earTraining.questionType')">
        <button
          v-for="(name, m) in earModes"
          :key="m"
          :aria-pressed="config.mode === m"
          @click="m !== config.mode && change(m)"
        >
          {{ uiLabel(name) }}
        </button>
      </div>
      <select
        :aria-label="tr('earTraining.difficulty')"
        :value="config.level"
        @change="change(config.mode, Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-for="(name, i) in earLevels[config.mode]" :value="i" :key="i">
          {{ uiLabel(name) }}
        </option>
      </select>
      <button
        class="ear-secondary"
        @click="
          stop();
          range = true
        "
      >
        <SlidersHorizontal :size="15" />{{
          custom ? tr('earTraining.selection', { v0: config.choices.length }) : tr('earTraining.range')
        }}
      </button>
    </div>
    <EarRange v-if="range" :config="config" @close="range = false" @apply="updateRange" />
    <div v-if="loadError || pending.size" class="warning" role="alert">
      {{
        pending.size
          ? tr('earTraining.someAnswersWerenTSavedRetry')
          : tr('earTraining.historyUnavailableYouCanStillPractice')
      }}
      <button class="link" @click="retry">{{ tr('common.retry') }}</button>
    </div>
    <p v-if="loading" role="status">{{ tr('earTraining.loadingEarTrainingHistory') }}</p>
    <EarHistory
      v-else-if="view === 'history'"
      :reviews="reviews"
      :config="config"
      @train="begin('weak', $event)"
    />
    <section v-else-if="!round" class="panel lesson ear-weak">
      <h2><Target :size="18" />{{ tr('earHistory.targetedDrills') }}</h2>
      <p v-if="!stats.pairs.length">{{ tr('earTraining.noMixUpsInThisRange') }}</p>
      <p v-else>{{ tr('earTraining.chooseTwoSoundsYouMixedUp', { v0: stats.recent }) }}</p>
      <button v-if="!stats.pairs.length" class="primary" @click="open('free')">
        {{ tr('earTraining.goToFreePractice') }}
      </button>
      <div v-for="p in stats.pairs.slice(0, 6)" :key="p.answer + '/' + p.choice" class="row">
        <span
          >{{ tr('earHistory.heard') }} <b>{{ shown(p.answer) }}</b> {{ tr('earHistory.as') }}
          <b>{{ shown(p.choice) }}</b>　<small>{{
            p.count === 1 ? tr('earHistory.once') : tr('earHistory.times', { v0: p.count })
          }}</small></span
        >
        <button class="ear-secondary" @click="begin('weak', [p.answer, p.choice])">
          {{ tr('earTraining.drillThisPair') }}
        </button>
      </div>
    </section>
    <section v-else class="panel ear-paper" :aria-label="tr('earTraining.listeningPractice')">
      <div class="row ear-round">
        <span>{{
          question
            ? tr('earTraining.questionNumber', { v0: round.index + 1, v1: round.questions.length })
            : tr('earTraining.roundComplete')
        }}</span>
        <div class="ear-track" aria-hidden="true">
          <i
            v-for="(q, i) in round.questions"
            :key="i"
            :class="
              answers[i]
                ? answers[i].choice === q.answer
                  ? 'right'
                  : 'wrong'
                : i === round.index
                  ? 'current'
                  : ''
            "
          />
        </div>
        <small>{{ tr('earTraining.correct', { v0: correct }) }}</small>
      </div>
      <div v-if="question" class="ear-question" :class="{ dense: choices.length > 7 }">
        <h2>{{ status[0] }}</h2>
        <p>{{ status[1] }}</p>
        <div class="ear-player" :class="{ playing: audioBusy }">
          <span class="wave" aria-hidden="true"
            ><i v-for="(h, i) in waveform" :key="i" :style="{ height: h + 'px' }"
          /></span>
          <button ref="playButton" class="primary ear-play" @click="ask">
            <template v-if="playing && playing !== 'demo'"
              ><Square :size="15" fill="currentColor" />{{ tr('earTraining.stopPlayback') }}</template
            >
            <template v-else
              ><Play :size="16" fill="currentColor" />{{
                round.ready ? tr('earTraining.listenAgain') : tr('earTraining.playQuestion')
              }}</template
            >
          </button>
          <span class="wave" aria-hidden="true"
            ><i v-for="(h, i) in waveform" :key="i" :style="{ height: h + 'px' }"
          /></span>
        </div>
        <div
          class="ear-answers"
          role="group"
          :aria-label="tr('earTraining.listeningOptions')"
          :data-ready="!!playable"
          :style="{ '--cols': choices.length > 7 ? Math.ceil(choices.length / 2) : choices.length }"
        >
          <button
            v-for="v in choices"
            :key="v"
            :data-value="v"
            :class="{
              correct: answer?.answer === v,
              incorrect: answer && answer.choice === v && answer.answer !== v,
            }"
            :disabled="!!answer || playing === 'ask'"
            :aria-label="
              (answer?.answer === v
                ? tr('earTraining.correctAnswer')
                : answer?.choice === v
                  ? tr('earTraining.yourChoice')
                  : round.ready
                    ? ''
                    : tr('earTraining.preview')) + shown(v)
            "
            @click="choose(v)"
          >
            <Check v-if="answer?.answer === v" class="mark" :size="15" /><X
              v-else-if="answer?.choice === v"
              class="mark"
              :size="15"
            />
            <template v-if="degree">
              <NumberGlyph
                :digit="degreeSymbol(v).slice(-1)"
                :oct="Math.floor(v / 12)"
                :accidental="degreeSymbol(v).match(/[♯♭]/)?.[0] ?? ''"
              />
              <small>{{ degreeName(v) }}</small>
            </template>
            <template v-else>{{ shown(v) }}</template>
          </button>
        </div>
        <template v-if="answer">
          <EarFeedback :config="config" :answer="answer" />
          <div class="ear-actions">
            <button
              v-if="!oneNote || answer.answer !== answer.choice"
              class="ear-secondary"
              @click="compare(answer)"
            >
              <AudioLines :size="16" />{{
                playing === 'compare'
                  ? playingLabel
                  : answer.answer === answer.choice
                    ? tr('earTraining.replaySlowly')
                    : tr('earTraining.compare')
              }}
            </button>
            <button ref="nextButton" class="primary ear-next" @click="advance">
              {{
                round.index === round.questions.length - 1
                  ? tr('earTraining.viewResults')
                  : tr('earTraining.next')
              }}
            </button>
          </div>
        </template>
        <p v-else class="ear-instructions" role="status">
          {{
            playingLabel ||
            (round.ready
              ? tr('earTraining.chooseAnAnswerReplayAsOften')
              : tr('earTraining.previewTheOptionsThenPlayThe'))
          }}
          <span v-if="degree && !playing">{{ tr('earTraining.youCanAlsoUseNumberKeys') }}</span>
        </p>
      </div>
      <div v-else class="ear-summary">
        <h2>
          {{
            tr('earTraining.roundResult', {
              mode: view === 'weak' ? tr('earHistory.drill2') : tr('earTraining.thisRound'),
              correct,
              total: answers.length,
            })
          }}
        </h2>
        <p v-if="!mistakes.length">{{ tr('earTraining.allCorrect') }}</p>
        <div v-for="(a, i) in answers" :key="i">
          <div v-if="a.choice !== a.answer" class="row">
            <span
              >{{ tr('earTraining.questionHeard', { v0: i + 1 }) }} <b>{{ shown(a.answer) }}</b>
              {{ tr('earHistory.as') }} <b>{{ shown(a.choice) }}</b></span
            >
            <button class="link" @click="compare(a)">
              <AudioLines :size="15" />{{ tr('earTraining.compare') }}
            </button>
          </div>
        </div>
        <p v-if="playing" role="status">
          {{ playingLabel }}　<button class="link" @click="stop">
            {{ tr('earTraining.stopPlayback') }}
          </button>
        </p>
        <div class="ear-actions">
          <button class="ear-secondary" @click="begin(round.review.source, choices)">
            {{ tr('earTraining.anotherRound') }}
          </button>
          <button
            v-if="view !== 'weak' && drill.length"
            class="primary ear-drill"
            @click="begin('weak', drill)"
          >
            {{ tr('earTraining.drill', { v0: drill.map(shown).join(tr('earHistory.and')) }) }}
          </button>
          <button
            v-if="recommended"
            class="ear-secondary"
            @click="change(config.mode, config.level + 1)"
          >
            {{ tr('earTraining.try', { v0: uiLabel(earLevels[config.mode][config.level + 1]) }) }}
          </button>
          <button v-if="view === 'weak'" class="primary" @click="open('free')">
            {{ tr('earTraining.backToFreePractice') }}
          </button>
        </div>
      </div>
      <p v-if="error" class="play-error" role="alert">{{ error }}</p>
      <div class="ear-foot">
        <small>{{ explanation }}</small>
        <button v-if="view === 'weak'" class="link" @click="open('weak')">
          {{ tr('earTraining.changeDrill') }}
        </button>
        <button v-else class="link" @click="open('history')">
          {{ tr('earTraining.viewHistory') }}
        </button>
      </div>
    </section>
  </div>
</template>
<style scoped src="./earTraining.css"></style>
<style scoped>
.ear-training .ear-answers button {
  white-space: normal;
  overflow-wrap: anywhere;
  padding-inline: 6px;
  line-height: 1.2;
}
.ear-training .ear-answers :is(.correct, .incorrect) {
  padding-top: 16px;
  padding-bottom: 4px;
}
.ear-training .ear-settings select {
  max-width: 100%;
}
</style>
