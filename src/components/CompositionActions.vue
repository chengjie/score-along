<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, nextTick, shallowRef, onBeforeUnmount } from 'vue'
import {
  X,
  ArrowUpDown,
  ClipboardPaste,
  BookOpenText,
  ChevronDown,
  FileMusic,
  ScanLine,
  Plus,
  Printer,
} from '@lucide/vue'
import { NumberScore } from './musicIcons'
import FilePicker from './FilePicker.vue'
import {
  beatText,
  beatsOf,
  extendNote,
  numbersPreview,
  selectedNotes,
  splicePhrase,
  transposePhrase,
  wholeRange,
} from '../learning/compositionPhrases'
import type { Note } from '../learning/composition'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { partLabel, readScore, sheetFromPart, type Part } from '../learning/scoreFiles'
import { copyComposition, compositionTitle } from '../learning/compositionSource'
import ScanScore from './ScanScore.vue'
import { beatLabel, extensionBeats, NumberInputError, pdfNumbers } from '../learning/editor'
import { hasHarmony } from '../learning/compositionHarmony'
import { instrumentNames, playable } from '../learning/compositionInstruments'
import { harmonicaOffset, keyFor, performanceName, pitchName, signature } from '../learning/notation'
import type { useComposition } from '../learning/useComposition'
import ScoreOutput from './ScoreOutput.vue'
type Mode =
  | '识别五线谱'
  | '导入曲谱'
  | '更多操作'
  | '输入简谱'
  | '整曲移调'
  | '选段移调'
  | '粘贴乐句'
  | '导出与打印'
