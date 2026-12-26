<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import PerformanceComment from './PerformanceComment.vue'
import { critique } from '../learning/critique'
import { Gauge, AudioLines, X } from '@lucide/vue'
import type { NoteFeedback, ScoreInstrument } from '../learning/scoreGuide'
import type { GradeMode } from '../learning/scoreModes'
import { noteAdvice, noteDetails, noteSummary, scoreFeedback } from '../learning/scoreFeedback'
import { VocalTrace, traceY } from '../learning/vocalTrace'
import { useAudio, selectedInput } from '../audio'
import type { ScoreSamples } from '../learning/scoreInput'
import { WaitCoach, practiceTempo, rampStart, sameScoringContext, rampStep } from '../learning/coach'
import { latency } from '../learning/studio'
import { label } from '../music'
import { compare, Follower, hasShortNotes, targets } from '../learning/follow'
import { atBeat } from '../learning/score'
import {
  registers,
  vocalShift,
  pitchDistance,
  vocalLabel,
  type VocalRegister,
  type VocalSettings,
} from '../learning/vocalShift'
import type { Sheet } from '../learning/scoreFiles'
const props = defineProps<{
  enabled: boolean
  topD: boolean
  mode: GradeMode
  instrument: ScoreInstrument
  currentIndex?: number
  sheet: Sheet
  left: number
  right: number
  bpm: number
  originalBpm?: number
  meterLabel?: string
  leadBeats?: number
  record?: (originMs: number, durationMs: number) => ScoreSamples
  a4: number
  tolerance: number
}>()
const emit = defineEmits<{
  speed: [n: number]
  clock: [options: { origin: number; audible: boolean }]
  active: [v: boolean]
  position: [beat: number]
  errors: [issues: Record<number, string>]
  feedback: [notes: Record<number, NoteFeedback>]
  state: [status: { pending: boolean; running: boolean; ready: boolean }]
  shift: [semitones: number]
  freeOctave: [enabled: boolean]
  standard: []
  closeReport: []
  retry: [left: number, right: number]
}>()
const instrument = computed(() => props.instrument),
  running = ref(false),
  message = ref(''),
  elapsed = ref(0),
  located = ref<number | null>(null)
const voice = computed(() => instrument.value === 'voice')
const register = ref<VocalRegister>('original')
const transpose = ref(0)
const vocal = computed<VocalSettings>(() =>
  voice.value ? { register: register.value, transpose: transpose.value } : {},
)
const shift = computed(() => (voice.value ? vocalShift(register.value, transpose.value) : 0))
const freeOctave = computed(() => voice.value && register.value === 'free')
watch(shift, (n) => emit('shift', n), { immediate: true })
watch(freeOctave, (free) => emit('freeOctave', free), { immediate: true })
const offsets = Array.from({ length: 25 }, (_, n) => n - 12)
const period = computed(() => 60000 / props.bpm)
const from = computed(() => props.sheet.steps[props.left].start)
const duration = computed(() => {
  const end = props.sheet.steps[props.right]
  return (end.start + end.length - from.value) * period.value
})
const context = computed(() => ({
  sheet: props.sheet.id,
  instrument: instrument.value,
  ...vocal.value,
  left: props.left,
  right: props.right,
  bpm: props.bpm,
  a4: props.a4,
  tolerance: props.tolerance,
}))
const result = shallowRef<ReturnType<typeof compare> & typeof context.value>()
const commentary = computed(() => {
  const r = result.value
  return r && critique(props.sheet.steps, r.notes, { ...r, source: 'live', topD: props.topD })
})
const weak = computed(() => {
  const c = commentary.value
  if (!c?.focus || c.check) return
  return { ...c.focus, bar: props.sheet.steps[c.focus.index].bar }
})
const measured = computed(() =>
  reading.value?.hz ? 69 + 12 * Math.log2(reading.value.hz / props.a4) : null,
)
const currentNote = computed(() => (measured.value === null ? '—' : label(Math.round(measured.value))))
const mode = computed(() => props.mode),
  goal = ref(practiceTempo(props.originalBpm ?? props.sheet.bpm)),
  startBpm = ref(rampStart(goal.value)),
  headphones = ref(false),
  hint = ref('')
