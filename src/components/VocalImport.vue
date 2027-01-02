<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  FileMusic,
  Keyboard,
  ListChecks,
  Merge,
  Pause,
  Play,
  Redo2,
  Repeat,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from '@lucide/vue'
import { tr } from '../i18n'
import { label } from '../music'
import { validCorrection } from '../learning/vocalImport'
import { exactVocalSteps, quantizeVocalSteps } from '../learning/vocalRhythm'
import { reviewPhrases, reviewRisk, type ReviewPhrase } from '../learning/vocalReview'
import { MusicPlayback } from '../learning/musicPlayback'
import {
  confirmNext,
  confirmOrdinary,
  mergeNote,
  musicTime,
  orderedPhrases,
  originalAt,
  pendingIndex,
  replaceNotes,
  selectNote,
  splitNote,
  stepHistory,
} from '../learning/musicEdit'
import type { Sheet } from '../learning/scoreFiles'
import type { Melody, Note, SongSession } from '../learning/musicTypes'
import MusicNotation from './MusicNotation.vue'
import MusicTimeline from './MusicTimeline.vue'

const props = defineProps<{
  a4: number
  session: SongSession
  title: string
  source?: AudioBuffer
  lead?: AudioBuffer
  duration: number
  visible: boolean
}>()
const emit = defineEmits<{ save: [sheet: Sheet]; change: [session: SongSession] }>()

// The parent keys the component by song and analysis version. Each snapshot is
// immutable, so a pending disk write can never observe edits from a later action.
const session = shallowRef(props.session)
const m = computed(() => session.value.active)
const notes = computed(() => m.value.notes)
const current = computed(() => notes.value[m.value.index])
const position = ref(m.value.position)
const draft = ref({ ...m.value.draft })
const dirty = computed(
  () =>
    !!current.value &&
    (draft.value.midi !== current.value.midi ||
      draft.value.start !== current.value.start ||
      draft.value.end !== current.value.end),
)
const valid = computed(() => validCorrection(notes.value, m.value.index, draft.value, props.duration))
const problem = ref('')
const panel = ref<'notation' | 'evidence' | 'keys' | 'queue'>()
const root = ref<HTMLElement>()
const queue = ref<HTMLElement>()
const rates = [0.5, 0.75, 0.85, 1]
let lastTick = 0
function publish(next: SongSession) {
  session.value = next
  position.value = next.active.position
  lastTick = performance.now()
  emit('change', next)
}
function update(data: Partial<Melody>) {
  publish({ ...session.value, active: { ...m.value, position: position.value, ...data } })
}
function remember() {
  if (m.value.position !== position.value) update({})
}
function editDraft() {
  problem.value = ''
  if ([draft.value.start, draft.value.end, draft.value.midi].every(Number.isFinite))
    update({ draft: { ...draft.value } })
}
function cancelDraft() {
  draft.value = { ...current.value }
  problem.value = ''
  update({ draft: { ...draft.value } })
}
function ready() {
  if (!dirty.value) return true
  problem.value = tr('musicEditor.editFirst')
  return false
}
function swap(next: Melody) {
  pause()
  panel.value = undefined
  problem.value = ''
  draft.value = { ...next.draft }
  publish({ ...session.value, active: next })
}
function toggleMode(original: boolean) {
  const other = session.value.other
  if (!other || original === session.value.originalMode) return
  if (dirty.value && !valid.value) {
    problem.value = tr('musicEditor.editFirst')
    return
  }
  pause()
  heard.value.clear()
  panel.value = undefined
  problem.value = ''
  draft.value = { ...other.draft }
  publish({ ...session.value, active: other, other: m.value, originalMode: original })
}

const preview = computed(() => {
  // Do not requantize the whole file for a cursor movement.
  const convert = standard.value ? quantizeVocalSteps : exactVocalSteps
  if (!notes.value.length) return { steps: [], error: '' }
  try {
    return { steps: convert(notes.value, props.duration, timing.value), error: '' }
  } catch (e) {
    return { steps: [], error: e instanceof Error ? e.message : tr('vocalImport.invalidGrid') }
  }
})
const timing = computed(() => m.value.timing)
const standard = computed(() => m.value.standard)
function save() {
  if (!ready()) return
  pause()
  if (!preview.value.steps.length) {
    problem.value = preview.value.error || tr('vocalImport.noMelodyToSave')
    return
  }
  emit('save', {
    id: crypto.randomUUID(),
    kind: 'sheet',
    name: props.title.trim(),
    time: Date.now(),
    bpm: timing.value.bpm,
    category: '人声转谱',
    star: false,
    marks: [],
    steps: preview.value.steps,
  })
}
function revert() {
  const before = m.value.beforeReview
  if (before?.length && !m.value.undo.length && ready())
    swap(replaceNotes(m.value, 0, notes.value.length, before))
}

