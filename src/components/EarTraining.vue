<script setup lang="ts">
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
  { key: 'free', name: '自由练习', icon: Headphones },
  { key: 'daily', name: '每日练耳', icon: CalendarDays },
  { key: 'weak', name: '薄弱专项', icon: Target },
  { key: 'history', name: '历史统计', icon: ChartNoAxesColumn },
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
  if (c.mode === 'height') return ['第二个音更高、更低，还是一样高？', '以第一个音为参照']
  if (c.mode === 'interval')
    return ['这两个音相隔什么音程？', descending(c) ? '下行音程 · 先高后低' : '上行音程 · 先低后高']
  if (oneNote.value) return ['听到的是哪个音名？', '只播放一个音，不给参考音']
  const tonic = randomKey(c) ? '随机调性' : '1 = ' + label(60 + c.tonic, false)
  return ['第二个音是哪个唱名？', tonic + '　·　先听主音 1（Do），再听目标音']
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
const pitchLabels = computed(() => choices.value.map((v) => shown(v)))
const explanation = computed(() => {
  if (view.value === 'weak') return '专项加练 · ' + pitchLabels.value.join('、') + '　·　单独计分'
  if (view.value === 'daily') {
    const today = new Date().toDateString()
    const count = reviews.value.reduce(
      (n, r) =>
        n + (r.source === 'daily' && new Date(r.time).toDateString() === today ? r.answers.length : 0),
      0,
    )
    return (
      '今日已练 ' +
      count +
      ' 题 · ' +
      (stats.value.weak.length ? '优先复习薄弱项' : '均衡听辨，积累首答记录')
    )
  }
  return '每轮 5 题 · 首次选择自动记录在本机'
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
    const v = choices.value.find((x) => shown(x) === e.key)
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
            aria-label="练耳音色"
            :value="tone"
            @change="
              apply(
                config,
                ($event.target as HTMLSelectElement).value === 'harmonica' ? 'harmonica' : 'piano',
              )
            "
          >
            <option value="piano">钢琴</option>
            <option value="harmonica">口琴</option>
          </select></label
        >
      </div>
    </Teleport>
    <div class="tabs" role="group" aria-label="练耳方式">
      <button
        v-for="t in tabs"
        :key="t.key"
        :class="{ on: view === t.key }"
        :aria-pressed="view === t.key"
        :disabled="loading"
        @click="open(t.key)"
      >
        <component :is="t.icon" :size="17" />{{ t.name }}
      </button>
    </div>
    <div class="ear-settings">
      <div class="ear-modes" role="group" aria-label="听辨类型">
        <button
          v-for="(name, m) in earModes"
          :key="m"
          :aria-pressed="config.mode === m"
          @click="m !== config.mode && change(m)"
        >
          {{ name }}
        </button>
      </div>
      <select
        aria-label="练耳难度"
        :value="config.level"
        @change="change(config.mode, Number(($event.target as HTMLSelectElement).value))"
      >
        <option v-for="(name, i) in earLevels[config.mode]" :value="i" :key="i">{{ name }}</option>
      </select>
      <button
        class="ear-secondary"
        @click="
          stop();
          range = true
        "
      >
        <SlidersHorizontal :size="15" />{{ custom ? '已选 ' + config.choices.length + ' 项' : '范围' }}
      </button>
    </div>
    <EarRange v-if="range" :config="config" @close="range = false" @apply="updateRange" />
    <div v-if="loadError || pending.size" class="warning" role="alert">
      {{ pending.size ? '部分答题记录未保存，离开练耳前请重试。' : '历史读取失败，仍可练习。' }}
      <button class="link" @click="retry">重试</button>
    </div>
    <p v-if="loading" role="status">正在读取练耳记录…</p>
    <EarHistory
      v-else-if="view === 'history'"
      :reviews="reviews"
      :config="config"
      @train="begin('weak', $event)"
    />
    <section v-else-if="!round" class="panel lesson ear-weak">
      <h2><Target :size="18" />薄弱专项</h2>
      <p v-if="!stats.pairs.length">这个范围内还没有混淆记录。先练一轮，答错的选项会在这里配对。</p>
      <p v-else>根据本级别最近 {{ stats.recent }} 道首答，选两个容易混淆的声音练习。加练单独统计。</p>
      <button v-if="!stats.pairs.length" class="primary" @click="open('free')">去自由练习</button>
      <div v-for="p in stats.pairs.slice(0, 6)" :key="p.answer + '/' + p.choice" class="row">
        <span
          >把 <b>{{ shown(p.answer) }}</b> 听成 <b>{{ shown(p.choice) }}</b>　<small
            >{{ p.count }} 次</small
          ></span
        >
        <button class="ear-secondary" @click="begin('weak', [p.answer, p.choice])">专练这两项</button>
      </div>
    </section>
    <section v-else class="panel ear-paper" aria-label="听辨练习">
      <div class="row ear-round">
        <span>{{
          question ? '第 ' + (round.index + 1) + ' / ' + round.questions.length + ' 题' : '本轮完成'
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
        <small>答对 {{ correct }} 题</small>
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
              ><Square :size="15" fill="currentColor" />停止播放</template
            >
            <template v-else
              ><Play :size="16" fill="currentColor" />{{
                round.ready ? '再听一遍' : '播放题目'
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
          aria-label="听辨选项"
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
                ? '正确答案 '
                : answer?.choice === v
                  ? '你的选择 '
                  : round.ready
                    ? ''
                    : '试音 ') + shown(v)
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
                :digit="shown(v).slice(-1)"
                :oct="Math.floor(v / 12)"
                :accidental="shown(v).match(/[♯♭]/)?.[0] ?? ''"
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
                    ? '慢速重听'
                    : '对比听'
              }}
            </button>
            <button ref="nextButton" class="primary ear-next" @click="advance">
              {{ round.index === round.questions.length - 1 ? '查看本轮结果' : '下一题' }}
            </button>
          </div>
        </template>
        <p v-else class="ear-instructions" role="status">
          {{
            playingLabel ||
            (round.ready ? '请选择答案，可重复听题。' : '点选项试音，播放题目后再作答。')
          }}
          <span v-if="degree && !playing">　也可按简谱数字键</span>
        </p>
      </div>
      <div v-else class="ear-summary">
        <h2>{{ view === 'weak' ? '加练' : '本轮' }}答对 {{ correct }} / {{ answers.length }} 题</h2>
        <p v-if="!mistakes.length">全部答对！</p>
        <div v-for="(a, i) in answers" :key="i">
          <div v-if="a.choice !== a.answer" class="row">
            <span
              >第 {{ i + 1 }} 题　把 <b>{{ shown(a.answer) }}</b> 听成
              <b>{{ shown(a.choice) }}</b></span
            >
            <button class="link" @click="compare(a)"><AudioLines :size="15" />对比听</button>
          </div>
        </div>
        <p v-if="playing" role="status">
          {{ playingLabel }}　<button class="link" @click="stop">停止播放</button>
        </p>
        <div class="ear-actions">
          <button class="ear-secondary" @click="begin(round.review.source, choices)">再练一组</button>
          <button
            v-if="view !== 'weak' && drill.length"
            class="primary ear-drill"
            @click="begin('weak', drill)"
          >
            专练 {{ drill.map(shown).join(' 和 ') }}
          </button>
          <button
            v-if="recommended"
            class="ear-secondary"
            @click="change(config.mode, config.level + 1)"
          >
            试试{{ earLevels[config.mode][config.level + 1] }}
          </button>
          <button v-if="view === 'weak'" class="primary" @click="open('free')">返回自由练习</button>
        </div>
      </div>
      <p v-if="error" class="play-error" role="alert">{{ error }}</p>
      <div class="ear-foot">
        <small>{{ explanation }}</small>
        <button v-if="view === 'weak'" class="link" @click="open('weak')">更换专项</button>
        <button v-else class="link" @click="open('history')">查看记录</button>
      </div>
    </section>
  </div>
</template>
<style scoped src="./earTraining.css"></style>