const smart = computed(() => mode.value === '智能提速')
const streak = ref(0)
const rampLabel = computed(() =>
  streak.value === 3 && props.bpm === goal.value ? '已达到目标速度' : '连续达标 ' + streak.value + '/3',
)
const repair = computed(() => {
  const feedback = commentary.value
  if (!result.value || !feedback?.focus || feedback.check) return
  return { ...feedback.focus, action: feedback.suggestion, bpm: practiceTempo(result.value.bpm * 0.75) }
})
const selected = computed(() => result.value?.notes.find((n) => n.index === props.currentIndex))
const selectedError = computed(() => (selected.value?.issues.length ? selected.value : undefined))
const mistakes = computed(
  () =>
    result.value?.notes.flatMap((n) => {
      if (!n.issues.length) return []
      if (n.index === props.left || !props.sheet.steps[n.index].tieIn) return [n]
      return n.issues.includes('多奏') ? [{ ...n, issues: ['多奏'], cents: null, delay: null }] : []
    }) ?? [],
)
const lag = computed(() => latency(selectedInput.value))
const countUnit = computed(() => (mode.value === '等音慢练' ? 1 : props.sheet.steps[props.left].unit))
const lead = computed(() => (mode.value === '等音慢练' ? 2 : (props.leadBeats ?? 2 * countUnit.value)))
const leadText = computed(() =>
  lead.value > 0 ? lead.value / countUnit.value + ' 拍预备' : '直接开始',
)
let wait: WaitCoach | undefined
const targetIndex = computed(() => {
  if (!running.value) return props.currentIndex ?? props.left
  if (mode.value === '等音慢练') return located.value ?? wait?.current?.index ?? props.left
  return Math.min(
    props.right,
    atBeat(props.sheet.steps, from.value + Math.max(0, elapsed.value - lag.value) / period.value),
  )
})
function targetLabel(i: number) {
  const s = props.sheet.steps[i]
  if (!s) return '—'
  if (!voice.value || s.midi === null || (shift.value === 0 && !freeOctave.value)) return s.name
  return label(s.midi + shift.value, !freeOctave.value)
}
const targetMidi = computed(() => props.sheet.steps[targetIndex.value].midi)
const deviationCents = computed(() => {
  if (targetMidi.value === null || measured.value === null) return null
  return Math.round(
    100 * pitchDistance(measured.value, targetMidi.value + shift.value, freeOctave.value),
  )
})
const deviation = computed(() => {
  const cents = deviationCents.value
  return cents === null ? '' : (cents > 0 ? '+' : '') + cents + ' ¢'
})
let vocalTrace: VocalTrace | undefined
const trace = shallowRef<ReturnType<VocalTrace['push']>>()
let generation = 0,
  promotedTo: number | undefined
const panel = ref<'speed' | 'report'>()
const dialog = ref<HTMLDialogElement>()
function dismiss() {
  if (panel.value === 'report') emit('closeReport')
  dialog.value?.close()
  panel.value = undefined
}
function openPanel(view: NonNullable<typeof panel.value>) {
  panel.value = view
  void nextTick(() => {
    const el = dialog.value
    if (!el) return
    if (!el.open) el.showModal()
    el.scrollTop = 0
  })
}

watch([mode, () => props.enabled], ([activeMode, enabled], [priorMode]) => {
  dismiss()
  clear()
  streak.value = 0
  if (enabled && activeMode === '智能提速' && priorMode !== activeMode) emit('speed', startBpm.value)
})
watch(
  () => props.sheet.id,
  () => {
    dismiss()
    goal.value = practiceTempo(props.originalBpm ?? props.sheet.bpm)
    startBpm.value = rampStart(goal.value)
    headphones.value = false
    register.value = 'original'
    transpose.value = 0
  },
)
function setSpeed(e: Event, field: 'start' | 'goal') {
  const input = e.target as HTMLInputElement
  const value = practiceTempo(input.valueAsNumber, field === 'goal' ? goal.value : startBpm.value)
  if (field === 'start') {
    startBpm.value = Math.min(goal.value, value)
    input.value = String(startBpm.value)
    emit('speed', startBpm.value)
    return
  }
  const automatic =
    startBpm.value === rampStart(goal.value) && props.bpm === startBpm.value && !streak.value
  goal.value = value
  input.value = String(value)
  startBpm.value = automatic ? rampStart(value) : Math.min(startBpm.value, value)
  if (automatic || props.bpm > value) emit('speed', automatic ? startBpm.value : value)
  hint.value = ''
}
function correct() {
  const r = repair.value
  if (!r) return
  dismiss()
  emit('standard')
  emit('retry', r.left, r.right)
  emit('speed', r.bpm)
  void nextTick(() => {
    hint.value = '放慢到 ' + r.bpm + ' BPM · ' + r.action
  })
}
let capturing = false,
  disposed = false
