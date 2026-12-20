<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import {
  ArrowLeft,
  AudioLines,
  Check,
  ChevronLeft,
  ChevronRight,
  Redo2,
  Square,
  Undo2,
} from '@lucide/vue'
import ScorePaper from './ScorePaper.vue'
import LeaveDialog from './LeaveDialog.vue'
import { useDemo } from '../learning/demo'
import { numbered, signature, writtenLength } from '../learning/notation'
import { reviseScore, type ScoreChange, type ScoreRevision } from '../learning/scoreRevision'
import type { Sheet } from '../learning/scoreFiles'
import type { ScoreInstrument } from '../learning/scoreGuide'
import type { Tone } from '../tones'

const props = defineProps<{
  sheet: Sheet
  position: number
  bpm: number
  instrument: ScoreInstrument
  tone: Tone
  a4: number
  stored: boolean
  commit: (revision: ScoreRevision, copy: boolean) => Promise<void>
}>()
const emit = defineEmits<{ cancel: [] }>()
const paper = ref<InstanceType<typeof ScorePaper>>()
const { play, stop, active: hearing, error: audioError } = useDemo()
const confirming = ref(false)
const saving = ref(false)
const error = ref('')
const original = props.sheet.steps
// Edit in original note coordinates. A longer note may render as several
// tied pieces, all of which must address the same edit and undo together.
type Changes = Map<number, ScoreChange>
type Snapshot = { changes: Changes; index: number }
const changes = shallowRef<Changes>(new Map())
const previous = shallowRef<Snapshot[]>([])
const next = shallowRef<Snapshot[]>([])
const preview = shallowRef(reviseScore(original, changes.value))
const index = ref(props.position)
const selected = ref(preview.value.first[index.value])
const current = computed(() => preview.value.steps[selected.value])
const length = computed(() => changes.value.get(index.value)?.length ?? original[index.value].length)
const dirty = computed(() => changes.value.size > 0)
const modified = computed(() => {
  const set = new Set<number>()
  for (const i of changes.value.keys())
    for (let n = preview.value.first[i]; n <= preview.value.last[i]; n++) set.add(n)
  return set
})
const degree = computed(() => numbered(current.value))
const key = computed(() => current.value.fifths ?? 0)
const tonic = computed(() => signature[key.value + 7].replace('b', '♭').replace('#', '♯'))
const durations = [
  [0.25, '¼', '四分之一拍'],
  [0.5, '½', '半拍'],
  [1, '1', '1 拍'],
  [1.5, '1½', '1.5 拍'],
  [2, '2', '2 拍'],
  [3, '3', '3 拍'],
  [4, '4', '4 拍'],
] as const
const adjustments = [
  [-12, '−8', '降八度'],
  [-1, '♭', '降半音'],
  [1, '♯', '升半音'],
  [12, '+8', '升八度'],
] as const
const info = computed(() => {
  const s = original[index.value]
  if (s.tuplet === 3) return '三连音需保留整组时值，可调整音高'
  if (s.tieIn || s.tieOut) return '延音线两端的音高会一起调整'
  if (preview.value.last[index.value] !== preview.value.first[index.value])
    return current.value.midi === null ? '休止符已跨小节拆分' : '已跨小节延音，时值为合计拍数'
  if (s.chord?.length) return '当前调整和弦主音'
  return '点谱选音 · ← → 切换 · 空格试听'
})
defineExpose({ dirty, stop })
onMounted(() => paper.value?.focus())