const high = computed(() => notes.value.filter((n) => reviewRisk(n) === 'high').length)
const pending = computed(() => notes.value.filter((n) => reviewRisk(n) !== 'pass').length)
const phrases = computed(() => orderedPhrases(m.value))
const phraseIndex = computed(() =>
  phrases.value.findIndex((p) => p.first <= m.value.index && p.last >= m.value.index),
)
const phrase = computed(() => phrases.value[phraseIndex.value])
// Reuse the detector's phrase boundaries, including sections with no flags.
const allPhrases = computed(() =>
  reviewPhrases(notes.value.map((n) => ({ ...n, risk: 'check', reviewed: false }))),
)
const context = computed(() =>
  allPhrases.value.find((p) => p.first <= m.value.index && m.value.index <= p.last),
)
const completed = computed(() =>
  allPhrases.value.filter(
    (p) =>
      p.pending.some((i) => notes.value[i].reviewed) &&
      p.pending.every((i) => reviewRisk(notes.value[i]) === 'pass'),
  ),
)
const hasReviewQueue = computed(
  () => pending.value > 0 || completed.value.length > 0 || m.value.highOnly,
)
const pendingLabel = computed(() => tr('vocalImport.toCheckNotes', { v0: pending.value }))
const risk = computed(() => (current.value ? reviewRisk(current.value) : 'pass'))
const confirmable = computed(
  () => risk.value !== 'pass' && (!m.value.highOnly || risk.value === 'high'),
)
const ordinary = computed(
  () => phrase.value?.pending.filter((i) => reviewRisk(notes.value[i]) === 'check').length ?? 0,
)
// Rechecking a high-risk note should not invalidate listening to the same
// phrase. Changing the notes themselves does, and so does changing modes.
const heard = ref(new Set<string>())
function phraseKey(p: ReviewPhrase) {
  return notes.value
    .slice(p.first, p.last + 1)
    .map((n) => [n.midi, n.start, n.end].join(','))
    .join('|')
}
const canConfirmGroup = computed(
  () => !!phrase.value && ordinary.value > 0 && heard.value.has(phraseKey(phrase.value)),
)
const status = computed(() =>
  current.value?.reviewed
    ? tr('vocalImport.checked2')
    : risk.value === 'high'
      ? tr('vocalImport.highRisk')
      : risk.value === 'check'
        ? tr('vocalImport.suggestReview')
        : current.value?.risk
          ? tr('vocalImport.autoPass')
          : tr('musicEditor.analyzed'),
)
function reason(n: Note) {
  if (n.review === 'pitch') return tr('vocalImport.pitchConflict')
  if (n.review === 'backing') return tr('vocalImport.possibleBacking')
  if (n.review === 'boundary') return tr('vocalImport.uncertainEdge')
  return tr('vocalImport.weakEvidence')
}
const autoChange = computed(() => {
  const type = current.value?.auto
  if (type === 'pitch') return tr('vocalImport.autoPitch')
  if (type === 'octave') return tr('vocalImport.autoOctave')
  if (type === 'timing') return tr('vocalImport.autoTiming')
  return ''
})
function focus(p: ReviewPhrase) {
  return p.pending.find((i) => reviewRisk(notes.value[i]) === 'high') ?? p.pending[0]
}
function select(i: number) {
  if (!ready() || i < 0 || i >= notes.value.length) return
  swap(selectNote(m.value, i))
}
function navigate(dir: 1 | -1) {
  const i = pendingIndex(m.value, dir)
  if (i !== undefined) select(i)
}
function toggleHigh() {
  if (!ready()) return
  const changed = { ...m.value, highOnly: !m.value.highOnly }
  const first = orderedPhrases(changed)[0]
  if (changed.highOnly && first) swap(selectNote(changed, focus(first)))
  else update({ highOnly: changed.highOnly })
}
function confirm(group = false) {
  if (!ready()) return
  const next =
    group && canConfirmGroup.value
      ? confirmOrdinary(m.value, phrase.value)
      : !group
        ? confirmNext(m.value)
        : m.value
  if (next === m.value) return
  swap(next)
  if (next.autoListen && phrase.value && confirmable.value) listen('phrase')
}
function adjust(index: number, note: Note) {
  if (!ready() || !validCorrection(notes.value, index, note, props.duration)) return
  // Pointer changes are edits, not confirmations. A high-risk warning stays
  // visible until a deliberate confirmation or an explicit Apply action.
  swap(replaceNotes(m.value, index, 1, [note], index))
}
function correct() {
  if (!dirty.value) return
  if (!valid.value) {
    problem.value = tr('vocalImport.keepStartAndEndTimesWithin')
    return
  }
  const note = {
    ...current.value,
    start: draft.value.start,
    end: draft.value.end,
    midi: draft.value.midi,
    reviewed: true,
  }
  swap(replaceNotes(m.value, m.value.index, 1, [note]))
}
function transpose(delta: number) {
  if (!current.value) return
  draft.value.midi = Math.min(127, Math.max(0, draft.value.midi + delta))
  editDraft()
}
const restore = computed(() => {
  const n = originalAt(m.value, props.duration)
  if (
    n &&
    (n.midi !== current.value.midi ||
      n.start !== current.value.start ||
      n.end !== current.value.end ||
      n.reviewed !== current.value.reviewed)
  )
    return n
})
function history(redo = false) {
  if (dirty.value) {
    if (!redo) cancelDraft()
    return
  }
  const next = stepHistory(m.value, redo)
  if (next !== m.value) swap(next)
}

