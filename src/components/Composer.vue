<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, nextTick, watch } from 'vue'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  FolderOpen,
  Library,
  Minus,
  NotebookPen,
  Pause,
  PenLine,
  Play,
  Plus,
  Redo2,
  Square,
  Trash2,
  Undo2,
  Repeat2,
  Ellipsis,
  Copy,
  ClipboardPaste,
  AudioLines,
} from '@lucide/vue'
import { Metronome } from './musicIcons'
import { useComposition } from '../learning/useComposition'
import { useCompositionPlayback } from '../learning/compositionPlayback'
import { hasHarmony, markHarmony, harmonyCandidate } from '../learning/compositionHarmony'
import { writeNote, eraseNote, type Note, type CompositionStart } from '../learning/composition'
import {
  beatText,
  beatsOf,
  canTie,
  extendNote,
  joinPhrase,
  selectedNotes,
  splicePhrase,
  wholeRange,
  cutsGroup,
} from '../learning/compositionPhrases'
import type { ScoreInstrument } from '../learning/scoreGuide'
import type { ScoreSpan } from '../learning/useScoreSelection'
import {
  harmonicaOffset,
  numbered,
  keyFor,
  performanceSteps,
  pitchName,
  signature,
} from '../learning/notation'
import { isExtensionDash, readNumbers } from '../learning/editor'
import type { ScoreRevision } from '../learning/scoreRevision'
import type { Sheet } from '../learning/scoreFiles'
import CompositionPaper from './CompositionPaper.vue'
import CompositionPiano from './CompositionPiano.vue'
import CompositionFiles from './CompositionFiles.vue'
import CompositionActions from './CompositionActions.vue'
import ScoreEditor from './ScoreEditor.vue'
import RevisionEditor from './RevisionEditor.vue'
import CompositionHarmony from './CompositionHarmony.vue'
import LeaveDialog from './LeaveDialog.vue'

const props = defineProps<CompositionStart & { a4: number; topD: boolean; fromPractice?: boolean }>()
const emit = defineEmits<{
  back: []
  saved: [sheet: Sheet, revision?: ScoreRevision]
  practice: [sheet: Sheet, instrument: ScoreInstrument, range: Partial<ScoreSpan>, draftId: string]
}>()
const editor = useComposition(props.fresh, props.source, props.resumeId, props.start)
const { draft, music, plan, fixed, move, edit, canSave, saving, failed, message, past, future } = editor
const title = computed({ get: () => draft.value.name, set: editor.rename })
const staff = ref(true),
  numbers = ref(true),
  zoom = ref(100),
  audible = ref(false)
const paper = ref<InstanceType<typeof CompositionPaper>>()
const piano = ref<InstanceType<typeof CompositionPiano>>()
const files = ref<InstanceType<typeof CompositionFiles>>()
const actions = ref<InstanceType<typeof CompositionActions>>()
const advanced = ref<InstanceType<typeof ScoreEditor>>()
const writing = ref(false)
const instrument = computed({
  get: () => draft.value.instrument ?? 'piano',
  set: (instrument) => editor.configure({ instrument }),
})
const harmonicaShift = computed(() => harmonicaOffset(instrument.value, editor.tonicOctave.value))
// The virtual instrument hands off the sounding pitch. The paper, including
// an unconfirmed candidate, always works in written pitches.
const candidate = ref(
  props.start?.candidate === undefined ? undefined : props.start.candidate - harmonicaShift.value,
)
const tuning = computed({
  get: () => draft.value.tuning ?? 'standard',
  set: (tuning) => editor.configure({ tuning }),
})
const base = ref(1),
  dotted = ref(false)
const length = computed(() => base.value * (dotted.value ? 1.5 : 1))
const selected = computed(() =>
  music.value.selected && music.value.end === undefined
    ? music.value.notes[music.value.cursor]
    : undefined,
)
const shortcuts = computed(
  () => !!selected.value && (props.fromPractice || fixed.value || piano.value?.collapsed),
)
const phrase = computed(() => music.value.end !== undefined)
const fragment = computed(() => selectedNotes(music.value))
const hasDot = computed(() =>
  selected.value ? [0.375, 0.75, 1.5, 3, 6].includes(selected.value.length) : dotted.value,
)
function toggleDot() {
  const n = selected.value ? selected.value.length / (hasDot.value ? 1.5 : 1) : base.value
  setDuration(n, !hasDot.value)
}
const cursor = computed(() => plan.value.first[music.value.cursor])
const currentStep = computed(() => plan.value.steps[cursor.value])
const fifths = computed(() => currentStep.value?.fifths ?? keyFor(music.value.root))
const name = (m: number | null) => (m === null ? '休止' : pitchName(m, fifths.value))
const lastSelected = computed(() =>
  music.value.selected ? plan.value.first[(music.value.end ?? music.value.cursor) + 1] - 1 : undefined,
)
const selection = computed(() =>
  phrase.value ? { left: cursor.value, right: lastSelected.value! } : undefined,
)
const spanLabel = computed(() => {
  const span = selection.value
  if (!span) return ''
  const a = plan.value.steps[span.left].bar
  const b = plan.value.steps[span.right].bar
  return '第 ' + a + (a === b ? '' : '–' + b) + ' 小节 · ' + beatText(beatsOf(fragment.value)) + ' 拍'
})
const loop = ref(false)
const marked = computed(() => hasHarmony(editor.notes.value))
const harmonyLayer = ref(marked.value)
const harmonyEnabled = ref(false)
const harmonyVolume = ref(30)
const editingHarmony = ref<number>()
const harmonyError = ref('')
// A selected long note can have a separate symbol on a later fragment.
const selectedPart = shallowRef<{ music: typeof music.value; step: number }>()
const harmonyIndex = computed(
  () =>
    editingHarmony.value ??
    (selected.value
      ? selectedPart.value?.music === music.value
        ? selectedPart.value.step
        : cursor.value
      : undefined),
)
watch(
  () => draft.value.id,
  () => {
    harmonyLayer.value = marked.value
    harmonyEnabled.value = false
    harmonyVolume.value = 30
  },
)
const listenMode = ref<'auto' | 'from' | 'all'>('auto')
const playRange = computed(() => {
  if (listenMode.value === 'all') return
  if (listenMode.value === 'from' && cursor.value < plan.value.steps.length)
    return { left: cursor.value, right: plan.value.steps.length - 1 }
  return selection.value
})
const { playing, paused, index, holdBeat, toggle, stop, previewing, previewChord, stopChord } =
  useCompositionPlayback({
    steps: () => performanceSteps(plan.value.steps, harmonicaShift.value),
    bpm: () => music.value.bpm,
    a4: () => props.a4,
    audible: () => audible.value,
    tone: () => instrument.value,
    range: () => playRange.value,
    loop: () => loop.value,
    harmony: () => marked.value && harmonyEnabled.value,
    harmonyVolume: () => harmonyVolume.value,
    onError: (text) => {
      if (editingHarmony.value !== undefined) harmonyError.value = text
      else message.value = text
    },
  })