let tracker: Follower | undefined,
  writeSamples: ScoreSamples | undefined,
  origin = 0,
  last: number | undefined
function beforeScoring(now: number) {
  return now < origin - Math.min(280, period.value * 0.48)
}
const { start, stop, reading, problem, pending } = useAudio(
  frame,
  () => {
    // useAudio.stop() is also called while idle, e.g. on a tempo change.
    if (!capturing) return
    capturing = false
    wait = undefined
    vocalTrace = undefined
    trace.value = undefined
    tracker = undefined
    writeSamples = undefined
    running.value = false
    emit('active', false)
  },
  beforeScoring,
  (block, startMs, rate) => writeSamples?.(block, startMs, rate),
)
const busy = computed(() => pending.value || running.value)
const ready = computed(
  () =>
    props.enabled &&
    props.sheet.steps.some(
      (note, index) => index >= props.left && index <= props.right && note.midi !== null,
    ),
)
watch(
  [pending, running, ready],
  ([pending, running, ready]) => {
    emit('state', { pending, running, ready })
  },
  { immediate: true },
)

function toggle() {
  if (capturing || pending.value || running.value) return stop()
  if (!props.enabled || panel.value) return
  void begin()
}
defineExpose({ toggle, stop })

function clear() {
  generation++
  promotedTo = undefined
  stop()
  result.value = undefined
  emit('errors', {})
  emit('feedback', {})
  if (panel.value === 'report') dismiss()
  hint.value = message.value = problem.value = ''
}
watch(context, (now, prior) => {
  if (sameScoringContext(prior, now)) return
  streak.value = 0
  // Keep the previous result on screen when the next speed is set automatically.
  const promoted =
    promotedTo === now.bpm &&
    result.value &&
    sameScoringContext({ ...now, bpm: result.value.bpm }, result.value)
  promotedTo = undefined
  if (!promoted) clear()
})
async function begin() {
  if (!props.enabled || busy.value) return
  if (smart.value && props.bpm > goal.value) {
    emit('speed', goal.value)
    await nextTick()
    if (disposed || !props.enabled || !smart.value || props.bpm !== goal.value || busy.value) return
  }
  clear()
  const ticket = generation
  const { sheet, left, right, bpm, a4 } = props
  const goals = targets(sheet.steps, left, right, bpm, vocal.value)
  if (!goals.length) {
    message.value = '选段只有休止，请加入可演奏的音符。'
    return
  }
  capturing = true
  emit('active', true)
  const shortNotes = mode.value !== '等音慢练' && hasShortNotes(goals)
  if (!(await start(shortNotes)) || ticket !== generation || !capturing) return
  tracker = new Follower(sheet.steps, left, right, bpm, a4, vocal.value)
  if (voice.value) vocalTrace = new VocalTrace()
  located.value = null
  last = undefined
  wait =
    mode.value === '等音慢练'
      ? new WaitCoach(sheet.steps, left, right, props.tolerance, vocal.value)
      : undefined
  hint.value = ''
  // Allow the output context to open before the first headphone click.
  const downbeat = performance.now() + period.value * lead.value + (headphones.value && !wait ? 80 : 0)
  origin = downbeat + lag.value
  if (!wait) writeSamples = props.record?.(origin, duration.value)
  elapsed.value = -period.value * lead.value
  running.value = true
  if (!wait) emit('clock', { origin: downbeat, audible: headphones.value })
  emit('position', from.value)
}
function frame(now: number, hz: number | null) {
  if (!tracker) return
  // Missing the attack is a capture failure. A late delivery whose samples
  // predate the downbeat (including count-in and input latency) is valid.
  const t = now - origin
  elapsed.value = Math.max(-period.value * lead.value, t + lag.value)
  if (beforeScoring(now)) return
  if (last === undefined ? t > 60 : now - last > 400) {
    stop()
    message.value = '采集不连续，本次未计分。'
    return
  }
  last = now
  if (t >= 0 && vocalTrace) trace.value = vocalTrace.push(now, deviationCents.value, targetMidi.value)
  if (wait) {
    if (t < 0) return
    wait.push(t, hz ? 69 + 12 * Math.log2(hz / props.a4) : null)
    if (wait.current) {
      located.value = wait.current.index
      emit('position', props.sheet.steps[located.value].start)
    } else {
      const info =
        '等音完成 · ' +
        wait.goals.length +
        ' 音 · ' +
        wait.errors +
        ' 处曾偏离目标' +
        (voice.value ? ' · ' + vocalLabel(vocal.value) : '') +
        (wait.errors ? ' · 可先单练偏离的音，再连回原句。' : ' · 音高都找到了，可以跟节拍试一次。')
      stop()
      message.value = info
    }
    return
  }
  tracker.push(t, hz, reading.value?.db)
  located.value = tracker.position
  emit('position', from.value + Math.min(duration.value - 0.0001, Math.max(0, t)) / period.value)
  if (t < duration.value) return
  const data = tracker
  stop()
  if (!data.sounds.length || data.observed < duration.value * 0.75) {
    message.value = '没有足够的连续单音，本次未计分。'
    return
  }
  const { sheet, left, right, bpm, tolerance } = props
  const output = compare(sheet.steps, left, right, bpm, tolerance, data.sounds, vocal.value)
  result.value = { ...context.value, ...output }
  if (commentary.value?.check) {
    streak.value = 0
    return
  }
  const { feedback, errors } = scoreFeedback(output.notes)
  emit('errors', errors)
  emit('feedback', feedback)
  if (!smart.value) return
  const progress = rampStep(streak.value, output.score, bpm, goal.value)
  streak.value = progress.streak
  if (progress.next > bpm) {
    promotedTo = progress.next
    hint.value = '连续 3 次达标，下一轮 ' + progress.next + ' BPM。'
    emit('speed', progress.next)
  } else if (!progress.streak) {
    hint.value = '保持 ' + bpm + ' BPM，再练一遍。'
  }
}
function locate(index: number) {
  dismiss()
  emit('position', props.sheet.steps[index].start)
}
function retry(left: number, right: number) {
  dismiss()
  emit('retry', left, right)
}
const progress = computed(() => {
  if (elapsed.value < 0) return '预备 ' + Math.ceil(-elapsed.value / period.value)
  if (mode.value === '等音慢练')
    return (voice.value ? '' : '当前 ' + currentNote.value + ' · ') + '等待正确音高'
  return (
    (voice.value ? '' : '听到 ' + currentNote.value + ' · ') +
    (located.value === null
      ? '等待匹配'
      : '匹配第 ' + props.sheet.steps[located.value].bar + ' 小节 / 第 ' + (located.value + 1) + ' 音')
  )
})
const prompt = computed(() => {
  if (!ready.value) return '选段只有休止，请加入可演奏的音符。'
  if (pending.value) return '正在连接麦克风…'
  if (mode.value === '等音慢练') return '开麦等待正确音高，同音请重新起音。'
  if (smart.value && props.bpm > goal.value) return '高于目标，本次按 ' + goal.value + ' BPM 评分。'
  if (headphones.value)
    return '请戴耳机 · ' + (props.meterLabel ? props.meterLabel + ' · ' : '') + leadText.value
  return (
    leadText.value + (props.record ? ' · 结束后可看点评、回放录音' : ' · 结束后查看演奏点评 · 不录音')
  )
})
function cancel(e: KeyboardEvent) {
  if (e.key === 'Escape' && (capturing || pending.value)) stop()
}
window.addEventListener('keydown', cancel)
onBeforeUnmount(() => {
  disposed = true
  generation++
  dismiss()
  window.removeEventListener('keydown', cancel)
})
</script>
<template>
  <div
    v-if="enabled"
    class="judge"
    :class="{ scoring: running, reviewing: result, vocal: voice, smart }"
  >
    <div v-if="voice" class="voice-line">
      <select aria-label="演唱八度" v-model="register" :disabled="busy">
        <option v-for="(name, key) in registers" :key="key" :value="key">{{ name }}</option>
      </select>
      <select
        aria-label="人声移调"
        title="按半音调整人声评分目标，原谱不变"
        v-model.number="transpose"
        :disabled="busy"
      >
        <option v-for="n in offsets" :value="n" :key="n">
          {{ n ? (n > 0 ? '+' : '') + n + ' 半音' : '不移调' }}
        </option>
      </select>
      <span>目标 <b>{{ targetLabel(targetIndex) }}</b></span>
      <span v-if="running && elapsed >= 0" class="sounding"
        >实唱 <b>{{ currentNote }}</b> {{ deviation }}</span
      >
    </div>
    <svg
      v-if="trace"
      class="pitch-trace"
      viewBox="0 0 160 32"
      preserveAspectRatio="none"
      role="img"
      aria-label="最近 2 秒音准偏差"
    >
      <title>
        中线是目标音，向上偏高，向下偏低。阴影为 ±{{ tolerance }} 音分，图示范围 ±100 音分。
      </title>
      <rect
        x="0"
        width="160"
        :y="traceY(tolerance)"
        :height="32 - 2 * traceY(tolerance)"
        fill="currentColor"
        opacity=".14"
      />
      <path d="M0 16H160" stroke="var(--muted)" stroke-dasharray="3 3" />
      <path
        :d="trace.path"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <circle v-if="trace.y !== null" cx="157" :cy="trace.y" r="2.5" fill="currentColor" />
    </svg>
    <button
      class="ramp compact"
      v-if="smart && !running && !pending"
      @click="openPanel('speed')"
      aria-label="提速设置"
      aria-haspopup="dialog"
      :title="'提速设置 · 目标 ' + goal + ' BPM'"
    >
      <Gauge :size="15" />
      <span><span class="extra">{{ bpm }} BPM · </span>{{ rampLabel }}</span>
    </button>
    <div v-if="result" class="report">
      <b v-if="commentary?.check" role="status">待核对</b
      ><b v-else role="status">本段 {{ result.score }} 分</b>
    </div>
    <span
      v-if="problem || message"
      :role="problem || !message.startsWith('等音完成') ? 'alert' : 'status'"
      class="status"
      :title="problem || message"
      >{{ problem || message }}</span
    >
    <span v-else-if="running" role="status" class="status">{{ progress }}</span>
    <button
      v-else-if="selectedError && !commentary?.check"
      class="status issue"
      aria-haspopup="dialog"
      :title="noteDetails(selectedError) + ' · ' + noteAdvice(selectedError)"
      @click="openPanel('report')"
    >
      <span class="full">第 {{ selectedError.index + 1 }} 音 · {{ noteDetails(selectedError) }}</span>
      <span class="brief">{{ noteSummary(selectedError) }}</span>
    </button>
    <button
      v-else-if="commentary"
      class="status critique-lead"
      aria-haspopup="dialog"
      @click="openPanel('report')"
      :title="[commentary.observation, commentary.suggestion].join(' ')"
    >
      {{ hint || (commentary.focus && !commentary.check ? commentary.observation : commentary.title) }}
    </button>
    <span v-else class="status" :title="hint || '设备补偿 ' + lag + ' ms · 可在录音回放校准'">{{
      hint || prompt
    }}</span>
    <label
      v-if="mode !== '等音慢练' && !running && !pending"
      title="开麦评分时请戴耳机，避免麦克风收进节拍声。"
      class="ears"
    >
      <input type="checkbox" aria-label="耳机节拍" v-model="headphones" />耳机节拍
    </label>
    <template v-if="result">
      <button class="compact quick" v-if="weak" @click="retry(weak.left, weak.right)">
        重练薄弱段 · 第 {{ weak.bar }} 小节
      </button>
      <button class="compact quick" v-if="repair" @click="correct">
        纠错慢练 {{ repair.bpm }} BPM
      </button>
      <button
        class="compact details"
        aria-label="演奏点评"
        @click="openPanel('report')"
        aria-haspopup="dialog"
        title="查看演奏点评与逐音反馈"
      >
        <AudioLines :size="15" /><span>演奏点评</span>
      </button>
      <button class="icon" @click="clear" aria-label="收起评分" title="清除谱上标记">
        <X :size="15" />
      </button>
    </template>
    <dialog
      v-if="panel"
      ref="dialog"
      :aria-label="panel === 'speed' ? '提速设置' : '本次反馈'"
      class="judge-dialog"
      @cancel.prevent="dismiss"
      @click.self="dismiss"
    >
      <section>
        <div class="headline">
          <h3>{{ panel === 'speed' ? '提速设置' : '演奏点评' }}</h3>
          <button
            class="icon"
            :aria-label="panel === 'speed' ? '关闭提速设置' : '关闭反馈'"
            autofocus
            @click="dismiss"
          >
            <X :size="18" />
          </button>
        </div>
        <template v-if="panel === 'speed'">
          <div class="controls">
            <label
              >起始速度
              <input
                aria-label="起始速度"
                type="number"
                min="30"
                :max="goal"
                :value="startBpm"
                @change="setSpeed($event, 'start')"
              />
            </label>
            <label
              >目标速度
              <input
                aria-label="目标速度"
                type="number"
                min="30"
                max="200"
                :value="goal"
                @change="setSpeed($event, 'goal')"
              />
            </label>
            <button v-if="bpm !== startBpm" class="compact" @click="emit('speed', startBpm)">
              恢复起速
            </button>
          </div>
          <strong>{{ bpm }} BPM · {{ rampLabel }}</strong>
          <small
            >本次练习中，同一选段、同一速度连续 3 次达到 85 分，加 5 BPM，最高
            {{ goal }} BPM。每遍结束后手动开始下一轮，切换选段、练习模式或速度后重新计数。</small
          >
        </template>
        <template v-else-if="result">
          <div class="controls">
            <strong v-if="!commentary?.check">本段 {{ result.score }} 分</strong>
            <span>{{ result.bpm }} BPM{{ voice ? ' · ' + vocalLabel(result) : '' }}</span>
            <small>{{
              $slots.recording ? '保存录音不会保存点评。' : '仅显示本次反馈，关闭后不保存。'
            }}</small>
          </div>
          <slot name="recording" />
          <small v-if="hint">{{ hint }}</small>
          <PerformanceComment v-if="commentary" :commentary="commentary">
            <div class="controls" v-if="commentary.focus">
              <button class="compact" @click="locate(commentary.focus.index)">回到谱面定位</button>
              <button v-if="repair" @click="correct" class="compact">
                纠错慢练 {{ repair.bpm }} BPM
              </button>
            </div>
          </PerformanceComment>
          <div
            v-if="
              selectedError && !commentary?.check && selectedError.index !== commentary?.focus?.index
            "
            class="note-tip"
          >
            <b>第 {{ selectedError.index + 1 }} 音 · {{ targetLabel(selectedError.index) }}</b>
            <span>{{ noteDetails(selectedError) }}</span>
            <span>{{ noteAdvice(selectedError) }}</span>
          </div>
          <template v-if="!commentary?.check">
            <h4>逐音反馈</h4>
            <small>点小节选段重练，点错音返回谱面定位。</small>
            <div class="bar-marks">
              <button
                v-for="b in result.bars"
                :key="b.left"
                :class="{ weak: b.score < 75 }"
                @click="retry(b.left, b.right)"
              >
                第 {{ b.bar }} 小节 · {{ b.score }}
              </button>
            </div>
            <template v-if="mistakes.length">
              <small>音分 ¢ 负值偏低、正值偏高。起音 ms 负值抢拍、正值拖拍。</small>
              <div class="mistakes">
                <button
                  v-for="n in mistakes"
                  :key="n.index"
                  @click="locate(n.index)"
                  :aria-current="currentIndex === n.index"
                >
                  <b>第 {{ n.index + 1 }} 音 {{ targetLabel(n.index) }}</b>
                  <span>{{ noteDetails(n) }}</span>
                </button>
              </div>
            </template>
            <small v-else>本段没有检测到错音和节奏偏差。</small>
          </template>
        </template>
      </section>
    </dialog>
  </div>