const player = new MusicPlayback()
type Scope = 'full' | 'phrase' | 'queue'
type Source = NonNullable<Melody['audition']>
const playing = ref<Scope>()
const audition = computed(() => m.value.audition ?? 'song')
const sources = computed(
  () =>
    [
      {
        type: 'song',
        label: tr('musicEditor.song'),
        play: tr('vocalImport.previewOriginal'),
        pause: tr('vocalImport.pauseOriginal'),
        ready: !!props.source,
      },
      {
        type: 'voice',
        label: tr('musicEditor.voice'),
        play: tr('vocalImport.previewVocals'),
        pause: tr('vocalImport.pauseVocals'),
        ready: !!props.lead,
      },
      {
        type: 'backing',
        label: tr('musicEditor.backing'),
        play: tr('musicEditor.playBacking'),
        pause: tr('musicEditor.stopBacking'),
        ready: !!props.source && !!props.lead,
        hint: props.lead ? tr('musicEditor.backingHint') : tr('musicEditor.backingNeedsVoice'),
      },
      {
        type: 'melody',
        label: tr('musicEditor.melody'),
        play: tr('musicEditor.playMelody'),
        pause: tr('musicEditor.stopMelody'),
        ready: !!notes.value.length,
      },
    ] as const,
)
const available = computed(() => sources.value.some((s) => s.type === audition.value && s.ready))
defineExpose({ pause })
function pause() {
  scrubbing = false
  player.stop()
  playing.value = undefined
  remember()
}
function listen(scope: Scope = 'full', resume = false) {
  if (!props.visible || !available.value) return
  if (scope === 'queue' && (!ready() || !phrases.value.length)) return
  if (scope === 'queue' && !phrase.value) select(focus(phrases.value[0]))
  const part = scope === 'full' ? undefined : context.value
  if (scope !== 'full' && !part) return
  const range = part
    ? [part.start, Math.min(part.end, props.duration)]
    : (m.value.loop ?? [0, props.duration])
  const [start, end] = range
  const now = position.value
  const from = (part && !resume) || now < start || now >= end - 0.005 ? start : now
  position.value = from
  const auditioned = part && from === start ? phraseKey(part) : undefined
  const next = scope === 'queue' ? phrases.value[phraseIndex.value + 1] : undefined
  const source = audition.value
  const separate = source === 'backing' || source === 'voice'
  playing.value = scope
  problem.value = ''
  void player.start({
    melody: m.value,
    // The cached voice can still play while the original is decoding or unavailable.
    buffer: source === 'melody' ? undefined : (props.source ?? props.lead),
    subtract: separate && props.source ? props.lead : undefined,
    a4: props.a4,
    start: from,
    end,
    move(t) {
      position.value = t
      if (performance.now() - lastTick >= 2200) remember()
    },
    finish() {
      playing.value = undefined
      position.value = end
      if (auditioned && (source === 'song' || source === 'voice')) heard.value.add(auditioned)
      if (next && ready()) {
        select(focus(next))
        listen('queue')
      } else if (scope === 'full' && m.value.loop) {
        position.value = start
        listen()
      } else remember()
    },
    failure() {
      playing.value = undefined
      problem.value = tr('vocalImport.couldnTPreviewCheckTheAudio')
      remember()
    },
  })
}
function togglePlay(scope: Scope = 'full') {
  if (playing.value && (scope === 'full' || playing.value === scope)) pause()
  else listen(scope)
}
function chooseSource(type: Source) {
  if (type === audition.value && playing.value) {
    pause()
    return
  }
  const scope = playing.value ?? 'full'
  update({ audition: type })
  listen(scope, true)
}
// During a drag only the cursor moves. Rebuild the preview and commit
// the final seek once, even on a long track with thousands of note events.
let scrubbing = false
function scrub(time: number) {
  if (!scrubbing) {
    scrubbing = true
    player.stop()
  }
  position.value = time
}
function seek(time: number) {
  scrubbing = false
  const loop = m.value.loop
  const nearest = notes.value.findIndex((n) => n.end > time)
  const index = nearest === -1 ? notes.value.length - 1 : nearest
  if (index >= 0 && !dirty.value && index !== m.value.index) {
    const selected = selectNote(m.value, index, time)
    draft.value = { ...selected.draft }
    publish({ ...session.value, active: selected })
  } else update({ position: time, loop: loop && time >= loop[0] && time < loop[1] ? loop : undefined })
  if (playing.value) listen()
}
function setLoop(loop?: [number, number]) {
  const inside = loop && position.value >= loop[0] && position.value < loop[1]
  update({ loop, position: loop && !inside ? loop[0] : position.value })
  if (playing.value) listen()
}
function toggleLoop() {
  const p = context.value
  if (m.value.loop) setLoop()
  else if (p) setLoop([p.start, Math.min(props.duration, p.end)])
}
function playbackOption(changes: Partial<Melody>) {
  update(changes)
  if (playing.value) listen(playing.value, true)
}