const currentBeat = computed(() => {
  const { steps } = plan.value
  if (fixed.value) {
    const step = steps[index.value >= 0 ? index.value : cursor.value]
    if (step) return '第 ' + step.bar + ' 小节 · 第 ' + beatText(1 + step.offset / step.unit) + ' 拍'
  }
  const last = steps.at(-1)
  const time =
    steps[
      index.value >= 0
        ? index.value
        : ((harmonyLayer.value ? harmonyIndex.value : undefined) ?? cursor.value)
    ]?.start ?? (last ? last.start + last.length : 0) + music.value.gap
  return (
    '第 ' +
    (Math.floor(time / music.value.beats) + 1) +
    ' 小节 · 第 ' +
    beatText((time % music.value.beats) + 1) +
    ' 拍'
  )
})
const target = computed(() =>
  index.value >= 0
    ? (plan.value.steps[index.value]?.midi ?? -1)
    : (candidate.value ?? selected.value?.midi ?? -1),
)
const prompt = shallowRef<{ title: string; text: string; label: string; run: () => void }>()
function confirmAction() {
  const run = prompt.value?.run
  prompt.value = undefined
  run?.()
  focusPaper()
}
function focusPaper() {
  void nextTick(() => paper.value?.focus())
}
function toggleHarmonyLayer() {
  harmonyLayer.value = !harmonyLayer.value
  message.value = ''
  if (!fixed.value && harmonyLayer.value && !marked.value && !selected.value) {
    message.value = music.value.notes.length ? '选中一个音或休止符来添加和弦' : '先写一个音或休止符'
  }
}
function openHarmony(i?: number) {
  if (saving.value) return
  if (i === undefined || !plan.value.steps[i]) {
    message.value =
      cursor.value >= plan.value.steps.length ? '先写一个音或休止符' : '请先选中一个音或休止符'
    return
  }
  prepareLeave()
  harmonyError.value = ''
  editingHarmony.value = i
}
function closeHarmony() {
  stopChord()
  editingHarmony.value = undefined
  focusPaper()
}
function commitHarmony(symbol: string | undefined, enabled: boolean) {
  const i = editingHarmony.value
  if (i === undefined) return
  stopChord()
  try {
    const updated = markHarmony(music.value, i, symbol, plan.value)
    if (updated !== music.value && !edit(updated)) {
      harmonyError.value = message.value
      return
    }
    if (symbol && selected.value && plan.value.origins[i] === music.value.cursor)
      selectedPart.value = { music: music.value, step: i }
    harmonyEnabled.value = enabled && marked.value
    closeHarmony()
  } catch (e) {
    harmonyError.value = (e as Error).message
  }
}
function toggleHarmony() {
  harmonyEnabled.value = !harmonyEnabled.value
  message.value = ''
  if (harmonyEnabled.value && !plan.value.steps.some((s) => harmonyCandidate(s.harmony)))
    message.value = '现有和弦可保留，暂不支持试配。'
}
function finishInput(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return
  e.preventDefault()
  paper.value?.focus()
}
function focusControls(e: MouseEvent) {
  if (e.button !== 0 || !(e.target as Element).closest('button')) return
  // Commit the tempo and title before the next click without stealing the
  // following Space/Enter from the score or switching the instrument key map.
  e.preventDefault()
  paper.value?.focus()
}
function clearCandidate() {
  candidate.value = undefined
  message.value = ''
}
function release() {
  writing.value = false
  piano.value?.reset()
}
function prepareLeave() {
  stop()
  listenMode.value = 'auto'
  release()
  clearCandidate()
}
// A failed draft is newer than the copy on disk. Keep it mounted while the
// user decides whether to retry, stay, or explicitly abandon those edits.
const pendingLeave = shallowRef<() => void>()
const confirmLoss = ref(false)
const retryFailed = ref(false)
function guardLeave(run: () => void) {
  if (!failed.value) return false
  if (!pendingLeave.value) {
    confirmLoss.value = retryFailed.value = false
    pendingLeave.value = run
  }
  return true
}
function stay() {
  if (confirmLoss.value) confirmLoss.value = false
  else {
    pendingLeave.value = undefined
    focusPaper()
  }
}
function continueLeave(discard: boolean) {
  if (discard && !confirmLoss.value) {
    confirmLoss.value = true
    return
  }
  if (discard) editor.discardFailed()
  else editor.persist()
  if (failed.value) {
    retryFailed.value = true
    return
  }
  const run = pendingLeave.value
  pendingLeave.value = undefined
  run?.()
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (!failed.value && !saving.value) return
  event.preventDefault()
  event.returnValue = true
}
function audition(mode?: 'all' | 'from') {
  if (mode) stop()
  if (!paused.value && !playing.value) listenMode.value = mode ?? 'auto'
  release()
  clearCandidate()
  toggle()
}
function setMode(write: boolean) {
  stop()
  clearCandidate()
  if (write && music.value.selected) move((music.value.end ?? music.value.cursor) + 1)
  writing.value = write
}
function history(redo = false) {
  prepareLeave()
  editor.undo(redo)
  focusPaper()
}
function setMeter(beats: number) {
  if (beats === music.value.beats) return
  prepareLeave()
  const run = () => edit({ beats, gap: 0 })
  if (!music.value.notes.length) {
    run()
    return
  }
  const tail = plan.value.steps.at(-1)!
  const bars = Math.ceil((tail.start + tail.length) / beats)
  prompt.value = {
    title: '更改拍号',
    text: '按 ' + beats + '/4 重新排为 ' + bars + ' 小节。保留各音时值，跨小节长音自动添加延音线。',
    label: '确认重排',
    run,
  }
}
function numberInput(e: Event, kind: 'root' | 'beats' | 'bpm') {
  const el = e.target as HTMLInputElement | HTMLSelectElement
  const value = Number(el.value)
  if (kind === 'beats') setMeter(value)
  else if (kind === 'root') {
    prepareLeave()
    edit({ root: value })
  } else if (el.value && Number.isFinite(value)) {
    const bpm = Math.max(30, Math.min(200, Math.round(value)))
    if (bpm !== music.value.bpm) edit({ bpm })
  }
  el.value = String(music.value[kind])
  if (kind !== 'bpm' && !prompt.value) focusPaper()
}
function selectNote(i: number) {
  const at = plan.value.origins[i]
  if (at === undefined) return
  prepareLeave()
  move(at, true)
  selectedPart.value = { music: music.value, step: i }
  const midi = music.value.notes[at].midi
  if (midi !== null) piano.value?.preview(midi)
}
function selectRange(left: number, right: number) {
  const { origins, first } = plan.value
  if (origins[left] === undefined || origins[right] === undefined) return
  prepareLeave()
  const range = wholeRange(music.value.notes, origins[left], origins[right])
  move(range.first, true, 0, range.last)
  if (first[range.first] !== left || first[range.last + 1] - 1 !== right)
    message.value = '已扩选以保留完整连音'
}
function changePhrase(kind: 'repeat' | 'delete' | 'tie') {
  prepareLeave()
  try {
    const m = music.value
    edit(
      kind === 'tie'
        ? joinPhrase(m)
        : splicePhrase(m, kind === 'repeat' ? fragment.value : [], kind === 'delete'),
    )
  } catch (e) {
    message.value = (e as Error).message
  }
}
function fillBar() {
  const m = music.value
  const length = actions.value?.remaining
  if (length)
    edit(
      writeNote(
        { ...m, cursor: m.notes.length, end: undefined, selected: false, gap: 0 },
        { midi: null, length },
      ),
    )
}
function practice(sheet: Sheet, instrument: ScoreInstrument) {
  const range = fragment.value.some((n) => n.midi !== null) ? selection.value : undefined
  emit('practice', sheet, instrument, range ?? {}, draft.value.id)
}
function position(i: number, gap = 0) {
  if (fixed.value) return selectNote(Math.min(i, plan.value.steps.length - 1))
  const at = plan.value.origins[i] ?? music.value.notes.length
  stop()
  piano.value?.reset()
  clearCandidate()
  move(at, false, at === music.value.notes.length ? gap : 0)
}
function write(note: Note) {
  stop()
  const m = music.value
  const old = selected.value
  if (phrase.value) return
  if (!old && cutsGroup(m.notes, m.cursor)) {
    message.value = '请在完整连音组之前或之后插入。'
    return
  }
  if (
    old &&
    !fixed.value &&
    ((old.tuplet === 3 && old.length !== note.length) ||
      (old.tieMarks?.length && old.length !== note.length) ||
      (old.midi !== note.midi &&
        (old.chord?.includes(note.midi ?? -1) || (note.midi === null && old.chord?.length))))
  ) {
    message.value = '为保留连音或附加音，请选择整组修改。'
    return
  }
  const commit = () => {
    clearCandidate()
    if (edit(writeNote(music.value, note)) && old?.fingering && old.midi !== note.midi)
      message.value = '已移除原音指法。'
  }
  if (music.value.gap) {
    prompt.value = {
      title: '中间有空拍',
      text: '在这个位置写入，会先补 ' + beatText(music.value.gap) + ' 拍休止。取消后可点谱尾继续写。',
      label: '补休止并写入',
      run: commit,
    }
  } else commit()
}
function playNote(midi: number) {
  if (playing.value || phrase.value) return
  if (paused.value) stop()
  clearCandidate()
  if (writing.value) write({ midi, length: length.value })
  else candidate.value = midi
}
function staffPitch(midi: number, i: number, gap = 0) {
  position(i, gap)
  piano.value?.preview(midi)
  playNote(midi)
}
function applyCandidate() {
  if (candidate.value === undefined) {
    if (!writing.value && !phrase.value) message.value = '先试一个音'
    return
  }
  if (selected.value?.midi === candidate.value) return
  write({ midi: candidate.value, length: selected.value?.length ?? length.value })
}
function rest() {
  if (phrase.value) return
  const old = selected.value
  if (old) {
    if (old.midi === null) return
    prompt.value = {
      title: '改为休止符',
      text: '保留这个音原来的 ' + old.length + ' 拍。',
      label: '改为休止',
      run: () => write({ midi: null, length: old.length }),
    }
  } else write({ midi: null, length: length.value })
}
function setDuration(n: number, dot = false) {
  base.value = n
  dotted.value = dot
  if (selected.value && length.value !== selected.value.length)
    write({ ...selected.value, length: length.value })
}
function addBeat() {
  if (playing.value) return
  if (candidate.value !== undefined) {
    message.value = '请先确认试音或按 Esc 取消，再加增时线。'
    return
  }
  try {
    const { result, index } = extendNote(music.value)
    stop()
    if (edit(result))
      message.value =
        '第 ' + (index + 1) + ' 个音已延长至 ' + beatText(result.notes[index].length) + ' 拍'
  } catch (e) {
    message.value = (e as Error).message
  }
}
// Changing a degree in a selected note keeps its octave and local key.
// New notes still use the tonic selected for the score.
function degree(n: number) {
  const step = currentStep.value
  if (!selected.value || !step) return
  if (!n) {
    if (step.midi !== null) write({ midi: null, length: selected.value.length })
    return
  }
  const key = fifths.value
  const octave = editor.tonicOctave.value
  const base = 12 * (octave + 1) + (key === -7 ? -1 : (key * 7 + 120) % 12)
  const midi = base + 12 * numbered(step, octave).oct + [0, 2, 4, 5, 7, 9, 11][n - 1]
  if (midi < 0 || midi > 127) {
    message.value = '音高超出范围。'
    return
  }
  if (midi !== step.midi) write({ midi, length: selected.value.length })
  piano.value?.preview(midi)
}
function hearSelected() {
  const midi = selected.value?.midi
  if (midi == null) return
  prepareLeave()
  piano.value?.preview(midi)
}
function shift(delta: number) {
  const old = selected.value
  if (old?.midi == null) return
  const midi = old.midi + delta
  if (midi < 0 || midi > 127) {
    message.value = '音高超出范围。'
    return
  }
  write({ ...old, midi })
  piano.value?.preview(midi)
}
function remove() {
  if (fixed.value) {
    message.value = '此谱保留原小节，可把音符改为休止符。'
    return
  }
  const m = music.value
  const at = m.selected ? m.cursor : m.cursor - 1
  if (!phrase.value && !m.gap && at >= 0 && (cutsGroup(m.notes, at) || cutsGroup(m.notes, at + 1))) {
    message.value = '请选中完整连音组后删除。'
    return
  }
  if (at < 0 && !m.gap) return
  prepareLeave()
  const run = () => (phrase.value ? changePhrase('delete') : edit(eraseNote(m)))
  if (!m.gap && hasHarmony(m.notes.slice(at, (m.end ?? at) + 1))) {
    prompt.value = {
      title: phrase.value ? '删除选段' : '删除音符',
      text: '附在此处的和弦标记也会删除。可通过撤销恢复。',
      label: '确认删除',
      run,
    }
  } else run()
}
function multiple() {
  clearCandidate()
  message.value = writing.value ? '请松键后再写下一个音。' : '请单独弹一个音，再按回车写入。'
}
function library(practice = false, copy = false) {
  if (!canSave.value || saving.value) return
  prepareLeave()
  files.value?.save(practice, copy)
}
function keydown(e: KeyboardEvent) {
  if (saving.value || e.isComposing || e.defaultPrevented || e.altKey || prompt.value) return
  if (e.metaKey || e.ctrlKey) {
    const k = e.key.toLowerCase()
    if ((k === 'c' && music.value.selected) || (k === 'v' && actions.value?.hasCopy) || k === 'a') {
      e.preventDefault()
      if (!e.repeat) {
        if (fixed.value && k !== 'a') return
        if (k === 'c') actions.value?.copy()
        else if (k === 'v') actions.value?.paste()
        else if (plan.value.steps.length) selectRange(0, plan.value.steps.length - 1)
      }
      return
    }
    if (k === 's' || k === 'z') {
      e.preventDefault()
      if (!e.repeat) {
        if (k === 's') library(false, e.shiftKey)
        else history(e.shiftKey)
      }
    }
    return
  }
  if (e.key === 'Escape') {
    e.preventDefault()
    if (playing.value || paused.value) stop()
    else if (writing.value) release()
    else if (candidate.value !== undefined) {
      clearCandidate()
      piano.value?.reset()
    } else if (piano.value?.mapped) release()
    else if (music.value.selected || music.value.gap) position(cursor.value)
    focusPaper()
    return
  }
  if ((e.key === 'Enter' || e.code === 'Space') && (e.target as HTMLElement)?.closest('button')) return
  if (e.code === 'Space') {
    e.preventDefault()
    if (shortcuts.value && !playing.value && !paused.value) {
      if (!e.repeat) hearSelected()
      return
    }
    if (!e.repeat && plan.value.steps.length) audition()
    return
  }
  piano.value?.keydown(e)
  if (e.defaultPrevented || e.shiftKey) return
  // The mapped piano handles Minus for octave changes before score shortcuts.
  if (isExtensionDash(e.key) || e.code === 'NumpadSubtract') {
    e.preventDefault()
    if (!e.repeat) addBeat()
    return
  }
  const m = music.value
  if (
    !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(
      e.key,
    ) &&
    !/^[0-7]$/.test(e.key)
  )
    return
  e.preventDefault()
  if (e.repeat && !e.key.startsWith('Arrow')) return
  if (e.key === 'Enter') applyCandidate()
  else if (e.key === 'Backspace' || e.key === 'Delete') remove()
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    const next = e.key === 'ArrowLeft' ? m.cursor - 1 : (m.end ?? m.cursor) + (m.selected ? 1 : 0)
    if (next === m.notes.length) position(plan.value.steps.length)
    else if (next >= 0) selectNote(plan.value.first[next])
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') shift(e.key === 'ArrowUp' ? 1 : -1)
  else if (shortcuts.value) degree(Number(e.key))
  else if (e.key === '0') rest()
  else {
    const midi = readNumbers(e.key, editor.inputRoot.value)[0].midi!
    piano.value?.preview(midi)
    playNote(midi)
  }
}
function resetView() {
  prepareLeave()
  loop.value = false
  base.value = 1
  dotted.value = false
  focusPaper()
}
function hidden() {
  if (document.hidden) prepareLeave()
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload)
  window.addEventListener('blur', prepareLeave)
  document.addEventListener('visibilitychange', hidden)
  if (props.initialMode) actions.value?.open(props.initialMode === 'scan' ? '识别五线谱' : '输入简谱')
  else focusPaper()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', beforeUnload)
  window.removeEventListener('blur', prepareLeave)
  document.removeEventListener('visibilitychange', hidden)
})
defineExpose({
  saving,
  prepareLeave,
  keydown,
  audioBusy: computed(() => playing.value || previewing.value),
  guardLeave,
})
</script>
<template>
  <section class="composer" aria-label="曲谱编辑器" :aria-busy="saving" :inert="saving">
    <div class="compose-head" data-tauri-drag-region="deep">
      <slot />
      <button class="back" @click="emit('back')" :aria-label="fromPractice ? '返回练习' : '返回上一页'">
        <ArrowLeft :size="15" />
        <h1 tabindex="-1">{{ fromPractice ? '返回练习' : '返回' }}</h1>
      </button>
      <input
        class="title"
        aria-label="作品名称"
        maxlength="90"
        v-model="title"
        placeholder="未命名"
        @keydown.enter="finishInput"
      />
      <button
        class="icon edit-introduction"
        aria-label="编辑介绍"
        title="编辑曲谱介绍"
        aria-haspopup="dialog"
        @click="
          prepareLeave();
          files?.introduce()
        "
      >
        <NotebookPen :size="16" /><span>介绍</span>
      </button>
      <button v-if="failed" class="error" @click="editor.persist">
        <CircleAlert :size="14" />草稿未保存 · 重试
      </button>
      <span v-else class="state"
        ><CircleCheck v-if="draft.clean || draft.modified" :size="14" />{{
          draft.clean ? '曲谱已保存' : draft.modified ? '草稿已自动保存' : '新建曲谱'
        }}</span
      >
      <div class="end tools-row">
        <button
          class="icon"
          aria-label="撤销"
          title="撤销 ⌘Z"
          :disabled="!past.length"
          @click="history()"
        >
          <Undo2 :size="17" />
        </button>
        <button
          class="icon"
          aria-label="重做"
          title="重做 ⇧⌘Z"
          :disabled="!future.length"
          @click="history(true)"
        >
          <Redo2 :size="17" />
        </button>
        <i />
        <button class="box store" :disabled="!canSave" @click="library()">
          <Library :size="15" />保存
        </button>
        <button class="action" :disabled="!canSave" @click="library(true)">
          <Play :size="15" />{{ fromPractice ? '保存并返回练习' : '练习' }}
        </button>
        <button
          v-if="fromPractice"
          class="box"
          :disabled="!canSave || failed"
          @click="library(false, true)"
        >
          另存副本
        </button>
        <button
          v-else
          class="box"
          aria-label="我的草稿"
          title="我的草稿与新建曲谱"
          @click="
            prepareLeave();
            files?.browse()
          "
        >
          <FolderOpen :size="16" />草稿<ChevronDown :size="12" />
        </button>
        <button
          class="icon"
          aria-label="更多操作"
          title="导入曲谱、识别五线谱、整曲移调、导出与打印"
          @click="actions?.open('更多操作')"
        >
          <Ellipsis :size="18" />
        </button>
      </div>
    </div>
    <div class="tools-row display" @mousedown="focusControls">
      <button class="box" :aria-pressed="staff" :disabled="!numbers" @click="staff = !staff">
        <Check v-if="staff" :size="14" />五线谱
      </button>
      <button class="box" :aria-pressed="numbers" :disabled="!staff" @click="numbers = !numbers">
        <Check v-if="numbers" :size="14" />简谱
      </button>
      <button
        v-if="!fixed || marked"
        class="box"
        :aria-pressed="harmonyLayer"
        @click="toggleHarmonyLayer"
      >
        <Check v-if="harmonyLayer" :size="14" />和弦
      </button>
      <button
        v-if="harmonyLayer && !fixed"
        class="box"
        aria-label="设置和弦"
        aria-haspopup="dialog"
        @click="openHarmony(harmonyIndex)"
      >
        <template v-if="harmonyIndex !== undefined && plan.steps[harmonyIndex]?.harmony"
          >编辑和弦</template
        >
        <template v-else>添加和弦</template>
      </button>
      <i />
      <span v-if="fixed" class="meter-note" title="保留原谱的拍号、调号和小节线"
        >保留原小节 · 可改音高和时值</span
      >
      <button
        v-if="!fixed"
        class="box"
        :title="draft.raw ? '继续编辑未插入的简谱' : undefined"
        @click="actions?.open('输入简谱')"
      >
        输入简谱<i v-if="draft.raw" class="pending" />
      </button>
      <button
        v-if="!fixed"
        class="box"
        aria-haspopup="dialog"
        title="单音、歌词、表情、和弦附加音与声部"
        @click="
          prepareLeave();
          advanced?.open()
        "
      >
        高级编辑
      </button>
      <button v-if="!fixed && actions?.hasCopy" class="box" @click="actions?.paste()">
        <ClipboardPaste :size="14" />粘贴
      </button>
      <span class="end"></span>
      <span v-if="fixed && currentStep"
        >1 = {{ signature[7 + fifths] }} · {{ currentStep.beats ?? 4 }}/{{ 4 / currentStep.unit }}</span
      >
      <label v-if="!fixed" class="box"
        >1 =
        <select aria-label="简谱主音" :value="music.root" @change="numberInput($event, 'root')">
          <option v-for="i in 12" :key="i" :value="i + 59">{{ signature[7 + keyFor(i + 59)] }}</option>
        </select>
      </label>
      <label v-if="!fixed" class="box"
        ><select aria-label="拍号" :value="music.beats" @change="numberInput($event, 'beats')">
          <option v-for="v in [2, 3, 4, 5, 6]" :key="v" :value="v">{{ v }}/4</option>
        </select></label
      >
      <div class="box scale">
        <button aria-label="缩小谱面" :disabled="zoom <= 80" @click="zoom -= 10">
          <Minus :size="14" /></button
        ><button @click="zoom = 100" title="恢复谱面大小">{{ zoom }}%</button
        ><button aria-label="放大谱面" :disabled="zoom >= 160" @click="zoom += 10">
          <Plus :size="14" />
        </button>
      </div>
    </div>

    <CompositionPaper
      ref="paper"
      :steps="plan.steps"
      :fixed="fixed"
      :cursor="cursor"
      :selected="editingHarmony ?? (music.selected ? cursor : -1)"
      :end="editingHarmony === undefined ? lastSelected : undefined"
      :gap="music.gap"
      :playing="index"
      :hold-beat="holdBeat"
      :harmony="harmonyLayer"
      :harmony-index="harmonyIndex"
      :staff="staff"
      :numbers="numbers"
      :tonic-octave="editor.tonicOctave.value"
      :zoom="zoom"
      :beats="music.beats"
      :fifths="fifths"
      @position="position"
      @select="selectNote"
      @harmony="openHarmony"
      @range="selectRange"
      @pitch="staffPitch"
      @pointerdown.capture="piano?.reset()"
    />
    <div class="tools-row listen panel-box" @mousedown="focusControls">
      <button class="action" :disabled="!plan.steps.length" @click="audition()">
        <component :is="playing ? Pause : Play" :size="16" />{{
          playing ? '暂停' : paused ? '继续' : phrase ? '试听选段' : '试听'
        }}
      </button>
      <label class="box play-options" title="选择试听范围">
        <ChevronDown :size="14" />
        <select
          aria-label="试听范围"
          :disabled="!plan.steps.length"
          @change="
            (e) => {
              const s = e.target as HTMLSelectElement
              audition(s.value as 'all' | 'from')
              s.value = ''
              focusPaper()
            }
          "
        >
          <option value="" disabled selected>试听范围</option>
          <option value="from" :disabled="cursor >= plan.steps.length">从当前音听</option>
          <option value="all">听全曲</option>
        </select>
      </label>
      <button class="box" aria-label="停止试听" :disabled="!playing && !paused" @click="stop">
        <Square :size="13" fill="currentColor" />
      </button>
      <button
        class="box"
        aria-label="循环"
        :aria-pressed="loop"
        :disabled="!plan.steps.length"
        @click="loop = !loop"
      >
        <Repeat2 :size="16" />循环
      </button>
      <i />
      <label class="box bpm"
        ><input
          type="number"
          min="30"
          max="200"
          aria-label="创作速度"
          :value="music.bpm"
          @change="numberInput($event, 'bpm')"
          @keydown.enter="finishInput"
        />
        BPM</label
      >
      <button class="box" aria-label="创作节拍器" :aria-pressed="audible" @click="audible = !audible">
        <Metronome :size="16" />节拍器
      </button>
      <template v-if="marked">
        <button
          class="box"
          aria-label="随谱试听和声"
          title="随谱试听和声"
          :aria-pressed="harmonyEnabled"
          @click="toggleHarmony"
        >
          <AudioLines :size="16" />和声
        </button>
        <input
          v-if="harmonyEnabled"
          type="range"
          min="0"
          max="100"
          v-model.number="harmonyVolume"
          class="harmony-volume"
          aria-label="和声音量"
          :aria-valuetext="harmonyVolume + '%'"
          :title="'和声音量 ' + harmonyVolume + '%'"
        />
      </template>
      <span class="feedback" role="status" :title="message || editor.legacyWarning.value">{{
        message ||
        editor.legacyWarning.value ||
        (playing
          ? (loop ? '循环 · ' : '') +
            (listenMode === 'all'
              ? '全曲'
              : listenMode === 'from'
                ? '从当前音听'
                : phrase
                  ? '选段'
                  : '正在试听')
          : paused
            ? '已暂停'
            : !music.notes.length
              ? '先弹一个音，按回车写下来'
              : music.gap
                ? '待补 ' + music.gap + ' 拍休止'
                : !canSave
                  ? '写入一个旋律音后就能开始练习'
                  : '')
      }}</span>
      <strong class="end" aria-label="谱面位置">{{ currentBeat }}</strong>
    </div>
    <div class="panel-box input-panel">
      <div class="tools-row inputbar" @mousedown="focusControls">
        <template v-if="phrase">
          <strong>{{ spanLabel }}</strong><i />
          <span v-if="fixed">可循环试听，点选单音修改</span>
          <template v-else>
            <button class="action" @click="changePhrase('repeat')">重复一次</button>
            <button class="box" @click="actions?.copy()"><Copy :size="14" />复制</button>
            <button class="box" @click="actions?.open('选段移调')">选段移调</button>
            <button class="box" v-if="canTie(fragment)" @click="changePhrase('tie')">连为长音</button>
            <button class="box" @click="setMode(true)">在选段后写入</button>
            <button class="box end" aria-label="删除选段" @click="remove"><Trash2 :size="15" /></button>
          </template>
        </template>
        <template v-else>
          <div v-if="!fixed" class="modes">
            <button :aria-pressed="!writing" @click="setMode(false)">试弹</button>
            <button :aria-pressed="writing" @click="setMode(true)"><PenLine :size="14" />写入</button>
          </div>
          <i v-if="!fixed" />
          <template v-if="selected">
            <strong
              >已选 <span class="revision-pitch">{{ currentStep?.name ?? name(selected.midi) }}</span> ·
              {{ beatText(selected.length) }} 拍</strong
            >
            <button
              class="box"
              aria-label="降低半音"
              :disabled="selected.midi === null"
              @click="shift(-1)"
            >
              ♭
            </button>
            <button
              class="box"
              aria-label="升高半音"
              :disabled="selected.midi === null"
              @click="shift(1)"
            >
              ♯
            </button>
          </template>
          <template v-if="!selected || candidate === undefined">
            <button
              v-for="v in [0.25, 0.5, 1, 2, 4]"
              :key="v"
              class="box duration"
              :disabled="selected?.tuplet === 3"
              :aria-pressed="selected ? selected.length === v : base === v"
              @click="setDuration(v)"
            >
              {{ v === 0.25 ? '¼' : v === 0.5 ? '½' : v }} 拍
            </button>
            <button
              class="box"
              :aria-pressed="hasDot"
              :disabled="
                !!selected &&
                (selected.tuplet === 3 ||
                  ![0.25, 0.375, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6].includes(selected.length))
              "
              @click="toggleDot"
            >
              · 附点
            </button>
            <button
              class="box"
              aria-label="增时线"
              :title="piano?.mapped ? '增时线 · 延长一拍' : '增时线 · 延长一拍（-）'"
              :aria-keyshortcuts="piano?.mapped ? undefined : '-'"
              :disabled="
                playing || candidate !== undefined || !!music.gap || (!music.selected && !music.cursor)
              "
              @click="addBeat"
            >
              <Minus :size="14" />增时
            </button>
            <button class="box" :disabled="!!selected?.chord?.length" @click="rest">
              {{ selected ? '改为休止' : '休止' }}
            </button>
          </template>
          <template v-if="candidate !== undefined">
            <strong class="end"
              >{{ candidate === selected?.midi ? '音高相同' : harmonicaShift ? '谱面' : '试音' }}
              {{ name(candidate) }}</strong
            >
            <button class="action" :disabled="candidate === selected?.midi" @click="applyCandidate">
              {{ selected ? '替换此音' : '写入此音' }}
            </button>
          </template>
          <template v-else-if="selected && !fixed"
            ><button class="box end" aria-label="删除音符" @click="remove"><Trash2 :size="15" /></button
          ></template>
          <small v-else class="end"
            >{{ piano?.mapped ? '乐器键位' : '简谱键位' }} · {{ length }} 拍</small
          >
        </template>
      </div>
      <RevisionEditor
        v-if="shortcuts && currentStep"
        :step="currentStep"
        :tonic-octave="editor.tonicOctave.value"
        :first="music.cursor === 0"
        :last="music.cursor === music.notes.length - 1"
        @mousedown="focusControls"
        @move="selectNote(plan.first[music.cursor + $event])"
        @degree="degree"
        @shift="shift"
        @hear="hearSelected"
      />
      <CompositionPiano
        ref="piano"
        :initial-collapsed="fromPractice"
        :fixed="fixed"
        :harmonica-shift="harmonicaShift"
        :key="draft.id"
        v-model:instrument="instrument"
        v-model:tuning="tuning"
        :initial-slide="start?.slide"
        :initial-base="start?.base"
        :initial-string="start?.stringNo"
        :top-d="topD"
        @change="prepareLeave"
        @transpose="actions?.open(phrase ? '选段移调' : '整曲移调')"
        :a4="a4"
        :writing="writing"
        :disabled="saving"
        :target="target"
        @note="playNote"
        @multiple="multiple"
        @message="message = $event"
      />
    </div>
    <CompositionFiles
      ref="files"
      :editor="editor"
      :top-d="topD"
      :from-practice="fromPractice"
      @saved="(sheet) => emit('saved', sheet, editor.revision.value)"
      @practice="practice"
      @return="emit('back')"
      @locate="selectNote(plan.first[$event])"
      @opened="resetView"
      @focus="focusPaper"
      @recover="guardLeave"
    />
    <ScoreEditor ref="advanced" :editor="editor" @focus="focusPaper" />
    <CompositionActions
      ref="actions"
      :from-practice="fromPractice"
      :editor="editor"
      :top-d="topD"
      @focus="focusPaper"
      @prepare="prepareLeave"
      @fill="fillBar"
      @opened="resetView"
    />
    <CompositionHarmony
      v-if="editingHarmony !== undefined"
      :step="plan.steps[editingHarmony]"
      :index="editingHarmony"
      :tonic="music.root"
      :position="currentBeat"
      :enabled="harmonyEnabled"
      :previewing="previewing"
      :error="harmonyError"
      @listen="previewChord"
      @stop="stopChord"
      @confirm="commitHarmony"
      @close="closeHarmony"
    />
    <LeaveDialog
      v-if="pendingLeave"
      :key="Number(confirmLoss)"
      :title="confirmLoss ? '确认放弃未保存的更改？' : undefined"
      :warning="
        confirmLoss
          ? '将丢失上次成功保存后的更改。已入库的作品不受影响。'
          : retryFailed
            ? '仍无法保存。请检查可用空间，或留在此页，从更多操作导出 MusicXML。'
            : '草稿未保存，内容仍在。可重试后继续，或留在此页导出 MusicXML。'
      "
      :alternative="confirmLoss ? undefined : '重试'"
      :discard-label="confirmLoss ? '确认放弃' : '放弃未保存更改'"
      @stay="stay"
      @alternative="continueLeave(false)"
      @discard="continueLeave(true)"
    />
    <LeaveDialog
      v-else-if="prompt"
      :title="prompt.title"
      :warning="prompt.text"
      :discard-label="prompt.label"
      @stay="prompt = undefined"
      @discard="confirmAction"
    />
  </section>
