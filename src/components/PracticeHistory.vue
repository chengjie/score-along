<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Check, ChevronRight, History, Trash2 } from '@lucide/vue'
import type { ReviewBook } from '../learning/usePracticeHistory'
import type { PracticeReview } from '../learning/practiceReview'
import type { Step } from '../learning/score'
import type { ScoreInstrument } from '../learning/scoreGuide'
import {
  compareReviews,
  harmonicaDifference,
  mismatch,
  reliable,
  weakSpots,
} from '../learning/reviewAnalysis'
import { scoreMeter } from '../learning/scoreMeter'
import { noteAdvice, noteComparison, scoreFeedback } from '../learning/scoreFeedback'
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
const instruments = { harmonica: '口琴', voice: '人声', piano: '钢琴', guitar: '吉他' }
const dimensions = [
  ['pitch', '音高'],
  ['timing', '起音'],
  ['duration', '时值'],
  ['missed', '漏音'],
  ['extra', '多奏'],
] as const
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
  new Date(t).toLocaleString('zh-CN', {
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
  return (
    '第 ' +
    s.bar +
    ' 小节第 ' +
    grid.value.at(s.start - grid.value.start).beat +
    ' 拍 · ' +
    targetName(s, selected.value ?? {})
  )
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
  if (r.version !== props.book.version)
    return '这条记录来自其他谱本或声部。可查看原分数，无法在当前谱面定位或对比。'
  if (!reliable(props.steps, r)) return '这次评分需要核对，已排除在分析之外。'
  return ''
})
const playbackWarning = computed(() => {
  const r = selected.value
  if (!r) return ''
  if (r.instrument !== props.instrument)
    return '切换跟谱对象到' + instruments[r.instrument] + '后即可练习。'
  if (r.instrument === 'harmonica') {
    if (r.topD !== props.topD) return '当前口琴末孔与记录不同，请先核对。'
    const difference = harmonicaDifference(r.harmonicaShift, props.shift)
    if (difference) return '当前' + difference + '与记录不同，可回顾分数和录音。'
  }
  if (
    r.instrument === 'voice' &&
    ((r.register === 'free') !== props.freeOctave || targetShift(r) !== props.shift)
  )
    return '切回记录中的人声音区和移调后即可练习。'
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
    (temp ? '未保存 · ' : '') +
    when(r.time) +
    ' · ' +
    r.score +
    '分 · ' +
    r.bpm +
    ' BPM · ' +
    instruments[r.instrument] +
    (r.instrument === 'harmonica' ? ' · ' + harmonicaShiftLabel(r.harmonicaShift) : '') +
    ' · 第 ' +
    (r.left + 1) +
    '–' +
    (r.right + 1) +
    ' 音'
  )
}
function info(r: PracticeReview) {
  const config =
    r.instrument === 'voice'
      ? vocalLabel(r)
      : r.instrument === 'harmonica'
        ? harmonicaShiftLabel(r.harmonicaShift) + ' · 末孔吸推 ' + (r.topD ? 'D7' : 'C7')
        : ''
  return [
    instruments[r.instrument],
    r.mode === '智能提速' ? '提速训练' : '跟谱练习',
    config,
    'A4 ' + r.a4 + ' Hz',
    '±' + r.tolerance + ' 音分',
  ]
    .filter(Boolean)
    .join(' · ')
}
function issues(values: string[]) {
  return values.length ? values.join('、') : '达标'
}
function point(i: number, title = '对照这一音', tip?: string) {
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
  <section class="history" aria-label="练习回顾">
    <div class="row top">
      <strong><History :size="15" />本曲已存 {{ book.saved.length }} 遍</strong>
      <button
        v-if="book.saved.length"
        class="text"
        :aria-expanded="manage"
        @click="
          manage = !manage;
          deleting = undefined
        "
      >
        {{ manage ? '收起' : '管理记录' }}
      </button>
    </div>
    <div class="row save-line" v-if="book.canStore">
      <label
        ><input
          type="checkbox"
          :checked="book.enabled"
          :disabled="book.busy"
          @change="book.toggle(($event.target as HTMLInputElement).checked)"
        />自动记录本曲评分</label
      >
      <button
        class="text"
        v-if="book.latest && !book.recorded"
        :disabled="book.busy"
        @click="book.save()"
      >
        保存本次评分
      </button>
    </div>
    <button v-else class="store" @click="emit('storeSheet')">先保存曲谱，再记录评分</button>
    <p v-if="book.error" role="alert">{{ book.error }}</p>
    <p v-if="book.enabled || !rows.length || manage">
      {{
        book.enabled ? '从下一遍起自动记录有效评分。' : '仅保留手动保存的评分。'
      }}录音需另存，均留在本机。
    </p>
    <div v-if="manage" class="manage">
      <p>包含本曲所有谱本和乐器。删除评分不会删除录音。清空后自动记录也会关闭。</p>
      <div v-if="!deleting" class="row">
        <button
          v-if="selected && book.saved.some((r) => r.id === selected?.id)"
          @click="deleting = 'one'"
        >
          <Trash2 :size="14" />删除选中记录
        </button>
        <button @click="deleting = 'all'">清空本曲记录</button>
      </div>
      <template v-else>
        <p role="alert">
          {{
            deleting === 'all'
              ? '清空本曲 ' + book.saved.length + ' 条评分记录？'
              : '删除 ' + when(selected!.time) + ' 的评分？'
          }}
        </p>
        <div class="row">
          <button @click="deleting = undefined">取消</button>
          <button @click="remove" :disabled="book.busy">确认删除</button>
        </div>
      </template>
    </div>
    <div class="history-tabs">
      <button :aria-pressed="mode === 'compare'" @click="mode = 'compare'">跨次对比</button>
      <button :aria-pressed="mode === 'long'" @click="mode = 'long'">长期弱点</button>
    </div>
    <template v-if="selected">
      <label class="choice"
        ><span>{{ mode === 'compare' ? '本次' : '参照' }}</span>
        <select
          aria-label="选择本次评分"
          :title="label(selected)"
          :value="selected.id"
          @change="chosen = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="r in rows" :key="r.id" :value="r.id">{{ label(r) }}</option>
        </select>
      </label>
      <label v-if="mode === 'compare' && previous" class="choice"
        ><span>前次</span>
        <select
          aria-label="选择前次评分"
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
        {{ info(selected) }} · {{ selected.bpm }} BPM · 第 {{ selected.left + 1 }}–{{
          selected.right + 1
        }}
        音
      </p>
      <p v-if="invalid" role="status">{{ invalid }}</p>
      <template v-else>
        <p v-if="playbackWarning" role="status">{{ playbackWarning }}</p>
        <template v-if="mode === 'compare'">
          <div v-if="previous && difference" role="group" aria-label="跨次对比">
            <div class="comparison">
              <div><small>前次</small><b>{{ previous.score }}</b></div>
              <ChevronRight :size="18" />
              <div><small>本次</small><b>{{ selected.score }}</b></div>
              <span>{{
                difference.delta === 0
                  ? '持平'
                  : (difference.delta > 0 ? '+' : '') + difference.delta + ' 分'
              }}</span>
            </div>
            <table>
              <thead>
                <tr>
                  <th>达标 / 应奏</th>
                  <th>前次</th>
                  <th>本次</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="[key, name] in dimensions" :key="key">
                  <th>{{ name }}</th>
                  <td v-for="side in ['before', 'after'] as const" :key="side">
                    {{ difference[side][key]
                    }}<template v-if="key !== 'missed' && key !== 'extra'">
                      / {{ difference[side].total }}</template
                    ><template v-else> {{ key === 'missed' ? '个' : '次' }}</template>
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
              <b>逐音变化 · {{ difference.changes.length }}</b>
              <button v-if="focus !== undefined" class="text" @click="emit('clear')">回到整段</button>
            </div>
            <p v-if="!difference.changes.length">
              两遍的问题标记相同。可在谱上点选音符，核对具体偏差。
            </p>
            <button
              v-for="c in difference.changes.slice(0, limit)"
              :key="c.index"
              class="spot"
              :disabled="!!playbackWarning"
              :aria-pressed="focus === c.index"
              @click="point(c.index, '逐音变化')"
            >
              <span
                >{{ where(c.index) }}<small>{{ issues(c.before) }} → {{ issues(c.after) }}</small></span
              >
              <Check v-if="!c.after.length" :size="16" /><ChevronRight v-else :size="16" />
            </button>
            <button v-if="difference.changes.length > limit" class="text" @click="limit += 6">
              更多变化
            </button>
            <div v-if="focus !== undefined" class="measure">
              <b>{{ where(focus) }}</b>
              <p>前次　{{ detail(previous, focus) }}</p>
              <p>本次　{{ detail(selected, focus) }}</p>
            </div>
          </div>
          <div v-else class="empty">
            <b>本次 {{ selected.score }} 分</b>
            <template v-if="previous">
              <p>{{ mismatch(previous, selected) || '有效证据不足' }}，这两遍只展示各自结果。</p>
              <b>前次 {{ previous.score }} 分 · {{ previous.bpm }} BPM</b>
              <p>{{ info(previous) }} · 第 {{ previous.left + 1 }}–{{ previous.right + 1 }} 音</p>
            </template>
            <p v-else>还没有更早的记录。下次按相同条件再练一遍，就能和已保存的评分对比。</p>
          </div>
        </template>
        <template v-else-if="analysis">
          <div class="row subtitle">
            <b>最近 30 天</b><span>{{ analysis.days }} 天 · {{ analysis.total }} 遍</span>
          </div>
          <p>
            只看与参照同条件的最近 10 遍已存评分。同一处问题至少出现 3 遍，占比至少 50%，且跨 2
            天，才列为反复。
          </p>
          <div v-if="!analysis.spots.length" class="empty">
            <b v-if="analysis.days < 2 || analysis.total < 3">还需要跨日练习</b>
            <b v-else>暂未发现反复出现的问题</b>
            <p v-if="analysis.days < 2 || analysis.total < 3">
              至少需要 2 天、3 遍同条件的有效记录。当天重复练习只算一天。
            </p>
          </div>
          <p v-else>由早到晚　● 出现　– 未出现</p>
          <button
            v-for="spot in analysis.spots.slice(0, limit)"
            :key="spot.index + spot.issue"
            :disabled="!!playbackWarning"
            class="weak-spot spot"
            :aria-pressed="focus === spot.index"
            @click="point(spot.index, spot.issue, spot.advice)"
          >
            <span>
              <b>{{ spot.resolved ? '已改善' : '反复' }} · {{ spot.issue }}</b>
              <small>{{ where(spot.index) }}</small>
              <small>{{ spot.total }} 遍中出现 {{ spot.hits }} 遍 · 跨 {{ spot.days }} 天</small>
              <span class="observations">
                <span
                  v-for="(o, i) in spot.observations"
                  :key="i"
                  :class="{ hit: o.hit }"
                  :title="when(o.time) + (o.hit ? ' · ' + spot.issue : ' · 未出现')"
                  >{{ o.hit ? '●' : '–' }}</span
                >
                <small>最近一次 {{ when(spot.last).split(' ')[0] }}</small>
              </span>
              <small>{{ spot.advice }}</small>
            </span>
            <ChevronRight :size="16" />
          </button>
          <button v-if="analysis.spots.length > limit" class="text" @click="limit += 6">
            更多位置
          </button>
        </template>
      </template>
    </template>
    <div v-else class="empty">
      <b>{{ book.busy ? '正在读取评分…' : '还没有评分记录' }}</b>
      <p>
        先在「跟谱练习」开启评分，演奏后在「演奏点评」中保存本次评分。逐音练习和免麦跟练不计入分析。
      </p>
      <p v-if="mode === 'long'">至少跨 2 天、同条件记录 3 遍，才判断哪些位置反复出错。</p>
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