function show(name: typeof panel.value) {
  panel.value = panel.value === name ? undefined : name
}
function outside(e: Event) {
  const t = e.target
  if (t instanceof Element && !t.closest('.editor-popover,.editor-toggle,.queue-panel'))
    panel.value = undefined
}
function key(e: KeyboardEvent) {
  if (!props.visible || e.defaultPrevented || e.isComposing || e.altKey) return
  const t = e.target
  if (!(t instanceof HTMLElement) || (!root.value?.contains(t) && t !== document.body)) return
  if (document.querySelector('[aria-modal=true]:not([hidden]),dialog[open]')) return
  if (e.key === 'Escape' && (panel.value || dirty.value)) {
    if (panel.value) panel.value = undefined
    else cancelDraft()
  } else if (t.closest('input,textarea,select,[contenteditable=true]') || panel.value) return
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') history(e.shiftKey)
  else if (e.metaKey || e.ctrlKey || e.shiftKey) return
  else if ((e.key === ' ' || e.key === 'Enter') && t.closest('button,summary,a')) return
  else if (e.key === ' ') {
    if (!e.repeat) togglePlay()
  } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') navigate(e.key === 'ArrowLeft' ? -1 : 1)
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') transpose(e.key === 'ArrowUp' ? 1 : -1)
  else if (e.key === 'Enter') {
    if (!e.repeat) {
      if (dirty.value) correct()
      else confirm()
    }
  } else return
  e.preventDefault()
  e.stopPropagation()
}
function hidden() {
  if (document.hidden) pause()
}
watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      panel.value = undefined
      pause()
    }
  },
)
watch(
  [phraseIndex, () => m.value.highOnly, () => m.value.timeOrder, () => session.value.originalMode],
  async () => {
    await nextTick()
    const el = queue.value?.querySelector<HTMLElement>('[aria-current=true]')
    if (!queue.value || !el) return
    const box = queue.value.getBoundingClientRect(),
      selected = el.getBoundingClientRect()
    if (selected.top < box.top || selected.bottom > box.bottom)
      queue.value.scrollTop += selected.top - box.top - box.height / 2 + selected.height / 2
  },
  { immediate: true },
)
onMounted(() => {
  document.addEventListener('keydown', key, true)
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('visibilitychange', hidden)
})
onBeforeUnmount(() => {
  pause()
  player.close()
  document.removeEventListener('keydown', key, true)
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('visibilitychange', hidden)
})
</script>