</template>

<style scoped>
.composer {
  display: grid;
  grid-template-rows: auto auto minmax(0, 1fr) auto auto;
  gap: 8px;
  height: 100%;
  max-width: none;
  font-size: 13px;
  white-space: nowrap;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.compose-head,
.tools-row,
.modes,
.box,
.scale {
  display: flex;
  align-items: center;
  gap: 7px;
}
.compose-head {
  min-height: 53px;
  border-bottom: 1px solid var(--line);
  gap: 12px;
}
.back {
  color: var(--muted);
  gap: 4px;
}
.back h1 {
  font-size: 14px;
  font-weight: 560;
  letter-spacing: 0;
}
.title {
  font: inherit;
  font-size: 19px;
  font-weight: 680;
  min-width: 90px;
  width: clamp(110px, 16vw, 290px);
  text-overflow: ellipsis;
  padding: 4px 6px;
  border: 1px solid transparent;
  border-radius: var(--control-radius);
  color: var(--ink);
  background: none;
}
.title:hover,
.title:focus {
  background: var(--surface);
  border-color: var(--line);
}
.state,
.feedback,
.edit-introduction,
.back {
  color: var(--muted);
}
.state,
.error {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}
.state svg {
  color: var(--success);
}
.error {
  color: var(--danger);
  text-decoration: underline;
}
.end {
  margin-left: auto;
}
.tools-row i {
  height: 20px;
  width: 1px;
  background: var(--line);
  margin: 0 5px;
}
.tools-row i.pending {
  background: var(--green);
  width: 6px;
  height: 6px;
  border-radius: 50%;
  margin: 0;
}
.icon,
.box,
.action,
.modes button,
.back {
  gap: 5px;
  font-size: 13px;
  border-radius: var(--control-radius);
  min-height: var(--control-height);
  padding: 0 10px;
  line-height: 1.2;
}
.icon,
.back {
  padding: 0 6px;
}
.box {
  background: var(--surface);
  border: 1px solid var(--line);
}
.icon:enabled:hover,
.back:hover,
.box:enabled:hover,
.modes button:enabled:hover,
.scale button:enabled:hover {
  color: var(--green);
  background: var(--sea);
}
.box[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
  opacity: 1;
}
.action,
.modes button[aria-pressed='true'] {
  color: var(--on-primary);
  background: var(--green);
  font-weight: 650;
}
.action {
  padding: 0 14px;
}
.action:enabled:hover {
  filter: brightness(1.08);
}
.display select {
  color: inherit;
  font-weight: 580;
}
.display .box {
  min-height: 29px;
  font-size: 12px;
}
.display button.box {
  min-width: 66px;
}
.scale {
  gap: 0;
  padding: 0 2px;
}
.scale button {
  height: 28px;
  min-width: 28px;
  border-radius: 6px;
}
.scale button:nth-child(2) {
  width: 46px;
  color: var(--green);
}
.panel-box {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-sm);
  min-width: 0;
}
.listen,
.inputbar {
  padding: 8px 10px;
}
.listen .action {
  min-width: 83px;
}
.harmony-volume {
  width: clamp(56px, 7vw, 96px);
  min-width: 0;
  padding: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
.play-options {
  position: relative;
  padding: 0 6px;
}
.play-options select {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
}
.play-options:focus-within {
  outline: 2px solid var(--accent);
}
.composer :deep(dialog) {
  white-space: normal;
}
.listen strong,
.inputbar strong {
  color: var(--green);
  font-size: 13px;
}
.listen strong {
  padding-right: 6px;
}
.feedback {
  padding-left: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bpm input {
  width: 49px;
  text-align: right;
  font: inherit;
  font-size: 14px;
  font-weight: 640;
  color: var(--ink);
  background: none;
  border: none;
  padding: 0;
}
.modes {
  background: var(--surface);
  border-radius: 9px;
  padding: 2px;
  gap: 1px;
}
.modes button {
  min-width: 65px;
  min-height: 28px;
}
.duration {
  min-width: 48px;
}
.inputbar small {
  padding-right: 5px;
  font-size: 12px;
}
.meter-note {
  color: var(--muted);
}
.input-panel {
  overflow: hidden;
}
@media (max-width: 1160px) {
  .display {
    gap: 4px;
  }
  .display .box {
    padding: 0 6px;
  }
  .inputbar {
    gap: 5px;
  }
  .inputbar .box {
    padding: 0 7px;
  }
  .compose-head {
    gap: 7px;
  }
  .title {
    width: 145px;
  }
}
@media (max-height: 720px) {
  .composer {
    gap: 6px;
  }
  .compose-head {
    min-height: 49px;
  }
  .listen,
  .inputbar {
    padding: 6px 9px;
  }
}
@media (max-width: 900px) {
  .edit-introduction span,
  .inputbar small,
  .state {
    display: none;
  }
  .modes button {
    min-width: 50px;
  }
  .tools-row i {
    margin: 0 1px;
  }
}
</style>
