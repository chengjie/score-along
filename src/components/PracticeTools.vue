<script lang="ts">
import type { PracticeRange } from '../learning/practiceTools'
import type { Mark } from '../learning/scoreFiles'

export type ToolTab = 'focus' | 'sections' | 'instrument' | 'backing' | 'history'
export type Repeats = Pick<Mark, 'loop' | 'repeatCount' | 'restSeconds'>
export type DrillRequest = {
  title: string
  target: PracticeRange
  local: PracticeRange
  whole: PracticeRange
  bpm: number
  settings: Repeats
  cumulative?: boolean
  next?: (PracticeRange | Mark)[]
}
</script>

<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import {
  ArrowUpRight,
  AudioLines,
  BookOpen,
  Bookmark,
  CassetteTape,
  Check,
  ChevronRight,
  ListMusic,
  Play,
  ScanLine,
  Shuffle,
  SlidersHorizontal,
  Wind,
  X,
} from '@lucide/vue'
import { practicePlan, breathHints, drillTempo, practiceHints } from '../learning/practiceTools'
import { inspect } from '../learning/analysis'
import { practicePlan as repeatLabel } from '../learning/scoreModes'
import { scoreMeter } from '../learning/scoreMeter'
import { segments } from '../learning/repertoire'
import { noteGuide, type ScoreInstrument } from '../learning/scoreGuide'
import type { Commentary } from '../learning/critique'
import type { Sheet } from '../learning/scoreFiles'
import type { Reed } from '../music'
import type { ReviewBook } from '../learning/usePracticeHistory'
import PracticeHistory from './PracticeHistory.vue'

const props = defineProps<{
  initial: ToolTab
  book: ReviewBook
  topD: boolean
  sheet: Sheet
  original: number
  bpm: number
  current: number
  left: number
  right: number
  explicit: boolean
  bookmark?: Repeats
  hearing: boolean
  audioError: string
  instrument: ScoreInstrument
  routes: (Reed | null)[]
  sections: PracticeRange[]
  breaths: number[]
  assessment?: { commentary: Commentary; bpm: number }
  review: boolean
  warning: string
  shift: number
  freeOctave: boolean
}>()
const span = defineModel<number>('span', { required: true })
const emit = defineEmits<{
  close: []
  storeSheet: []
  reviewPlaying: [value: boolean]
  listen: [target: PracticeRange, bpm: number]
  stop: []
  start: [request: DrillRequest]
  breath: [index: number]
  record: []
  atlas: [index: number]
}>()

type Choice = PracticeRange & {
  title: string
  tip?: string
  exact?: boolean
  source?: 'score' | 'mark'
  scoredBpm?: number
  mark?: Mark
  cumulative?: boolean
  next?: (PracticeRange | Mark)[]
}
const tabs = [
  ['focus', '专项', '专项练习'],
  ['sections', '分段', '分段练习'],
  ['instrument', '乐器', '乐器辅助'],
  ['backing', '伴奏', '伴奏与回听'],
  ['history', '回顾', '练习回顾'],
] as const
const tab = ref<ToolTab>(props.initial)
const browsingHistory = computed(() => tab.value === 'history')
const historyView = ref<InstanceType<typeof PracticeHistory>>()
const historyFeedback = computed(() => historyView.value?.display)
function stopHistory() {
  historyView.value?.stop()
}
function pickReview(index: number, title: string, detail: string, bpm: number) {
  stopHistory()
  select({ left: index, right: index, title, tip: detail, source: 'score', scoredBpm: bpm })
}
const all = ref(false)
const steps = computed(() => props.sheet.steps)
const full = computed(() => props.left === 0 && props.right === steps.value.length - 1)
const scope = computed(() =>
  all.value ? { left: 0, right: steps.value.length - 1 } : { left: props.left, right: props.right },
)
const inScope = (r: PracticeRange) => r.left <= scope.value.right && r.right >= scope.value.left
const grid = computed(() => scoreMeter(steps.value, 0, steps.value.length - 1))
const measure = (i: number) => steps.value[i].bar
function where(i: number) {
  const s = steps.value[i]
  return '第 ' + s.bar + ' 小节第 ' + grid.value.at(s.start - grid.value.start).beat + ' 拍'
}
function bars(r: PracticeRange) {
  const l = measure(r.left),
    end = measure(r.right)
  return '第 ' + l + (l === end ? '' : '–' + end) + ' 小节'
}
function describe(r: PracticeRange) {
  if (r.left === r.right) return where(r.left)
  return bars(r) + ' · 第 ' + (r.left + 1) + '–' + (r.right + 1) + ' 音'
}
const parts = computed(() => props.sections.filter(inScope))
const firstNumber = computed(() => props.sections.indexOf(parts.value[0]) + 1)
const size = ref(4)
const groups = computed(() => segments(props.sheet, size.value).filter(inScope))
const difficult = computed(() =>
  props.sheet.marks.filter((m) => m.difficult && inScope(m)).sort((a, b) => a.left - b.left),
)
const analysis = computed(() => inspect(steps.value))
const hints = computed(() => practiceHints(steps.value, scope.value, analysis.value))