const props = defineProps<{
  editor: ReturnType<typeof useComposition>
  topD: boolean
  fromPractice?: boolean
}>()
const emit = defineEmits<{ focus: []; prepare: []; fill: []; opened: [] }>()
const { draft, music, plan, fixed, canSave, message, edit } = props.editor
const dialog = ref<HTMLDialogElement>()
const mode = ref<Mode>('更多操作')
const entering = computed(() => mode.value === '输入简谱' || mode.value === '识别五线谱')
const picker = ref<InstanceType<typeof FilePicker>>()
const raw = computed({ get: () => draft.value.raw ?? '', set: props.editor.setRaw })
const extraBeats = computed(() => (mode.value === '输入简谱' ? extensionBeats(raw.value) : 0))
const shift = ref<number | string>(0)
const error = ref('')
const field = ref<HTMLInputElement | HTMLTextAreaElement>()
const buffer = shallowRef<Note[]>([])
const selection = computed(() => selectedNotes(music.value))
const instrument = computed(() => draft.value.instrument ?? 'piano')
const remaining = computed(() => {
  const last = plan.value.steps.at(-1)
  if (!last) return 0
  const barTicks = music.value.beats * 960
  const filled = Math.round((last.start + last.length) * 960) % barTicks
  return filled ? (barTicks - filled) / 960 : 0
})
const scanner = ref<InstanceType<typeof ScanScore>>()
const reading = ref(false)
const parts = shallowRef<Part[]>([])
const part = ref(0)
const filename = ref('')
let request = 0
function cancelRead() {
  request++
  reading.value = false
  parts.value = []
  part.value = 0
}
onBeforeUnmount(cancelRead)
function open(next: Mode) {
  emit('prepare')
  cancelRead()
  mode.value = next
  error.value = ''
  shift.value = 0
  if (!dialog.value?.open) dialog.value?.showModal()
  void nextTick(() => {
    if (next === '识别五线谱') scanner.value?.focusFile()
    else if (next === '导入曲谱') picker.value?.focus()
    else field.value?.focus()
  })
}
function close() {
  cancelRead()
  dialog.value?.close()
  emit('focus')
}
async function read(event: Event, pdf = false) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || reading.value) return
  cancelRead()
  const ticket = request
  const id = draft.value.id
  error.value = ''
  reading.value = true
  try {
    if (pdf) {
      if (file.size > 4000000) throw Error(tr('compositionActions.chooseATextBasedNumberedNotation'))
      const lines = pdfNumbers(
        await invoke<string>('read_pdf', {
          bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
        }),
      )
      if (ticket !== request || id !== draft.value.id) return
      if (!lines) throw Error(tr('compositionActions.noSpaceSeparatedNumberedNotationFound'))
      const next = raw.value ? raw.value + '\n' + lines : lines
      if (next.length > 60000) throw Error(tr('compositionActions.theTextExceeds60000Characters'))
      raw.value = next
      field.value?.focus()
    } else {
      const parsed = await readScore(file)
      if (ticket !== request || id !== draft.value.id) return
      filename.value = file.name
      parts.value = parsed
    }
  } catch (e) {
    if (ticket === request)
      error.value = e instanceof Error ? e.message : tr('compositionActions.couldNotReadTheFileCheck')
  } finally {
    if (ticket === request) reading.value = false
  }
}
function importPart() {
  if (props.editor.failed.value || props.editor.saving.value || !parts.value.length) return
  try {
    const source = sheetFromPart(filename.value, parts.value, part.value)
    const copy = copyComposition(source).draft
    const base = filename.value.replace(/\.(musicxml|mxl|xml|midi?)$/i, '')
    const suffix = parts.value.length > 1 ? ' · ' + partLabel(parts.value[part.value]) : ''
    copy.name = (base + suffix).slice(0, 90)
    props.editor.open(copy)
    close()
    emit('opened')
  } catch (e) {
    error.value = (e as Error).message + tr('compositionActions.openTheOriginalInMyScores')
  }
}
function append(notes: Note[]) {
  const all = music.value.notes.concat(notes)
  const accepted = edit({
    ...music.value,
    notes: all,
    cursor: all.length,
    selected: false,
    gap: 0,
    end: undefined,
  })
  error.value = accepted ? '' : message.value
  return accepted
}
function copy() {
  if (!selection.value.length) return
  const m = music.value
  const { first, last } = wholeRange(m.notes, m.cursor, m.end ?? m.cursor)
  if (first !== m.cursor || last !== (m.end ?? m.cursor)) {
    props.editor.move(first, true, 0, last)
    message.value = tr('compositionActions.selectionExpandedToIncludeAllTied')
    return
  }
  buffer.value = selection.value
  message.value = tr('compositionActions.copiedSelection', {
    v0: selection.value.length,
    v1: beatText(beatsOf(selection.value)),
  })
}
function paste(replace = false, confirm = false) {
  if (!buffer.value.length) return
  if (!confirm && (music.value.selected || music.value.gap)) return open('粘贴乐句')
  emit('prepare')
  try {
    if (edit(splicePhrase(music.value, buffer.value, replace))) close()
    else error.value = message.value
  } catch (e) {
    error.value = message.value = (e as Error).message
  }
}
const preview = computed(() => {
  const m = music.value
  try {
    if (mode.value === '输入简谱') {
      if (!raw.value.trim()) return { hint: tr('compositionActions.enterNumberedNotationToPreview') }
      if (extraBeats.value) {
        const { result, index } = extendNote(m, extraBeats.value)
        const before = beatText(m.notes[index].length)
        const after = beatText(result.notes[index].length)
        return {
          result,
          hint: tr('compositionActions.noteWillExtendFromToBeats', {
            v0: index + 1,
            v1: before,
            v2: after,
          }),
        }
      }
      const { result, fragment, bars } = numbersPreview(raw.value, m, props.editor.rawRoot.value)
      return {
        result,
        hint: tr('compositionActions.insertionSummary', {
          v0: fragment.length,
          v1: beatText(beatsOf(fragment)),
          v2: bars,
        }),
      }
    }
    if (mode.value === '选段移调' || mode.value === '整曲移调') {
      const entire = mode.value === '整曲移调'
      if (typeof shift.value !== 'number')
        throw Error(tr('compositionActions.enterTheNumberOfSemitones'))
      const result = transposePhrase(m, shift.value, entire)
      const notes = entire ? result.notes : selectedNotes(result)
      const pitches = notes.flatMap((n) => (n.midi === null ? [] : [n.midi]))
      if (!pitches.length) throw Error(tr('compositionActions.selectAPhraseWithPitchedNotes'))
      const offset = harmonicaOffset(instrument.value, props.editor.tonicOctave.value)
      const outside = pitches.filter(
        (n) => !playable(n + offset, instrument.value, draft.value.tuning, props.topD),
      ).length
      const key = keyFor(result.root)
      const low = pitchName(Math.min(...pitches), key)
      const high = pitchName(Math.max(...pitches), key)
      const range = low + ' – ' + high
      const instrumentLabel = uiLabel(instrumentNames[instrument.value])
      const hint =
        '1=' +
        signature[7 + key] +
        ' · ' +
        (offset
          ? tr('compositionActions.written') +
            range +
            tr('compositionActions.sounding') +
            performanceName(low, offset) +
            ' – ' +
            performanceName(high, offset)
          : range) +
        ' · ' +
        (outside
          ? tr('compositionActions.outside', { v0: instrumentLabel, v1: outside })
          : tr('compositionActions.available', { v0: instrumentLabel }))
      return { result: shift.value ? result : undefined, hint }
    }
    if (mode.value === '导出与打印') {
      const steps = plan.value.steps
      const first = steps[0]
      if (!first) return { hint: tr('compositionActions.enterMelodyNotesFirst') }
      const key = steps.some((s) => s.fifths !== first.fifths)
        ? tr('compositionActions.keyChange')
        : '1=' + signature[7 + (first.fifths ?? 0)]
      const meter = steps.some((s) => s.unit !== first.unit || s.beats !== first.beats)
        ? tr('compositionActions.meterChange')
        : (first.beats ?? 4) + '/' + 4 / first.unit
      const count = steps.filter(
        (s, i) => !i || s.offset <= steps[i - 1].offset || s.bar !== steps[i - 1].bar,
      ).length
      return {
        hint: [key, meter, m.bpm + ' BPM', tr('compositionActions.barCount', { v0: count })].join(
          ' · ',
        ),
      }
    }
  } catch (e) {
    return { error: (e as Error).message, location: e instanceof NumberInputError ? e : undefined }
  }
})
function locateError() {
  const target = preview.value?.location
  if (!target || !field.value) return
  field.value.focus()
  field.value.setSelectionRange(target.start, target.end)
}
function apply() {
  const result = preview.value?.result
  if (!result) return
  if (edit(result, mode.value === '输入简谱' ? 'numbers' : undefined)) close()
  else error.value = message.value
}
function change(delta: number) {
  shift.value = Math.max(-24, Math.min(24, (Number(shift.value) || 0) + delta))
}
defineExpose({ open, copy, paste, hasCopy: computed(() => !!buffer.value.length), remaining })
</script>
<template>
  <dialog
    ref="dialog"
    class="phrase-dialog"
    :class="{ output: mode === '导出与打印' || entering }"
    aria-labelledby="phrase-heading"
    @cancel.prevent="close"
    @click.self="close"
  >
    <div class="content">
      <div class="row">
        <h2 id="phrase-heading">{{ uiLabel(mode) }}</h2>
        <button :aria-label="tr('common.close')" @click="close"><X :size="17" /></button>
      </div>
      <div
        v-if="entering"
        class="entry-switch"
        role="group"
        :aria-label="tr('compositionActions.inputMethod')"
      >
        <button :aria-pressed="mode === '输入简谱'" :disabled="reading" @click="open('输入简谱')">
          <NumberScore :size="17" />{{ tr('compositionActions.numberedNotation') }}
        </button>
        <button :aria-pressed="mode === '识别五线谱'" :disabled="reading" @click="open('识别五线谱')">
          <ScanLine :size="17" />{{ tr('compositionActions.scanAStaffImageOrPdf') }}
        </button>
      </div>
      <!-- Keep manual corrections and the PDF page when switching input methods, scoped to this draft. -->
      <KeepAlive :key="draft.id">
        <ScanScore v-if="mode === '识别五线谱'" ref="scanner" :accept="append" />
      </KeepAlive>
      <div v-if="mode === '更多操作'" class="commands">
        <button v-if="!fromPractice" @click="open('导入曲谱')">
          <FileMusic />{{ tr('compositionActions.importScore') }}
        </button>
        <template v-if="!fixed">
          <button @click="open('识别五线谱')">
            <ScanLine />{{ tr('composer.scanStaffNotation') }}
          </button>
          <button @click="open('输入简谱')">
            <NumberScore :size="16" />{{ tr('composer.enterNumberedNotation') }}
          </button>
          <button :disabled="!canSave" @click="open('整曲移调')">
            <ArrowUpDown />{{ tr('composer.transposeEntirePiece') }}
          </button>
          <button
            v-if="selection.length"
            @click="
              copy();
              close()
            "
          >
            {{ tr('compositionActions.copySelectedNotes') }}
          </button>
          <button :disabled="!buffer.length" @click="paste()">
            <ClipboardPaste />{{ tr('compositionActions.pastePhrase') }}
          </button>
          <button
            v-if="remaining"
            @click="
              emit('fill');
              close()
            "
          >
            {{ tr('compositionActions.fillTail', { v0: beatLabel(beatText(remaining)) }) }}
          </button>
        </template>
        <button :disabled="!canSave" @click="open('导出与打印')">
          <Printer />{{ tr('compositionActions.exportAndPrint') }}
        </button>
      </div>
      <template v-else-if="mode === '导入曲谱'">
        <p>{{ tr('compositionActions.chooseAMusicxmlMxlOrMidi') }}</p>
        <p v-if="editor.failed.value" role="alert">
          {{ tr('compositionActions.currentDraftUnsavedCloseThisDialog') }}
        </p>
        <FilePicker
          ref="picker"
          :label="tr('compositionActions.chooseScoreFile')"
          :aria-label="tr('compositionActions.importScoreFile')"
          accept=".xml,.musicxml,.mxl,.mid,.midi"
          :disabled="reading || editor.failed.value"
          @change="read($event)"
        />
        <p v-if="reading" role="status">{{ tr('compositionActions.reading') }}</p>
        <template v-if="parts.length">
          <p>{{ filename }}</p>
          <label
            >{{ tr('compositionActions.melody') }}
            <select
              v-model="part"
              :aria-label="tr('compositionActions.melodyVoice')"
              @change="error = ''"
            >
              <option v-for="(v, i) in parts" :key="i" :value="i">{{ partLabel(v) }}</option>
            </select>
          </label>
          <p v-if="parts.length > 1">
            {{
              parts.length === 2
                ? tr('compositionActions.keepExtraVoice')
                : tr('compositionActions.theOtherVoicesWillBeKept', { v0: parts.length - 1 })
            }}
          </p>
          <div class="footer">
            <button class="primary" @click="importPart">
              {{ tr('compositionActions.importAsNewDraft') }}
            </button>
          </div>
        </template>
      </template>
      <template v-else-if="mode === '输入简谱'">
        <p>
          {{
            tr('compositionActions.middle1', {
              v0: pitchName(editor.rawRoot.value, keyFor(music.root)),
            })
          }}<template v-if="editor.rawRoot.value !== editor.inputRoot.value">
            {{ tr('compositionActions.thisTextKeepsTheOctaveUsed') }}</template
          >
          {{ tr('compositionActions.separateNotesWithSpacesUse1') }}
        </p>
        <textarea
          ref="field"
          v-model="raw"
          rows="4"
          spellcheck="false"
          :readonly="reading"
          maxlength="60000"
          :aria-invalid="!!preview?.error"
          :aria-describedby="preview?.error ? 'numbers-error' : undefined"
          :placeholder="tr('compositionActions.enterOrPasteNumberedNotation')"
          :aria-label="tr('compositionActions.numberedNotation')"
          @input="error = ''"
        />
        <div class="number-actions">
          <details class="syntax">
            <summary>
              <BookOpenText :size="15" />{{ tr('compositionActions.notationGuide')
              }}<ChevronDown :size="14" />
            </summary>
            <p>{{ tr('compositionActions.eachNoteDefaultsToOneBeat') }}</p>
            <p>{{ tr('compositionActions.tieIdenticalPitchesWithAndUse') }}</p>
            <p>{{ tr('compositionActions.prefixANumberWithOrB') }}</p>
          </details>
          <template v-if="isTauri()">
            <span>{{
              reading
                ? tr('compositionActions.extracting')
                : tr('compositionActions.extractedTextWillBeAppendedAbove')
            }}</span>
            <FilePicker
              :label="tr('compositionActions.numberedNotationPdf')"
              accept=".pdf"
              :disabled="reading"
              @change="read($event, true)"
            />
          </template>
        </div>
        <p v-if="!extraBeats">
          {{
            music.selected
              ? tr('compositionActions.insertsAfterTheSelectedNote')
              : tr('compositionActions.insertsAtTheCursor')
          }}
          {{
            music.gap ? tr('compositionActions.addRest', { v0: beatLabel(beatText(music.gap)) }) : ''
          }}
        </p>
      </template>
      <template v-else-if="mode === '粘贴乐句'">
        <p>
          {{
            tr('compositionActions.pasteSummary', {
              v0: buffer.length,
              v1: beatLabel(beatText(beatsOf(buffer))),
              v2: music.selected
                ? tr('compositionActions.selectedDuration', {
                    v0: beatLabel(beatText(beatsOf(selection))),
                  })
                : tr('compositionActions.pasteRest', { v0: beatLabel(beatText(music.gap)) }),
            })
          }}
        </p>
        <p v-if="hasHarmony(selection)">
          {{ tr('compositionActions.replacingTheSelectionAlsoRemovesIts') }}
        </p>
        <div class="row">
          <button v-if="music.selected" class="box" @click="paste(true, true)">
            {{ tr('compositionActions.replaceSelection') }}
          </button>
          <button class="primary" @click="paste(false, true)">
            {{
              music.selected
                ? tr('compositionActions.insertAfterSelection')
                : tr('compositionActions.addRestsAndPaste')
            }}
          </button>
        </div>
      </template>
      <template v-else-if="mode === '导出与打印'">
        <h3>{{ compositionTitle(draft) || tr('composer.untitled') }}</h3>
        <p>{{ tr('compositionActions.usesTheEntireCurrentDraftGap') }}</p>
        <div class="commands">
          <ScoreOutput
            preview
            :tonic-octave="editor.tonicOctave.value"
            :steps="plan.steps"
            :parts="music.parts"
            :bpm="music.bpm"
            :title="draft.name"
            :disabled="!canSave"
            @message="error = $event"
          />
        </div>
      </template>
      <template v-else-if="mode === '整曲移调' || mode === '选段移调'">
        <p>
          {{
            tr('compositionActions.extraNotesAndChordSymbolsMove', {
              v0:
                mode === '整曲移调'
                  ? tr('compositionActions.moveTheWholeMelodyAndKey')
                  : tr('compositionActions.transposeOnlyTheSelectionKeepThe'),
            })
          }}
        </p>
        <div class="row shifts">
          <button @click="change(-12)">{{ tr('compositionActions.octave') }}</button
          ><button @click="change(-1)">−</button>
          <label
            ><input
              ref="field"
              v-model.number="shift"
              type="number"
              :aria-label="tr('compositionActions.transposeBySemitones')"
              min="-24"
              max="24"
              @input="error = ''"
            />
            {{ tr('compositionActions.semitones') }}</label
          >
          <button @click="change(1)">＋</button
          ><button @click="change(12)">{{ tr('compositionActions.octave2') }}</button>
        </div>
      </template>
      <p v-if="preview?.hint" role="status">{{ preview.hint }}</p>
      <p v-if="preview?.error || error" role="alert" id="numbers-error">
        {{ preview?.error || error }}
        <button v-if="preview?.location" class="locate-error" @click="locateError">
          {{ tr('compositionActions.locateError') }}
        </button>
      </p>
      <div class="footer" v-if="mode === '输入简谱' || mode.endsWith('移调')">
        <button @click="close">{{ tr('common.cancel') }}</button
        ><button class="primary" :disabled="reading || !preview?.result" @click="apply">
          <template v-if="extraBeats">{{ tr('compositionActions.confirmExtension') }}</template>
          <template v-else-if="mode === '输入简谱'"
            ><Plus :size="16" />{{ tr('compositionActions.insert') }}</template
          >
          <template v-else><ArrowUpDown :size="16" />{{ tr('compositionActions.transpose') }}</template>
        </button>
      </div>
    </div>
  </dialog>