</template>
<style scoped>
.judge,
.voice-line,
.judge .ears,
.judge .report,
.judge button,
.controls,
.controls label,
.headline {
  display: flex;
  align-items: center;
  gap: 8px;
}
.judge {
  height: 40px;
  min-width: 0;
  color: var(--ink);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  container-type: inline-size;
}
.judge button,
.judge label,
.voice-line,
.judge .report {
  flex-shrink: 0;
}
.judge button,
.judge select,
.judge input {
  font-size: 13px;
}
.judge .compact,
.judge .icon,
.voice-line select,
.controls input {
  height: 29px;
  padding: 3px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  color: inherit;
  background: var(--surface);
}
.voice-line select {
  max-width: 101px;
  padding: 3px 5px;
}
.judge .compact {
  gap: 5px;
  color: var(--green);
}
.judge .icon {
  width: 29px;
  padding: 0;
}
.judge button:enabled:hover {
  border-color: var(--green);
}
.judge label {
  min-height: 0;
  border: none;
  margin: 0;
  gap: 5px;
}
.ears input {
  margin: 0;
  accent-color: var(--green);
}
.voice-line b,
.judge .report b,
.judge-dialog strong {
  color: var(--green);
}
.judge .report {
  background: transparent;
  padding: 0;
}
.judge .status {
  min-width: 0;
  flex: 1;
  text-align: left;
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.voice-line .sounding {
  min-width: 114px;
}
.pitch-trace {
  flex: 0 0 clamp(100px, 22%, 188px);
  height: 32px;
  min-width: 0;
  background: var(--surface);
  border-radius: 6px;
  color: var(--green);
}
.judge.scoring .status {
  color: var(--ink);
}
.judge .issue {
  color: var(--green);
  container-type: inline-size;
}
.judge .issue .brief {
  display: none;
}
@container (width < 340px) {
  .judge .issue .brief {
    display: inline;
  }
  .judge .issue .full {
    display: none;
  }
}
.judge .issue:hover,
.judge .critique-lead:hover {
  text-decoration: underline;
}
.judge [role='alert'] {
  color: #a03c27;
}
:root[data-theme='night'] .judge [role='alert'] {
  color: #ffbfa3;
}
.judge .status:only-child {
  white-space: normal;
}
@container (width < 1170px) {
  .judge.vocal.smart .quick {
    display: none;
  }
}
@container (width < 975px) {
  .judge.smart .quick,
  .judge.vocal .quick {
    display: none;
  }
}
@container stand (width < 875px) {
  .judge {
    gap: 4px;
  }
}
@container (width < 875px) {
  .judge.vocal.smart.reviewing .ramp .extra,
  .judge.vocal.smart.reviewing .details span {
    display: none;
  }
}
@container (width < 780px) {
  .judge .quick {
    display: none;
  }
  .judge.vocal .ramp svg {
    display: none;
  }
}
.judge-dialog {
  margin: auto;
  max-height: 80vh;
  width: min(540px, 84vw);
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 16px;
  white-space: normal;
}
.judge-dialog::backdrop {
  background: #0d0a1b85;
}
.judge-dialog section {
  display: grid;
  gap: 14px;
  padding: 21px;
}
.headline {
  justify-content: space-between;
}
.headline h3 {
  margin: 0;
  font-size: 18px;
}
.judge-dialog small {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.6;
}
.controls,
.bar-marks {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.controls input {
  width: 65px;
  font: inherit;
}
.note-tip {
  display: grid;
  gap: 6px;
  padding: 12px;
  border-radius: 10px;
  background: var(--surface);
}
.note-tip b {
  color: var(--green);
}
.judge-dialog h4 {
  margin: 0;
}
.judge .critique-lead {
  color: var(--ink);
  padding: 0;
}
.judge-dialog .commentary .controls {
  margin-top: 4px;
}
.judge-dialog .commentary .compact {
  background: var(--panel);
}
.bar-marks {
  max-height: 94px;
  overflow-y: auto;
  padding: 3px;
}
.bar-marks button {
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: var(--sea);
  color: var(--green);
}
.bar-marks button.weak {
  background: #f8e3d4;
  color: #884323;
}
:root[data-theme='night'] .bar-marks button.weak {
  background: #482f36;
  color: #ffb393;
}
.mistakes {
  display: grid;
  gap: 5px;
  max-height: 26vh;
  overflow-y: auto;
  padding: 3px;
}
.mistakes button {
  justify-content: space-between;
  text-align: left;
  border: 1px solid transparent;
  background: var(--surface);
  padding: 9px;
  border-radius: 8px;
}
.mistakes button b {
  flex-shrink: 0;
  min-width: 94px;
}
.mistakes button[aria-current='true'] {
  outline: 2px solid var(--green);
}
</style>