const source = computed(() => props.assessment?.commentary)
const reviewed = computed<Choice | undefined>(() => {
  const c = source.value
  if (c?.check || !c?.focus) return
  return {
    left: c.focus.index,
    right: c.focus.index,
    title: c.title,
    tip: c.observation,
    source: 'score',
  }
})
const pick = shallowRef<Choice>()
const preparing = computed(
  () => tab.value === 'focus' || tab.value === 'sections' || (browsingHistory.value && !!pick.value),
)
const anchor = ref(props.current)
const context = ref(true)
const speed = ref(props.bpm)
const markTempo = computed(() =>
  !all.value && pick.value?.source !== 'score' ? props.bookmark : undefined,
)
const savedRepeat = computed(() => pick.value?.mark ?? markTempo.value)
const repeats = ref<'once' | 'twice' | 'saved'>('once')
const settings = computed<Repeats>(() => {
  if (repeats.value === 'saved' && savedRepeat.value) return savedRepeat.value
  return repeats.value === 'twice'
    ? { loop: true, repeatCount: 2, restSeconds: 2 }
    : { loop: false, repeatCount: 0, restSeconds: 0 }
})
function select(c: Choice) {
  pick.value = c
  anchor.value = c.left
  context.value = !c.exact
  repeats.value = savedRepeat.value ? 'saved' : 'once'
  speed.value =
    c.mark?.bpm ??
    drillTempo(
      props.original,
      props.bpm,
      c.source === 'score' ? 'score' : markTempo.value ? 'bookmark' : 'manual',
      c.scoredBpm ?? props.assessment?.bpm,
    )
}
function mine() {
  select({
    left: props.left,
    right: props.right,
    title: '我的选段',
    exact: !!props.bookmark || props.right - props.left > 1,
  })
}
function currentPhrase() {
  const r =
    parts.value.find((v) => v.left <= props.current && v.right >= props.current) ?? parts.value[0]
  if (r) {
    select({ ...r, title: '当前乐句', exact: true })
    anchor.value = props.current
  } else pick.value = undefined
}
function initialChoice() {
  anchor.value = props.current
  if (browsingHistory.value || tab.value === 'backing' || tab.value === 'instrument') {
    pick.value = undefined
    return
  }
  if (tab.value === 'sections') return currentPhrase()
  if (reviewed.value && (props.review || !props.explicit) && inScope(reviewed.value))
    return select(reviewed.value)
  if (props.explicit && !all.value) {
    mine()
    anchor.value = props.current
    return
  }
  currentPhrase()
}
initialChoice()
watch([tab, all], initialChoice, { flush: 'sync' })
watch(
  () => [props.left, props.right, props.instrument, props.bpm, props.assessment],
  () => {
    initialChoice()
  },
)
function point(i: number, end = i) {
  if (browsingHistory.value) return historyView.value?.point(i)
  if (tab.value === 'backing') return
  if (Math.min(i, end) < scope.value.left || Math.max(i, end) > scope.value.right) all.value = true
  anchor.value = i
  if (tab.value === 'instrument') return
  const single = i === end
  const left =
    single &&
    i > 0 &&
    !steps.value[i].tieIn &&
    steps.value[i].midi != null &&
    steps.value[i - 1].midi != null
      ? i - 1
      : i
  select({ left, right: end, title: single && left !== i ? '两音衔接' : '手选位置', exact: !single })
  anchor.value = i
}
function seam(i: number) {
  const prev = parts.value[i - 1],
    next = parts.value[i]
  if (!prev || !next) return
  let l = prev.right
  while (l > prev.left && steps.value[l].midi === null) l--
  select({
    left: l,
    right: next.left,
    title: '第 ' + (i + firstNumber.value - 1) + '、' + (i + firstNumber.value) + ' 句衔接',
    tip: '从前一句的尾音连到下一句，保留中间的休止。',
  })
}
function series(index: number) {
  const list = parts.value.slice(0, index + 1)
  const start = list[0]
  if (!start) return
  select({
    ...start,
    title: '逐句累加',
    cumulative: true,
    exact: true,
    next: list.slice(1).map((r) => ({ left: start.left, right: r.right })),
    tip: '每练完一遍，可以从第一句开始多接一句。',
  })
}
function chooseMark(mark: Mark, chain = false) {
  select({
    left: mark.left,
    right: mark.right,
    title: chain ? '难点串练' : mark.name,
    mark,
    exact: true,
    source: 'mark',
    tip: mark.memo,
    next: chain ? difficult.value.slice(1) : undefined,
  })
}
function randomPart() {
  const choices = groups.value.filter(
    (p) => p.left !== pick.value?.left || p.right !== pick.value?.right,
  )
  const g = choices[Math.floor(Math.random() * choices.length)] ?? groups.value[0]
  if (g) select({ ...g, title: '随机起点', exact: true })
}
function calculate(withContext: boolean) {
  const c = pick.value
  if (!c) return
  // A dragged pair may itself be the entire original selection. Let the user
  // explicitly add context in that case without clipping either tied attack.
  const limit =
    props.explicit && !all.value && c.left === props.left && c.right === props.right
      ? { left: 0, right: steps.value.length - 1 }
      : scope.value
  return practicePlan(steps.value, c, limit, props.sections, withContext)
}
const expanded = computed(() => calculate(true))
const exact = computed(() => calculate(false))
const plan = computed(() => (context.value ? expanded.value : exact.value))
const practice = computed(() => plan.value?.local)
const adjustable = computed(
  () =>
    expanded.value?.local.left !== exact.value?.local.left ||
    expanded.value?.local.right !== exact.value?.local.right,
)
const positions = computed(() => {
  const range = practice.value,
    target = plan.value?.target
  if (!range || !target) return []
  const spans = []
  if (range.left < target.left) spans.push(['带入', where(range.left)])
  spans.push([
    '目标',
    where(target.left) + (target.right !== target.left ? ' → ' + where(target.right) : ''),
  ])
  if (range.right > target.right) spans.push(['收尾', where(range.right)])
  return spans
})
const preview = computed(() => {
  if (tab.value === 'instrument') {
    const i = anchor.value
    return { left: i, right: i, targetLeft: i, targetRight: i }
  }
  const p = plan.value,
    r = practice.value
  if (!p || !r) return
  return { ...r, targetLeft: p.target.left, targetRight: p.target.right }
})
const dock = ref<HTMLElement>()
function focusTab() {
  dock.value
    ?.querySelector<HTMLButtonElement>('.tool-tabs [aria-pressed=true]')
    ?.focus({ preventScroll: true })
}
const launch = ref<HTMLButtonElement>()
function focusStart() {
  if (launch.value) launch.value.focus({ preventScroll: true })
  else focusTab()
}
defineExpose({
  preview,
  point,
  focusStart,
  preparing,
  start,
  browsingHistory,
  historyFeedback,
  stopHistory,
})
watch([practice, speed, tab], () => emit('stop'))
const wider = computed(
  () => practice.value && (practice.value.left < props.left || practice.value.right > props.right),
)
function start() {
  const c = pick.value,
    p = plan.value,
    local = practice.value
  if (!p || !local || !c) return
  stopHistory()
  emit('start', {
    title: c.title,
    local,
    target: p.target,
    whole: p.whole,
    bpm: speed.value,
    settings: settings.value,
    cumulative: c.cumulative,
    next: c.next,
  })
}
const canBreathe = computed(() => ['harmonica', 'voice'].includes(props.instrument))
const marked = computed(() => props.sheet.breaths?.includes(anchor.value))
const blocked = computed(
  () =>
    !marked.value &&
    (steps.value[anchor.value].midi === null ||
      steps.value[anchor.value].tieIn ||
      steps.value[anchor.value - 1]?.tieOut),
)
const instrumentNote = computed(() =>
  noteGuide(steps.value[anchor.value], props.instrument, props.shift, props.freeOctave),
)
const air = computed(() =>
  breathHints(steps.value, props.routes, props.bpm, props.breaths, span.value, scope.value),
)
const peak = computed(() => {
  if (props.instrument !== 'harmonica' || !practice.value) return 0
  return breathHints(
    steps.value,
    props.routes,
    speed.value,
    props.breaths,
    span.value,
    practice.value,
  ).reduce((max, h) => Math.max(max, h.seconds ?? 0), 0)
})
const badNotes = computed(() =>
  steps.value.flatMap((n, i) =>
    n.midi !== null && !props.routes[i] && inScope({ left: i, right: i }) ? [i] : [],
  ),
)
const clipped = computed(() => steps.value.slice(scope.value.left, scope.value.right + 1))
const stats = computed(() => (full.value || all.value ? analysis.value : inspect(clipped.value)))
const volume = ref(12)
watch([all, tab, size], () => {
  volume.value = 12
})
</script>
<template>
  <section class="tool-dock" ref="dock" aria-label="练习工具">
    <div class="tool-heading">
      <h3>练习工具</h3>
      <button aria-label="返回跟谱控制" title="关闭工具 · Esc" @click="emit('close')">
        <X :size="17" />
      </button>
    </div>
    <div class="tool-tabs" role="group" aria-label="选择练习工具">
      <button
        v-for="[id, text, label] in tabs"
        :key="id"
        :aria-label="label"
        :title="label"
        :aria-pressed="tab === id"
        @click="tab = id"
      >
        {{ text }}
      </button>
    </div>
    <div class="tool-scroll" :key="tab">
      <slot v-if="tab === 'backing'" />
      <PracticeHistory
        v-else-if="browsingHistory"
        ref="historyView"
        :book="book"
        :steps="steps"
        :instrument="instrument"
        :top-d="topD"
        :shift="shift"
        :free-octave="freeOctave"
        :index="pick?.left"
        @pick="pickReview"
        @clear="pick = undefined"
        @store-sheet="emit('storeSheet')"
        @playing="emit('reviewPlaying', $event)"
      />
      <template v-else>
        <div class="tool-line limits">
          <span>查看范围</span>
          <select v-if="!full" aria-label="查看范围" v-model="all">
            <option :value="false">当前选段 · {{ bars({ left, right }) }}</option>
            <option :value="true">全曲</option>
          </select>
          <b v-else>全曲 · {{ sections.length }} 句</b>
        </div>
        <div v-if="instrument === 'harmonica' && badNotes.length" class="range-advice">
          <p>{{ badNotes.length }} 个音超出口琴音域。{{ warning }}</p>
          <button v-if="tab !== 'instrument'" @click="tab = 'instrument'">
            查看音域<ChevronRight :size="14" />
          </button>
          <template v-else>
            <button v-for="i in badNotes.slice(0, volume)" :key="i" @click="anchor = i">
              {{ where(i) }} · {{ steps[i].name }}
            </button>
            <button v-if="badNotes.length > volume" @click="volume += 12">查看更多位置</button>
          </template>
        </div>
        <template v-if="tab === 'focus'">
          <div v-if="source" class="review">
            <div class="tool-line">
              <b>本遍点评</b><small>{{ source.check ? '先核对' : assessment?.bpm + ' BPM' }}</small>
            </div>
            <button
              v-if="reviewed"
              class="tool-row"
              :aria-pressed="pick?.source === 'score'"
              @click="select(reviewed)"
            >
              <AudioLines :size="17" /><span
                ><strong>{{ source.title }}</strong><small>{{ source.observation }}</small></span
              >
            </button>
            <p v-else>{{ source.title }}。{{ source.suggestion }}</p>
          </div>
          <div class="tool-line section-name"><b>我的练习</b><small>可在谱上点选或拖选</small></div>
          <div class="tool-actions">
            <button @click="currentPhrase"><ListMusic :size="15" />当前乐句</button>
            <button v-if="explicit" @click="mine"><ScanLine :size="15" />我的选段</button>
            <button
              v-else-if="parts.length > 1"
              @click="
                seam(
                  Math.max(
                    1,
                    Math.min(parts.length - 1, parts.findIndex((r) => r.right >= current) + 1),
                  ),
                )
              "
            >
              练衔接
            </button>
          </div>
          <details v-if="difficult.length">
            <summary>难点书签 · {{ difficult.length }} 处</summary>
            <button v-if="difficult.length > 1" class="plain" @click="chooseMark(difficult[0], true)">
              串练全部难点
            </button>
            <button
              v-for="(m, i) in difficult"
              :key="i"
              class="tool-row"
              @click="chooseMark(m)"
              :aria-pressed="pick?.mark === m"
            >
              <Bookmark :size="16" /><span
                ><strong>{{ m.name }}</strong
                ><small>{{ bars(m) }} · {{ m.bpm }} BPM {{ m.memo }}</small></span
              >
            </button>
          </details>
          <div class="tool-line section-name"><b>谱面提示</b><small>{{ hints.length }} 项</small></div>
          <p v-if="!hints.length">这段没有明显的音型提示。试试练这一句或在谱上选一处。</p>
          <div v-for="(h, i) in hints.slice(0, volume)" :key="i" class="hint">
            <button
              class="tool-row"
              @click="select(h)"
              :aria-pressed="pick?.title === h.title && pick.left === h.left"
            >
              <component
                :is="h.kind === 'leap' ? ArrowUpRight : h.kind === 'motif' ? ListMusic : AudioLines"
                :size="17"
              />
              <span
                ><strong>{{ h.title }}{{ h.crossing ? ' · 跨选段' : '' }}</strong
                ><small>{{ h.detail }}</small></span
              >
              <Check v-if="pick?.title === h.title && pick.left === h.left" :size="14" />
            </button>
            <div v-if="pick?.title === h.title && h.related" class="tool-actions variants">
              <button
                v-for="r in h.related.slice(0, volume)"
                :key="r.left"
                :aria-pressed="pick.left === r.left"
                @click="select({ ...r, title: h.title })"
              >
                对照 · 第 {{ measure(r.left) }} 小节
              </button>
            </div>
          </div>
          <button v-if="hints.length > volume" class="plain" @click="volume += 12">更多谱面提示</button>
          <details>
            <summary>音域与拍号 · {{ stats.notes }} 次起音 · {{ stats.rests }} 处休止</summary>
            <p>调号仅提示关系大小调候选。</p>
            <button
              class="plain"
              v-for="s in stats.signatures"
              :key="s.left"
              @click="point(scope.left + s.left)"
            >
              第 {{ s.bar }} 小节 · {{ s.key }} · {{ s.meter }}
            </button>
            <div v-if="stats.high >= 0" class="tool-actions">
              <button v-for="(n, j) in [stats.high, stats.low]" :key="j" @click="point(scope.left + n)">
                {{ j ? '最低' : '最高' }} {{ clipped[n].name }} · {{ clipped[n].bar }} 小节
              </button>
            </div>
          </details>
        </template>
        <template v-else-if="tab === 'sections'">
          <div class="tool-line section-name"><b>自然分句</b><small>按休止与换气划分</small></div>
          <div class="tool-actions">
            <button
              @click="select({ left: 0, right: steps.length - 1, title: '整首练习', exact: true })"
            >
              整首练习
            </button>
            <button v-if="parts.length > 1" @click="series(parts.length - 1)">逐句累加</button>
          </div>
          <div v-for="(r, i) in parts.slice(0, volume)" :key="r.left" class="part-row">
            <button
              class="tool-row"
              :aria-pressed="pick?.left === r.left && pick?.right === r.right"
              @click="
                select({
                  ...r,
                  title: '第 ' + (i + firstNumber) + ' 句',
                  exact: true,
                  next: parts.slice(i + 1),
                })
              "
            >
              <strong>第 {{ i + firstNumber }} 句</strong><small>{{ bars(r) }}</small>
            </button>
            <button
              v-if="i"
              class="plain"
              :aria-label="'练第 ' + (i + firstNumber - 1) + '、' + (i + firstNumber) + ' 句衔接'"
              @click="seam(i)"
            >
              练衔接
            </button>
          </div>
          <button class="plain" v-if="parts.length > volume" @click="volume += 12">更多乐句</button>
          <div class="tool-line section-name">
            <b>按小节分段</b>
            <select aria-label="分句长度" v-model="size">
              <option v-for="n in [1, 2, 4, 8, 16]" :key="n" :value="n">每段 {{ n }} 小节</option>
            </select>
          </div>
          <button class="plain" @click="randomPart"><Shuffle :size="15" />随机起点</button>
          <button
            class="tool-row"
            v-for="(r, i) in groups.slice(0, volume)"
            :key="r.left"
            :aria-pressed="pick?.left === r.left && pick?.right === r.right"
            @click="select({ ...r, title: '第 ' + (i + 1) + ' 段', exact: true })"
          >
            第 {{ i + 1 }} 段 · 小节 {{ r.bar }}
          </button>
          <button v-if="groups.length > volume" class="plain" @click="volume += 12">更多分段</button>
        </template>
        <template v-else>
          <div class="tool-line section-name">
            <b>{{ where(anchor) }}</b><strong>{{ steps[anchor].name }}</strong>
          </div>
          <p v-if="instrumentNote">{{ instrumentNote }}</p>
          <p v-else>点选谱面上的音符查看或调整换气位置。</p>
          <template v-if="canBreathe">
            <button class="breath-button" :disabled="blocked" @click="emit('breath', anchor)">
              <Wind :size="16" />{{ marked ? '取消换气点' : '在此音前换气' }}
            </button>
            <p>
              {{
                blocked
                  ? '请选择起音，不能在休止或延音中间换气。'
                  : '确认后保存到曲谱库，并用于划分乐句。'
              }}
            </p>
            <template v-if="instrument === 'harmonica'">
              <div class="tool-line section-name">
                <b>换气提醒</b><small>{{ air.length }} 处 · {{ bpm }} BPM</small>
              </div>
              <label class="tool-line limit"
                >连续用气时长<input
                  aria-label="连续用气时长"
                  type="range"
                  min="2"
                  max="10"
                  v-model.number="span"
                />{{ span }} 秒</label
              >
              <p>根据谱面和练习速度估算。调整速度后重新计算。</p>
              <button
                v-for="r in air.slice(0, volume)"
                :key="r.right"
                class="tool-row"
                @click="anchor = r.left"
                :aria-pressed="anchor === r.left"
              >
                <Wind :size="16" /><span
                  ><strong>{{ where(r.left) }}</strong><small>{{ r.detail }}</small></span
                >
              </button>
              <button v-if="air.length > volume" class="plain" @click="volume += 12">
                更多换气提醒
              </button>
            </template>
            <template v-else>
              <button
                v-for="i in breaths.filter((i) => inScope({ left: i, right: i }))"
                :key="i"
                class="tool-row"
                @click="anchor = i"
              >
                {{ where(i) }} · 已标记换气
              </button>
            </template>
          </template>
          <button v-if="steps[anchor].midi !== null" class="plain" @click="emit('atlas', anchor)">
            <BookOpen :size="15" />查这个音
          </button>
        </template>
      </template>
    </div>
    <div class="tool-bottom" v-if="preparing">
      <template v-if="plan && practice && pick">
        <div class="tool-line">
          <strong>{{ pick.title }}</strong><small>{{ bars(practice) }}</small>
        </div>
        <small v-if="pick.tip">{{ pick.tip }}</small>
        <label class="tool-line lead" v-if="adjustable">
          <span><input type="checkbox" v-model="context" />带上前后拍</span>
          <small>{{ describe(practice).split(' · ').at(-1) }}</small>
        </label>
        <small v-if="wider" class="warn">本次练习将包含原选段外的音。</small>
        <small v-if="peak" class="warn"
          >预计连续用气 {{ Number(peak.toFixed(1)) }} 秒，可调速或缩短选段。</small
        >
      </template>
      <p v-else>请在谱面选择包含起音的片段。</p>
      <div class="tool-actions shortcuts" v-if="tab === 'focus'">
        <button v-if="steps[anchor].midi !== null" @click="emit('atlas', anchor)">
          <BookOpen :size="14" />查这个音
        </button>
        <button @click="emit('record')"><CassetteTape :size="14" />录音回放</button>
      </div>
    </div>
  </section>
  <section v-if="preparing && plan && practice && pick" class="drill-setup" aria-label="准备专项练习">
    <div class="beats" aria-live="polite">
      <span v-for="[key, value] in positions" :key="key"><b>{{ key }}</b>{{ value }}</span>
      <small v-if="audioError" role="alert">{{ audioError }}</small>
      <small v-else class="silent">免麦跟练 · 预备一小节</small>
    </div>
    <div class="setup-controls">
      <button
        ref="launch"
        class="primary drill"
        aria-keyshortcuts="Space"
        aria-label="开始局部练"
        @click="start"
      >
        <Play :size="16" />开始局部练
      </button>
      <button @click="hearing ? emit('stop') : emit('listen', practice, speed)">
        <AudioLines :size="16" />{{ hearing ? '停止试听' : '试听片段' }}
      </button>
      <label class="tempo">
        <SlidersHorizontal :size="15" />
        <input aria-label="专项练习速度" type="range" v-model.number="speed" min="30" max="200" />
        <b>{{ speed }} BPM</b>
      </label>
      <select aria-label="专项遍数" v-model="repeats">
        <option v-if="savedRepeat" value="saved">书签 · {{ repeatLabel(savedRepeat) }}</option>
        <option value="once">只练一遍</option>
        <option value="twice">两遍，间隔 2 秒</option>
      </select>
      <button class="link cancel" @click="emit('close')">取消</button>
    </div>
  </section>