<template>
  <div ref="root" class="vocal-import" tabindex="-1">
    <div class="editor-top">
      <div v-if="session.other" class="seg" role="group" :aria-label="tr('vocalImport.melodyMode')">
        <button
          :aria-pressed="!session.originalMode"
          :title="tr('vocalImport.mainMelodyHint')"
          @click="toggleMode(false)"
        >
          {{ tr('vocalImport.mainMelody') }}
        </button>
        <button
          :aria-pressed="session.originalMode"
          :title="tr('vocalImport.vocalDetailHint')"
          @click="toggleMode(true)"
        >
          {{ tr('vocalImport.vocalDetail') }}
        </button>
      </div>
      <strong v-if="!hasReviewQueue" role="status">{{ pendingLabel }}</strong>
      <span class="flex-gap"></span>
      <span class="meter-info">{{ Number(timing.bpm.toFixed(2)) }} BPM · {{ timing.meter }}</span>
      <button
        class="soft editor-toggle"
        :aria-expanded="panel === 'notation'"
        @click="show('notation')"
      >
        <SlidersHorizontal :size="15" />{{ tr('musicEditor.settings') }}
      </button>
      <button
        v-if="hasReviewQueue"
        class="soft editor-toggle queue-toggle"
        :aria-label="tr('musicEditor.review')"
        :aria-expanded="panel === 'queue'"
        @click="show('queue')"
      >
        <ListChecks :size="15" />{{ pending }}
      </button>
      <button class="accent" :disabled="!current || dirty || !!preview.error" @click="save">
        <FileMusic :size="15" />{{ tr('musicEditor.score') }}
      </button>
      <MusicNotation
        v-if="panel === 'notation'"
        class="editor-popover notation-popover"
        :melody="m"
        :estimate="session.estimate"
        :duration="duration"
        :detail="session.detail"
        :dirty="dirty"
        @timing="playbackOption({ timing: $event })"
        @standard="update({ standard: $event })"
        @close="show(undefined)"
        @revert="revert"
      />
    </div>
    <div class="editor-grid">
      <section class="note-board">
        <div class="tool-row">
          <div class="sources-picker" role="group" :aria-label="tr('musicEditor.audio')">
            <button
              v-for="item in sources"
              :key="item.type"
              :aria-label="playing && audition === item.type ? item.pause : item.play"
              :aria-pressed="audition === item.type"
              :title="item.type === 'backing' ? item.hint : undefined"
              :disabled="!item.ready"
              @click="chooseSource(item.type)"
            >
              <Pause v-if="playing && audition === item.type" :size="12" /><Play v-else :size="12" />{{
                item.label
              }}
            </button>
          </div>
          <span class="flex-gap"></span>
          <button
            class="play-section"
            :disabled="!available || !context"
            :aria-pressed="playing === 'phrase'"
            @click="togglePlay('phrase')"
          >
            <Pause v-if="playing === 'phrase'" :size="12" /><Play v-else :size="12" />{{
              playing === 'phrase' ? tr('vocalImport.pausePhrase') : tr('vocalImport.previewPhrase')
            }}
          </button>
          <label class="beat" :title="tr('vocalImport.beatHint')"
            ><input
              type="checkbox"
              :checked="m.hearBeat"
              @change="playbackOption({ hearBeat: !m.hearBeat })"
            />{{ tr('vocalImport.hearBeat') }}</label
          >
        </div>
        <MusicTimeline
          :key="Number(session.originalMode)"
          :source="source ?? lead"
          :melody="m"
          :duration="duration"
          :position="position"
          :steps="preview.steps"
          :phrase="context"
          :playing="!!playing"
          @scrub="scrub"
          @seek="seek"
          @pointerdown.capture="root?.focus({ preventScroll: true })"
          @select="select"
          @loop="setLoop"
          @zoom="update({ zoom: $event })"
          @adjust="adjust"
        />
        <div class="note-tools">
          <div class="tool-row">
            <button
              :aria-label="tr('vocalImport.previousDetectedNote')"
              :disabled="dirty || !m.index"
              @click="select(m.index - 1)"
            >
              <ChevronLeft :size="15" />
            </button>
            <strong>{{
              tr('vocalImport.note', { v0: current ? m.index + 1 : 0, v1: notes.length })
            }}</strong>
            <button
              :aria-label="tr('vocalImport.nextDetectedNote')"
              :disabled="dirty || m.index + 1 >= notes.length"
              @click="select(m.index + 1)"
            >
              <ChevronRight :size="15" />
            </button>
            <span v-if="current" class="note-status" :class="risk">
              <CircleCheck v-if="risk === 'pass'" :size="14" /><CircleAlert v-else :size="14" />{{
                status
              }}<span v-if="risk !== 'pass'"> · {{ reason(current) }}</span>
            </span>
            <button
              v-if="current?.evidence || autoChange"
              class="editor-toggle"
              :aria-expanded="panel === 'evidence'"
              :aria-label="tr('musicEditor.evidence')"
              @click="show('evidence')"
            >
              <CircleHelp :size="14" />
            </button>
            <span class="flex-gap"></span>
            <button
              :disabled="!dirty && !m.undo.length"
              :aria-label="tr('vocalImport.undoCorrection')"
              :title="tr('vocalImport.undoCorrection') + '  ⌘Z'"
              @click="history()"
            >
              <Undo2 :size="15" />
            </button>
            <button
              :disabled="dirty || !m.redo?.length"
              :aria-label="tr('musicEditor.redo')"
              :title="tr('musicEditor.redo') + '  ⇧⌘Z'"
              @click="history(true)"
            >
              <Redo2 :size="15" />
            </button>
            <div v-if="panel === 'evidence' && current" class="editor-popover ref-popover">
              <strong>{{ tr('musicEditor.evidence') }}</strong>
              <p v-if="current.evidence">
                {{
                  tr('vocalImport.evidence', {
                    v0: Math.round(current.evidence.pitch * 100),
                    v1: Math.round(current.evidence.timing * 100),
                    v2: Math.round(current.evidence.voice * 100),
                  })
                }}
              </p>
              <p v-if="autoChange">{{ autoChange }}</p>
              <p>{{ tr('musicEditor.evidenceHelp') }}</p>
            </div>
          </div>
          <template v-if="current">
            <div class="tool-row correction">
              <div class="pitch-field">
                <button
                  :disabled="draft.midi <= 0"
                  :aria-label="tr('musicEditor.lower')"
                  @click="transpose(-1)"
                >
                  <ArrowDown :size="14" />
                </button>
                <select
                  :aria-label="tr('vocalImport.correctPitch')"
                  v-model.number="draft.midi"
                  @change="editDraft"
                >
                  <option v-for="n in 128" :key="n" :value="n - 1">{{ label(n - 1) }}</option>
                </select>
                <button
                  :disabled="draft.midi >= 127"
                  :aria-label="tr('musicEditor.raise')"
                  @click="transpose(1)"
                >
                  <ArrowUp :size="14" />
                </button>
              </div>
              <label
                >{{ tr('vocalImport.startS')
                }}<input
                  :aria-label="tr('vocalImport.startS')"
                  v-model.number="draft.start"
                  type="number"
                  step=".01"
                  min="0"
                  :max="duration"
                  @input="editDraft"
                  @keydown.enter="correct"
              /></label>
              <label
                >{{ tr('vocalImport.endS')
                }}<input
                  :aria-label="tr('vocalImport.endS')"
                  v-model.number="draft.end"
                  type="number"
                  step=".01"
                  min="0"
                  :max="duration"
                  @input="editDraft"
                  @keydown.enter="correct"
              /></label>
              <button :disabled="!dirty" class="apply" @click="correct">
                {{ tr('vocalImport.applyCorrection') }}
              </button>
              <button v-if="dirty" :aria-label="tr('musicEditor.cancel')" @click="cancelDraft">
                <X :size="14" />
              </button>
            </div>
            <div class="tool-row operations">
              <button
                :disabled="dirty || current.end - current.start < 0.04 || notes.length >= 5000"
                :title="tr('vocalImport.splitAtThePlayheadOrAt')"
                @click="swap(splitNote(m, position))"
              >
                <Scissors :size="14" />{{ tr('vocalImport.splitNote') }}
              </button>
              <button :disabled="dirty || m.index + 1 >= notes.length" @click="swap(mergeNote(m))">
                <Merge :size="14" />{{ tr('musicEditor.merge') }}
              </button>
              <button
                :disabled="dirty || !restore"
                @click="restore && swap(replaceNotes(m, m.index, 1, [restore]))"
              >
                <RotateCcw :size="14" />{{ tr('musicEditor.restore') }}
              </button>
              <button class="delete" :disabled="dirty" @click="swap(replaceNotes(m, m.index, 1, []))">
                <Trash2 :size="14" />{{ tr('scoreEditor.deleteNote') }}
              </button>
            </div>
          </template>
          <p v-else>{{ tr('musicEditor.empty') }}</p>
        </div>
      </section>
      <section v-if="hasReviewQueue" class="queue-panel" :class="{ revealed: panel === 'queue' }">
        <div class="tool-row">
          <strong role="status">{{ pendingLabel }}</strong>
          <span class="flex-gap"></span>
          <span v-if="high" class="high-total">{{ tr('vocalImport.highCount', { v0: high }) }}</span>
          <button class="queue-toggle" :aria-label="tr('musicEditor.close')" @click="show(undefined)">
            <X :size="15" />
          </button>
        </div>
        <div class="tool-row filters">
          <select
            :aria-label="tr('musicEditor.order')"
            :value="m.timeOrder ? 'time' : 'risk'"
            @change="update({ timeOrder: !m.timeOrder })"
          >
            <option value="risk">{{ tr('musicEditor.riskOrder') }}</option>
            <option value="time">{{ tr('musicEditor.timeOrder') }}</option>
          </select>
          <button
            :disabled="dirty || (!high && !m.highOnly)"
            :aria-pressed="m.highOnly"
            @click="toggleHigh"
          >
            {{ tr('vocalImport.highOnly') }}
          </button>
        </div>
        <div class="queue-items" ref="queue">
          <p v-if="!phrases.length" class="done">
            <CircleCheck :size="17" />{{ tr('musicEditor.allDone') }}
          </p>
          <button
            v-for="(p, i) in phrases"
            :key="p.first"
            :disabled="dirty"
            :aria-current="phraseIndex === i"
            class="phrase-item"
            :class="{ urgent: p.high }"
            @click="select(focus(p))"
          >
            <span class="phrase-line"
              ><span class="dot"></span
              ><strong
                >{{ musicTime(p.start) }} –
                {{ musicTime(Math.ceil(Math.min(p.end, duration))) }}</strong
              ><span class="flex-gap"></span
              >{{ tr('musicEditor.noteCount', { v0: p.pending.length }) }}</span
            >
            <span>{{ reason(notes[focus(p)]) }}</span>
          </button>
          <details v-if="completed.length">
            <summary>{{ tr('musicEditor.finishedPhrases', { v0: completed.length }) }}</summary>
            <button
              v-for="p in completed"
              :key="p.first"
              :disabled="dirty"
              class="phrase-item"
              @click="select(p.pending.find((i) => notes[i].reviewed) ?? p.first)"
            >
              <span class="phrase-line"
                ><Check :size="14" />{{ musicTime(p.start) }} –
                {{ musicTime(Math.ceil(Math.min(p.end, duration))) }}</span
              >
            </button>
          </details>
        </div>
        <div class="queue-options">
          <button
            v-if="ordinary"
            class="group-check"
            :disabled="dirty || !canConfirmGroup"
            :title="tr('musicEditor.confirmHint')"
            @click="confirm(true)"
          >
            {{ tr('musicEditor.confirmOrdinary', { v0: ordinary }) }}
          </button>
          <small v-if="ordinary && !canConfirmGroup">{{ tr('musicEditor.confirmHint') }}</small>
          <button
            :disabled="!available || dirty || !phrases.length"
            :title="tr('vocalImport.queueHint')"
            :aria-pressed="playing === 'queue'"
            @click="togglePlay('queue')"
          >
            <Pause v-if="playing === 'queue'" :size="13" /><Play v-else :size="13" />{{
              playing === 'queue' ? tr('vocalImport.stopQueue') : tr('vocalImport.playQueue')
            }}
          </button>
          <label
            ><input
              type="checkbox"
              :checked="m.autoListen"
              @change="update({ autoListen: !m.autoListen })"
            />{{ tr('musicEditor.autoListen') }}</label
          >
        </div>
      </section>
    </div>
    <p v-if="problem || preview.error" class="warning" role="alert">{{ problem || preview.error }}</p>
    <p v-else-if="!source && !lead" class="message">{{ tr('musicEditor.withoutAudio') }}</p>
    <div class="bottom-tools">
      <button
        class="accent transport"
        :aria-label="playing ? tr('musicEditor.pause') : tr('musicEditor.play')"
        :disabled="!available"
        @click="togglePlay()"
      >
        <Pause v-if="playing" :size="17" fill="currentColor" /><Play
          v-else
          :size="17"
          fill="currentColor"
        />
      </button>
      <select
        :aria-label="tr('musicEditor.speed')"
        :value="m.rate ?? 1"
        @change="playbackOption({ rate: Number(($event.target as HTMLSelectElement).value) })"
      >
        <option v-for="rate in rates" :key="rate" :value="rate">{{ rate }}×</option>
      </select>
      <button
        :aria-pressed="!!m.loop"
        :title="m.loop ? tr('musicEditor.stopLoop') : tr('musicEditor.loopPhrase')"
        :disabled="!m.loop && !context"
        @click="toggleLoop"
      >
        <Repeat :size="15" />{{ tr('musicEditor.loop') }}
      </button>
      <span v-if="m.loop" class="loop-info"
        >{{ musicTime(m.loop[0]) }} – {{ musicTime(Math.ceil(m.loop[1])) }}</span
      >
      <span class="flex-gap"></span>
      <button
        class="editor-toggle"
        :aria-label="tr('musicEditor.keyboard')"
        :title="tr('musicEditor.keyboardHelp')"
        :aria-expanded="panel === 'keys'"
        @click="show('keys')"
      >
        <Keyboard :size="17" />
      </button>
      <div v-if="panel === 'keys'" class="editor-popover ref-popover">
        <strong>{{ tr('musicEditor.keyboard') }}</strong>
        <p>{{ tr('musicEditor.keyboardHelp') }}</p>
      </div>
      <button :disabled="dirty || !phrases.length" @click="navigate(-1)">
        <ChevronLeft :size="15" />{{ tr('musicEditor.previous') }}
      </button>
      <button :disabled="dirty || !phrases.length" @click="navigate(1)">
        {{ tr('musicEditor.next') }}<ChevronRight :size="15" />
      </button>
      <button class="accent confirm" :disabled="dirty || !confirmable" @click="confirm()">
        <Check :size="15" />{{ tr('musicEditor.advance') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.vocal-import {
  --flag: #98510c;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 9px;
  position: relative;
  min-width: 0;
  min-height: 0;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  container: editor / inline-size;
}
:root[data-theme='night'] .vocal-import {
  --flag: #f2b16d;
}
.vocal-import:focus {
  outline: none;
}
.editor-top,
.tool-row,
.bottom-tools,
.seg,
.sources-picker,
.note-status,
.pitch-field,
.phrase-line,
label,
.correction {
  display: flex;
  align-items: center;
  gap: 6px;
}
.editor-top,
.bottom-tools {
  gap: 8px;
  position: relative;
  flex: none;
}
.flex-gap {
  flex: 1;
}
.editor-top {
  min-height: 36px;
}
strong {
  font-size: 13px;
  font-weight: 600;
}
.meter-info,
.loop-info {
  color: var(--muted);
}
button,
select,
input[type='number'] {
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  border-radius: var(--control-radius);
  min-height: 29px;
  color: var(--ink);
  border: none;
  background: transparent;
  white-space: nowrap;
}
button {
  padding: 0 8px;
  gap: 5px;
}
button:enabled:hover {
  background: var(--hover);
}
button[aria-pressed='true'],
button[aria-expanded='true'],
.sources-picker button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
button.accent {
  background: var(--green);
  color: var(--on-primary);
  min-height: 33px;
  padding-inline: 14px;
  font-weight: 600;
  font-size: 13px;
}
button.accent:enabled:hover {
  background: var(--accent);
}
button.accent:disabled {
  opacity: 0.6;
}
button.soft,
select,
input[type='number'],
.pitch-field {
  border: 1px solid var(--line);
  background: var(--panel);
  padding: 0 8px;
}
button.soft {
  min-height: 32px;
}
button.soft[aria-expanded='true'] {
  color: var(--green);
  border-color: var(--green);
}
label {
  cursor: pointer;
  color: var(--muted);
  white-space: nowrap;
}
.seg {
  gap: 2px;
  background: var(--surface);
  padding: 3px;
  border-radius: 10px;
}
.seg button {
  font-weight: 500;
  min-height: 27px;
  padding-inline: 13px;
  color: var(--muted);
}
.seg button[aria-pressed='true'] {
  background: var(--panel);
  box-shadow: var(--shadow-sm);
  color: var(--green);
  font-weight: 600;
}
.editor-popover,
.queue-panel.revealed {
  box-shadow:
    0 9px 36px #1a133727,
    0 2px 8px #07050e0e;
}
.editor-popover {
  position: absolute;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 16px;
  z-index: 8;
}
.notation-popover {
  right: 0;
  top: calc(100% + 4px);
  width: min(400px, 100%);
  max-height: calc(100vh - 235px);
  overflow: auto;
}
.ref-popover {
  right: 15%;
  bottom: calc(100% + 4px);
  width: min(310px, 85%);
}
.ref-popover p {
  margin-top: 6px;
  line-height: 1.6;
  color: var(--muted);
  white-space: normal;
}
.editor-grid {
  min-height: 0;
  position: relative;
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(225px, 26%, 290px);
  gap: 10px;
  grid-template-rows: minmax(0, 1fr);
}
.note-board,
.queue-panel,
.bottom-tools {
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: var(--shadow-sm);
}
.note-board,
.queue-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  padding: 11px 13px;
  min-width: 0;
}
.note-board {
  overflow-y: auto;
  overscroll-behavior: contain;
}
.note-board:only-child {
  grid-column: 1 / -1;
}
.tool-row {
  position: relative;
  gap: 4px;
}
.sources-picker {
  gap: 3px;
}
.sources-picker button {
  color: var(--muted);
}
.play-section {
  color: var(--green);
}
.beat {
  margin-left: 4px;
}
.note-tools {
  display: grid;
  gap: 4px;
}
.note-status {
  font-size: 12px;
  gap: 3px;
  min-width: 0;
  white-space: nowrap;
}
.note-status span {
  overflow: hidden;
  text-overflow: ellipsis;
}
.editor-top [role='status'],
.note-status.pass,
.done {
  color: var(--success);
}
.note-status.high,
.high-total,
.warning,
button.delete:enabled:hover {
  color: var(--danger);
}
.note-status.check {
  color: var(--flag);
}
.note-tools button:has(> svg:only-child) {
  padding: 0 6px;
}
.correction {
  gap: 8px;
  flex-wrap: wrap;
}
.correction label {
  gap: 5px;
}
.correction input[type='number'] {
  width: 77px;
  padding-inline: 5px;
}
.pitch-field {
  gap: 0;
  padding: 0;
}
.pitch-field select {
  color: var(--green);
  font-size: 13px;
  font-weight: 600;
  border: 0;
  padding-inline: 1px;
  min-height: 26px;
}
.pitch-field button {
  min-height: 27px;
}
.apply {
  margin-left: auto;
  color: var(--green);
  background: var(--sea);
}
.apply:enabled:hover {
  background: var(--green);
  color: var(--on-primary);
}
.operations {
  flex-wrap: wrap;
  gap: 0;
}
.operations button {
  color: var(--muted);
}
.operations .delete {
  margin-left: auto;
}
.queue-panel {
  padding-inline: 11px;
}
.queue-panel strong {
  font-size: 14px;
}
.queue-panel .tool-row {
  gap: 4px;
  flex-wrap: wrap;
}
.queue-items {
  flex: 1;
  overflow: auto;
  min-height: 66px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  border-block: 1px solid var(--line);
  padding-block: 5px;
}
.filters select {
  flex: 1;
  min-width: 0;
  padding: 0 3px;
}
.filters button {
  background: var(--surface);
}
.filters button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--danger) 12%, var(--panel));
  color: var(--danger);
}
.phrase-item {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 9px;
  min-height: max-content;
  flex: none;
  width: 100%;
  color: var(--muted);
}
.phrase-item strong {
  color: var(--ink);
  font-size: 12px;
}
.phrase-item > span + span {
  align-self: flex-start;
  margin-left: 13px;
  white-space: normal;
  text-align: left;
}
.phrase-item[aria-current='true'] {
  color: var(--green);
  background: var(--sea);
}
.phrase-item[aria-current='true'] strong {
  color: var(--green);
}
.dot {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--flag);
}
.urgent .dot {
  background: var(--danger);
}
.done {
  display: flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  padding: 12px;
}
details summary {
  color: var(--muted);
  cursor: pointer;
  padding: 8px 3px;
}
.queue-options {
  display: grid;
  gap: 4px;
}
.queue-options small {
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted);
}
.queue-options button {
  background: var(--field);
  border: 1px solid var(--line);
  color: var(--green);
}
.queue-options .group-check {
  background: var(--sea);
  border: 0;
}
.queue-options label {
  margin: 4px 0 2px;
  white-space: normal;
}
.queue-toggle {
  display: none;
}
.warning,
.message {
  margin: 0 3px;
  line-height: 1.35;
}
.message {
  color: var(--muted);
}
.bottom-tools {
  padding: 9px 12px;
}
.bottom-tools button {
  min-height: 33px;
}
.bottom-tools select {
  background: var(--field);
}
.bottom-tools .transport {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  padding: 0;
}
.bottom-tools .confirm {
  min-width: 112px;
}
@container editor (max-width: 810px) {
  .editor-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .queue-panel {
    display: none;
  }
  .queue-panel.revealed {
    display: flex;
    position: absolute;
    z-index: 4;
    inset: 0 0 0 auto;
    width: min(280px, 100%);
    overflow: auto;
  }
  .queue-toggle {
    display: inline-flex;
  }
  .meter-info,
  .loop-info {
    display: none;
  }
}
@container editor (max-width: 630px) {
  .editor-top,
  .bottom-tools,
  .tool-row {
    gap: 3px;
    flex-wrap: wrap;
  }
  .note-board {
    padding: 8px;
  }
  .editor-top button,
  .bottom-tools button {
    padding: 0 6px;
  }
}
@media (max-height: 730px) {
  .note-board,
  .queue-panel {
    gap: 4px;
    padding: 7px 10px;
  }
  .bottom-tools {
    padding-block: 5px;
  }
  .note-tools {
    gap: 2px;
  }
}
</style>