</template>
<style scoped>
.phrase-dialog {
  width: min(448px, 90vw);
  padding: 0;
  white-space: normal;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: 0 16px 55px #09061638;
}
.phrase-dialog::backdrop {
  background: #0807139c;
  backdrop-filter: blur(5px);
}
.phrase-dialog.output {
  width: min(688px, 94vw);
}
.content {
  padding: 22px;
}
.row,
.footer,
.commands {
  display: flex;
  align-items: center;
  gap: 10px;
}
.row {
  justify-content: space-between;
}
h2 {
  font-size: 18px;
}
.entry-switch {
  display: flex;
  gap: 22px;
  margin-top: 20px;
  border-bottom: 1px solid var(--line);
}
.entry-switch button {
  position: relative;
  gap: 7px;
  padding: 0 1px 12px;
  font-size: 14px;
  font-weight: 580;
  color: var(--muted);
}
.entry-switch button:enabled:hover,
.entry-switch button[aria-pressed='true'],
.syntax summary:hover {
  color: var(--green);
}
.entry-switch button[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset: auto 0 -1px;
  height: 2px;
  background: currentColor;
  border-radius: 2px;
}
.number-actions,
.syntax summary {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 13px;
}
.number-actions {
  flex-wrap: wrap;
  margin-top: 10px;
}
.syntax {
  margin-right: auto;
}
.syntax[open] {
  flex-basis: 100%;
}
.syntax summary {
  min-height: 32px;
  cursor: pointer;
  width: fit-content;
  list-style: none;
  font-weight: 550;
}
.syntax summary::-webkit-details-marker {
  display: none;
}
.syntax[open] summary svg:last-child {
  transform: rotate(180deg);
}
.syntax p {
  margin: 5px 0;
}
h3 {
  margin-top: 16px;
  overflow-wrap: anywhere;
}
.commands {
  display: grid;
  grid-template-columns: 1fr 1fr;
  margin-top: 18px;
}
.commands :deep(button:not(.paper button)),
.box,
.shifts button {
  padding: 10px 8px;
  border-radius: var(--control-radius);
  background: var(--surface);
  border: 1px solid var(--line);
  font-size: 13px;
  gap: 7px;
}
.commands :deep(button > svg) {
  width: 16px;
  height: 16px;
}
.commands :deep(button:enabled:hover),
.shifts button:hover {
  background: var(--sea);
  color: var(--green);
}
.commands :deep(p) {
  grid-column: 1/-1;
}
.footer {
  justify-content: flex-end;
  margin-top: 18px;
  gap: 20px;
}
p {
  line-height: 1.65;
  margin: 14px 0;
  font-size: 13px;
  color: var(--muted);
}
p[role] {
  color: var(--green);
}
.locate-error {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 3px;
  margin-left: 6px;
}
input,
select,
textarea {
  min-height: var(--control-height);
  background: var(--field);
  color: inherit;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  font: inherit;
  padding: 6px 10px;
}
textarea {
  display: block;
  width: 100%;
  resize: vertical;
  min-height: 90px;
  height: clamp(90px, 15vh, 130px);
  padding: 12px 14px;
  font:
    15px/1.65 ui-monospace,
    'PingFang SC',
    monospace;
}
textarea::placeholder {
  font-size: 13px;
}
select {
  display: block;
  margin-top: 8px;
  width: 100%;
}
p {
  overflow-wrap: anywhere;
}
input[type='number'] {
  width: 67px;
}
</style>