</template>
<style scoped>
.tool-dock {
  grid-column: 2;
  grid-row: 1 / 3;
  min-height: 0;
  min-width: 0;
  margin: 0 0 9px;
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 14px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  line-height: 1.45;
  --inset: 15px;
  font-variant-numeric: tabular-nums;
}
.tool-dock :is(button, select) {
  font-size: 13px;
  min-height: 30px;
  border-radius: 8px;
  line-height: 1.4;
  color: var(--ink);
  background: var(--surface);
  font-weight: 540;
  padding: 5px 8px;
}
.tool-dock button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.tool-dock button:hover:enabled,
.tool-dock button[aria-pressed='true'],
.tool-dock .breath-button {
  background: var(--sea);
  color: var(--green);
}
.tool-dock :is(p, small) {
  display: block;
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted);
  font-weight: 450;
  overflow-wrap: anywhere;
}
.tool-dock .warn,
.tool-dock .range-advice p {
  color: var(--peach, #94450e);
}
.tool-dock .range-advice {
  margin: 8px 0;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--surface);
}
.tool-dock .range-advice button {
  color: var(--green);
  padding: 3px;
  min-height: 26px;
}
.tool-line,
.tool-heading,
.tool-tabs,
.tool-actions,
.part-row {
  display: flex;
  align-items: center;
  gap: 7px;
}
.tool-line,
.tool-heading {
  justify-content: space-between;
}
.tool-heading {
  padding: 10px var(--inset) 8px;
}
.tool-heading h3 {
  font-size: 17px;
  margin: 0;
  font-weight: 650;
}
.tool-heading button {
  background: transparent;
  color: var(--muted);
  padding: 5px;
}
.tool-tabs {
  margin: 0 var(--inset) 8px;
  background: var(--surface);
  border-radius: 9px;
  padding: 3px;
  gap: 3px;
}
.tool-tabs button {
  flex: 1;
  min-width: 0;
  min-height: 29px;
  padding: 3px 6px;
  white-space: nowrap;
  color: var(--muted);
}
.tool-tabs button[aria-pressed='true'] {
  background: var(--panel);
  color: var(--green);
  box-shadow: 0 1px 3px #22194c12;
  font-weight: 650;
}
.tool-scroll {
  min-height: 0;
  flex: 1;
  padding: 0 var(--inset) 12px;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.limits {
  color: var(--muted);
  border-bottom: 1px solid var(--line);
  padding-bottom: 7px;
  min-height: 34px;
}
.limits select {
  min-width: 0;
  max-width: 72%;
  background: transparent;
}
.section-name {
  margin: 14px 0 7px;
}
.section-name b,
.review b {
  font-size: 14px;
}
.review {
  margin-top: 10px;
}
.review p {
  margin-top: 5px;
}
.tool-actions {
  flex-wrap: wrap;
}
.tool-actions button {
  flex: auto;
}
.tool-row,
.tool-dock .plain {
  background: transparent;
  min-width: 0;
  text-align: left;
}
.tool-dock .tool-row {
  min-height: 39px;
  justify-content: flex-start;
  width: 100%;
  overflow-wrap: anywhere;
  background: transparent;
  gap: 10px;
  padding: 8px 9px;
}
.tool-dock .tool-row svg {
  flex: none;
  color: var(--green);
}
.tool-row span {
  flex: 1;
}
.tool-row[aria-pressed='true'] small {
  color: inherit;
}
.tool-row strong {
  font-weight: 590;
}
.tool-dock .plain {
  color: var(--green);
  white-space: nowrap;
}
.variants button {
  font-size: 12px;
}
.tool-scroll details {
  margin-top: 8px;
  border-top: 1px solid var(--line);
  padding-top: 5px;
}
.tool-scroll summary {
  padding: 7px 0;
  cursor: pointer;
  color: var(--muted);
}
.tool-dock .breath-button {
  width: 100%;
  margin: 10px 0 6px;
}
.tool-dock label {
  font-size: 13px;
  min-height: 25px;
  margin: 4px 0;
  font-weight: 500;
  color: var(--ink);
}
.tool-dock input[type='range'] {
  min-width: 40px;
  flex: 1;
  width: 30%;
  accent-color: var(--accent);
}
.tool-dock .lead span {
  display: flex;
  align-items: center;
  gap: 5px;
}
.tool-bottom {
  padding: 11px var(--inset);
  border-top: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.tool-bottom .tool-line strong {
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 14px;
}
.tool-bottom .tool-line small {
  white-space: nowrap;
}
.tool-bottom > small {
  margin: 4px 0;
}
.drill-setup {
  grid-column: 1/-1;
  grid-row: 3;
  min-width: 0;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 14px;
  padding: 0 12px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.beats,
.setup-controls,
.setup-controls button,
.setup-controls .tempo,
.beats span {
  display: flex;
  align-items: center;
  gap: 8px;
}
.beats {
  min-height: 42px;
  gap: clamp(10px, 2vw, 30px);
  color: var(--muted);
  flex-wrap: wrap;
  padding: 6px 0;
}
.beats b {
  color: var(--green);
  font-weight: 600;
}
.beats small {
  margin-left: auto;
  font-size: 12px;
}
.setup-controls {
  border-top: 1px solid var(--line);
  min-height: 58px;
  gap: 12px;
}
.setup-controls button,
.setup-controls select {
  height: 36px;
  padding: 0 12px;
  background: var(--surface);
  color: var(--ink);
  font-size: 13px;
  border-radius: 9px;
  font-weight: 560;
  max-width: 230px;
  white-space: nowrap;
}
.setup-controls button:hover:enabled {
  color: var(--green);
  background: var(--sea);
}
.setup-controls button.drill {
  height: 40px;
  font-size: 14px;
  background: var(--green);
  color: white;
  font-weight: 650;
  padding-inline: 16px;
}
.setup-controls button.drill:hover:enabled {
  background: var(--green);
  color: white;
  filter: brightness(1.08);
}
:root[data-theme='night'] .setup-controls button.drill,
:root[data-theme='night'] .setup-controls button.drill:hover:enabled {
  color: #1c1534;
}
.setup-controls .tempo {
  flex: 1;
  max-width: 340px;
  min-width: 130px;
  color: var(--muted);
  margin: 0 3px;
}
.tempo input {
  flex: 1;
  width: 0;
  accent-color: var(--accent);
}
.tempo b {
  color: var(--ink);
  min-width: 62px;
  font-weight: 600;
  text-align: right;
}
.setup-controls button.cancel {
  margin-left: auto;
  color: var(--muted);
  background: none;
}
@media (max-width: 1000px) {
  .setup-controls {
    gap: 8px;
  }
  .beats {
    font-size: 12px;
  }
  .setup-controls select {
    max-width: 176px;
  }
}
.shortcuts {
  margin-top: 7px;
}
.shortcuts button {
  background: none;
  color: var(--muted);
  font-size: 12px;
}
@media (max-height: 740px) {
  .tool-dock {
    --inset: 11px;
  }
  .tool-heading {
    padding-block: 6px;
  }
  .tool-tabs {
    margin-bottom: 5px;
  }
  .tool-bottom {
    padding-block: 7px;
  }
  .tool-bottom > small {
    max-height: 36px;
    overflow: auto;
  }
  .shortcuts {
    margin-top: 4px;
  }
  .section-name {
    margin: 9px 0 5px;
  }
}
</style>