function clear() {
  stop()
  error.value = audioError.value = ''
}
function select(i: number) {
  if (saving.value || !preview.value.steps[i]) return
  clear()
  selected.value = i
  index.value = preview.value.origins[i]
  paper.value?.follow()
}
function move(delta: number) {
  const n = preview.value.first[index.value + delta]
  if (n !== undefined) select(n)
}
function show(state: Snapshot) {
  const result = reviseScore(original, state.changes)
  changes.value = state.changes
  preview.value = result
  select(result.first[state.index])
  paper.value?.focus()
}
function modify(patch: Partial<ScoreChange>) {
  if (saving.value) return
  clear()
  const i = index.value
  let from = i,
    to = i
  if (patch.midi !== undefined) {
    while (from > 0 && original[from].tieIn && original[from - 1].tieOut) from--
    while (to + 1 < original.length && original[to].tieOut && original[to + 1].tieIn) to++
  }
  const before = changes.value
  const updated = new Map(before)
  for (let n = from; n <= to; n++) {
    const { midi, length } = original[n]
    const change = { midi, length, ...before.get(n), ...patch }
    if (change.midi === midi && change.length === length) updated.delete(n)
    else updated.set(n, change)
  }
  try {
    show({ changes: updated, index: i })
    previous.value = [...previous.value.slice(-49), { changes: before, index: i }]
    next.value = []
  } catch (e) {
    error.value = (e as Error).message
  }
}
function undo(redo = false) {
  const [from, to] = redo ? [next, previous] : [previous, next]
  const state = from.value.at(-1)
  if (!state || saving.value) return
  to.value = [...to.value, { changes: changes.value, index: state.index }]
  from.value = from.value.slice(0, -1)
  show(state)
}
function transpose(delta: number) {
  const midi = current.value.midi
  if (midi !== null && midi + delta >= 0 && midi + delta <= 127) modify({ midi: midi + delta })
}
function setDegree(n: number) {
  if (!n) {
    if (current.value.midi !== null) modify({ midi: null })
    return
  }
  // The numbered octave starts on the written tonic. C-flat 4 is B3.
  const base = key.value === -7 ? 59 : 60 + ((key.value * 7 + 120) % 12)
  const midi = base + degree.value.oct * 12 + [0, 2, 4, 5, 7, 9, 11][n - 1]
  if (midi !== current.value.midi) modify({ midi })
}
function hear() {
  if (hearing.value) return stop()
  if (current.value.midi === null || saving.value) return
  const single = {
    ...current.value,
    length: length.value,
    start: 0,
    chord: undefined,
    tieIn: false,
    tieOut: false,
  }
  void play([single], 0, 0, props.bpm, props.a4, props.tone)
}
function cancel() {
  if (saving.value) return
  clear()
  if (dirty.value) confirming.value = true
  else emit('cancel')
}
async function save(copy = false) {
  if (saving.value || !dirty.value) return
  clear()
  saving.value = true
  try {
    await props.commit(preview.value, copy)
  } catch {
    error.value = '未能保存，修改仍在。请检查本机存储空间后重试。'
  } finally {
    saving.value = false
  }
}
function keys(e: KeyboardEvent) {
  if (e.isComposing || e.altKey || e.defaultPrevented || saving.value || confirming.value) return
  const command = e.metaKey || e.ctrlKey
  if (command && e.key.toLowerCase() === 'z') undo(e.shiftKey)
  else if (command && e.key.toLowerCase() === 's') void save(props.stored && e.shiftKey)
  else if (command || e.shiftKey) return
  else if (e.key === 'Escape') {
    if (hearing.value) stop()
    else cancel()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') move(e.key === 'ArrowLeft' ? -1 : 1)
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') transpose(e.key === 'ArrowUp' ? 1 : -1)
  else if (/^[0-7]$/.test(e.key)) setDegree(Number(e.key))
  else if (e.code === 'Space' && !(e.target as HTMLElement).closest('button:not([data-note])')) {
    if (!e.repeat) hear()
  } else return
  e.preventDefault()
}
</script>
<template>
  <section class="revision" aria-label="编辑当前曲谱" @keydown="keys">
    <div class="score-head revision-head" data-tauri-drag-region="deep">
      <slot />
      <button class="back" aria-label="取消编辑" :disabled="saving" @click="cancel">
        <ArrowLeft :size="16" />取消
      </button>
      <div class="document">
        <h2 :title="sheet.name">{{ sheet.name }}</h2>
        <span role="status">{{
          dirty ? '已修改 ' + changes.size + ' 个音 · 未保存' : '编辑曲谱'
        }}</span>
      </div>
      <div class="history">
        <button
          aria-label="撤销"
          title="撤销 · ⌘Z"
          :disabled="saving || !previous.length"
          @click="undo()"
        >
          <Undo2 :size="16" />撤销
        </button>
        <button
          aria-label="重做"
          title="重做 · ⇧⌘Z"
          :disabled="saving || !next.length"
          @click="undo(true)"
        >
          <Redo2 :size="16" />重做
        </button>
      </div>
      <button
        v-if="stored"
        class="copy"
        :disabled="saving || !dirty"
        title="保留原谱，另存副本并继续练习"
        @click="save(true)"
      >
        另存副本
      </button>
      <button
        class="primary commit"
        :disabled="saving || !dirty"
        :title="stored ? '更新曲库中的这首谱 · ⌘S' : '保存到我的曲谱 · ⌘S'"
        @click="save()"
      >
        <Check :size="16" />{{ saving ? '正在保存…' : '保存并继续练习' }}
      </button>
    </div>
    <ScorePaper
      ref="paper"
      :instrument="instrument"
      :steps="preview.steps"
      :left="0"
      :right="preview.steps.length - 1"
      :current="selected"
      :edited-notes="modified"
      :errors="{}"
      :picking="false"
      :judging="false"
      :running="false"
      @seek="select"
    />
    <div class="edit-panel" :inert="saving">
      <div class="note-summary">
        <button aria-label="上一个音" title="上一个音 · ←" :disabled="index === 0" @click="move(-1)">
          <ChevronLeft :size="16" />
        </button>
        <span class="where">第 {{ current.bar }} 小节 · 第 {{ selected + 1 }} 音</span>
        <button
          aria-label="下一个音"
          title="下一个音 · →"
          :disabled="index === original.length - 1"
          @click="move(1)"
        >
          <ChevronRight :size="16" />
        </button>
        <strong class="revision-pitch">{{ current.midi === null ? '休止' : current.name }}</strong>
        <span class="length">{{ writtenLength(length) }} 拍</span>
        <button
          class="audition"
          :disabled="current.midi === null"
          @click="hear"
          :title="'按 ' + bpm + ' BPM 试听当前音 · 空格'"
        >
          <Square v-if="hearing" :size="15" fill="currentColor" /><AudioLines v-else :size="16" />
          {{ hearing ? '停止试听' : '试听此音' }}
        </button>
        <span v-if="audioError || error" role="alert">{{ error || audioError }}</span>
        <span class="hint" v-else>{{ info }}</span>
      </div>
      <div class="pitch-row">
        <span class="key">1 = {{ tonic }}</span>
        <div class="degrees" role="group" aria-label="简谱音级">
          <button
            v-for="n in 7"
            :key="n"
            :aria-label="'音级 ' + n"
            :aria-pressed="degree.text === String(n)"
            @click="setDegree(n)"
          >
            {{ n }}
          </button>
          <button
            title="休止符 · 0"
            aria-label="休止符"
            :disabled="!!current.chord?.length"
            :aria-pressed="current.midi === null"
            @click="setDegree(0)"
          >
            0 <small>休</small>
          </button>
        </div>
        <div class="adjustments" role="group" aria-label="音高调整">
          <button
            v-for="[delta, symbol, name] in adjustments"
            :key="delta"
            :title="name"
            :aria-label="name"
            :disabled="current.midi === null || current.midi + delta < 0 || current.midi + delta > 127"
            @click="transpose(delta)"
          >
            <b>{{ symbol }}</b><span>{{ name }}</span>
          </button>
        </div>
      </div>
      <div class="duration-row">
        <span class="key" title="以四分音符为一拍">时值</span>
        <div class="lengths" role="group" aria-label="时值（四分音符为一拍）">
          <button
            v-for="[value, text, name] in durations"
            :key="value"
            :aria-label="name"
            :disabled="current.tuplet === 3"
            :aria-pressed="length === value"
            @click="length !== value && modify({ length: value })"
          >
            {{ text }}<small>拍</small>
          </button>
        </div>
        <span class="note-info">♩ = 1 拍 · {{ bpm }} BPM</span>
      </div>
    </div>
    <LeaveDialog
      v-if="confirming"
      title="放弃这次修改？"
      warning="修改尚未保存，放弃后将回到原谱继续练习。"
      discard-label="放弃修改"
      @stay="confirming = false"
      @discard="emit('cancel')"
    />
  </section>
</template>
<style scoped>
.revision {
  flex: 1 1 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
.revision > .reader {
  flex: 1 1 0;
}
.revision-head,
.history,
.note-summary,
.pitch-row,
.duration-row,
.degrees,
.lengths,
.adjustments {
  display: flex;
  align-items: center;
  gap: 6px;
}
.revision-head {
  min-height: 42px;
  white-space: nowrap;
}
.document {
  flex: 1;
  min-width: 0;
}
.revision-head h2 {
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 17px;
}
.document span,
.hint,
.note-info {
  color: var(--muted);
  font-size: 12px;
}
.history {
  gap: 0;
  border-right: 1px solid var(--line);
  padding-right: 7px;
  margin-right: 2px;
}
.revision button {
  font-size: 13px;
  font-weight: 560;
  padding: 0 10px;
  border-radius: 8px;
  height: 34px;
  gap: 5px;
  white-space: nowrap;
}
.revision button:disabled {
  opacity: 0.43;
}
.revision button:not(.primary):hover:enabled {
  color: var(--green);
  background: var(--sea);
}
.revision button.back {
  color: var(--muted);
  padding-left: 0;
}
.revision button.commit {
  padding-inline: 14px;
  color: white;
  background: var(--green);
}
:root[data-theme='night'] .revision button.commit {
  color: #1c1534;
}
.revision button.commit:enabled:hover {
  filter: brightness(1.08);
}
.edit-panel {
  padding: 8px 14px 12px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  display: grid;
  gap: 8px;
  font-size: 13px;
  box-shadow: 0 2px 8px #09072c05;
}
.note-summary {
  border-bottom: 1px solid var(--line);
  padding-bottom: 7px;
  gap: 5px;
}
.note-summary button {
  height: 29px;
  padding-inline: 6px;
}
.note-summary button.audition {
  color: var(--green);
  background: var(--sea);
  padding-inline: 12px;
  margin-left: 8px;
}
.note-summary .where {
  font-weight: 600;
  white-space: nowrap;
}
.revision-pitch {
  color: var(--green);
  font-size: 18px;
  line-height: 1.2;
  margin-inline: 5px 2px;
}
.length,
.key {
  color: var(--muted);
  font-weight: 550;
  white-space: nowrap;
}
.key {
  width: 54px;
  flex: none;
}
.hint,
.note-info,
[role='alert'] {
  margin-left: auto;
}
[role='alert'] {
  font-size: 12px;
  color: var(--green);
  font-weight: 620;
}
.degrees,
.lengths {
  flex: 1 1 0;
  max-width: 560px;
}
.degrees button,
.lengths button,
.adjustments button {
  background: var(--surface);
  border: 1px solid var(--line);
}
.degrees button,
.lengths button {
  font-size: 17px;
  flex: 1;
  padding: 0 5px;
  font-weight: 620;
  gap: 3px;
}
.degrees small,
.lengths small {
  font-size: 11px;
  font-weight: 500;
}
.edit-panel button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
  border-color: color-mix(in srgb, var(--accent) 52%, transparent);
}
.adjustments {
  margin-left: auto;
  padding-left: 12px;
}
.adjustments button {
  min-width: 60px;
  padding-inline: 8px;
}
.adjustments b {
  font-size: 16px;
  line-height: 1;
}
.adjustments span {
  font-size: 12px;
}
.note-info {
  white-space: nowrap;
}
@container stand (max-width:920px) {
  .adjustments {
    padding-left: 6px;
  }
  .adjustments button {
    min-width: 42px;
  }
  .adjustments b {
    display: none;
  }
  .edit-panel {
    padding-inline: 10px;
  }
  .degrees,
  .lengths,
  .adjustments {
    gap: 4px;
  }
  .revision-head button:not(.primary) {
    padding-inline: 6px;
  }
}
@container stand (max-width:700px) {
  .note-summary .hint,
  .note-info {
    display: none;
  }
  .adjustments button {
    min-width: 34px;
    padding-inline: 4px;
  }
  .adjustments b {
    display: inline;
  }
  .adjustments span {
    display: none;
  }
  .revision-head {
    gap: 2px;
  }
  .history button {
    font-size: 0;
    gap: 0;
  }
}
</style>
