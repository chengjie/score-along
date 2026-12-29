<script setup lang="ts">
import { scoreTitle, categoryLabel } from '../learning/repertoire'
import { tr } from '../i18n'
import { computed, nextTick, ref, shallowRef } from 'vue'
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  Layers,
  ListStart,
  Minus,
  Music2,
  Plus,
  Replace,
  Trash2,
  X,
} from '@lucide/vue'
import { PracticeNotes } from './musicIcons'
import { label } from '../music'
import { beatLabel, isExtensionDash } from '../learning/editor'
import { writtenLength } from '../learning/notation'
import { editNote, noteFields, type NoteAction } from '../learning/compositionAdvanced'
import type { useComposition } from '../learning/useComposition'
import { partLabel, type Sheet } from '../learning/scoreFiles'
import { list } from '../learning/shelf'

const props = defineProps<{ editor: ReturnType<typeof useComposition> }>()
const emit = defineEmits<{ focus: [] }>()
const { music, message, saving } = props.editor
const selected = computed(() =>
  music.value.selected && music.value.end === undefined
    ? music.value.notes[music.value.cursor]
    : undefined,
)
const parts = computed(() => music.value.parts ?? [])
const dialog = ref<HTMLDialogElement>()
const visible = ref(false)
const fields = ref(noteFields())
const error = ref('')
const beats = [0.25, 0.5, 1, 2, 4]
const dynamics = {
  ppp: 'scoreEditor.extremelySoft',
  pp: 'scoreEditor.verySoft',
  p: 'scoreEditor.soft',
  mp: 'scoreEditor.moderatelySoft',
  mf: 'scoreEditor.moderatelyLoud',
  f: 'scoreEditor.loud',
  ff: 'scoreEditor.veryLoud',
  fff: 'scoreEditor.extremelyLoud',
  sfz: 'scoreEditor.sforzando',
}
const ornaments = {
  'trill-mark': 'scoreEditor.trill',
  turn: 'scoreEditor.turn',
  mordent: 'scoreEditor.mordent',
  'inverted-mordent': 'scoreEditor.invertedMordent',
}
const sheets = shallowRef<Sheet[]>()
const source = shallowRef<Sheet>()
const loading = ref(false)

function noteText(midi: number | null, length: number) {
  return (
    (midi === null ? tr('revisionEditor.rest') : label(midi)) + ' · ' + beatLabel(writtenLength(length))
  )
}
const preview = computed(() => {
  const { rest, midi, length } = fields.value
  const pitch = rest ? null : midi
  const original = selected.value
  if (!original || !(length > 0 && length <= 256)) return
  if (pitch === original.midi && length === original.length) return
  return noteText(pitch, length)
})

function extendDuration(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (!isExtensionDash(event.key) && event.code !== 'NumpadSubtract') return
  event.preventDefault()
  if (event.repeat) return
  const current = fields.value.length > 0 ? fields.value.length : (selected.value?.length ?? 1)
  if (current + 1 > 256) {
    error.value = tr('scoreEditor.aNoteCanTExceed256')
    return
  }
  fields.value.length = current + 1
  error.value = ''
}

async function open() {
  if (saving.value) return
  fields.value = noteFields(selected.value)
  error.value = ''
  visible.value = true
  await nextTick()
  dialog.value?.showModal()
}
function close() {
  visible.value = false
  sheets.value = source.value = undefined
  emit('focus')
}
function apply(action: NoteAction) {
  try {
    const next = editNote(music.value, fields.value, action)
    if (props.editor.edit(next)) dialog.value?.close()
    else error.value = message.value
  } catch (e) {
    error.value = (e as Error).message
  }
}

async function loadSheets(event: Event) {
  if (!(event.target as HTMLDetailsElement).open || sheets.value || loading.value) return
  loading.value = true
  try {
    const all = await list<Sheet>('sheet')
    if (!visible.value) return
    sheets.value = all
    source.value = all[0]
  } catch {
    error.value = tr('scoreEditor.couldnTOpenMyScoresCollapse')
  } finally {
    loading.value = false
  }
}
function changePart(index?: number) {
  const updated = parts.value.slice()
  if (index !== undefined) updated.splice(index, 1)
  else {
    if (!source.value || updated.length >= 15) return
    const { name, steps, bpm } = source.value
    updated.push({ name, steps, bpm })
  }
  error.value = props.editor.edit({ parts: updated }) ? '' : message.value
}

defineExpose({ open })
</script>

<template>
  <dialog ref="dialog" aria-labelledby="advanced-title" @close="close" @keydown.stop>
    <template v-if="visible">
      <div class="head">
        <h2 id="advanced-title">{{ tr('composer.advancedEditing') }}</h2>
        <div class="context" v-if="selected">
          {{ tr('scoreEditor.note', { v0: music.cursor + 1 }) }}
          <span>{{ noteText(selected.midi, selected.length) }}</span>
          <template v-if="preview"> <ArrowRight :size="14" /><strong>{{ preview }}</strong> </template>
        </div>
        <small v-else>{{ tr('scoreEditor.selectOneNoteInTheScore') }}</small>
        <button :aria-label="tr('common.close')" @click="dialog?.close()"><X :size="17" /></button>
      </div>
      <div class="sections">
        <details open>
          <summary>
            <Music2 :size="17" />{{ tr('scoreEditor.pitchDuration') }}<ChevronDown :size="16" />
          </summary>
          <div class="grid">
            <div class="wide">
              <div class="pitch-label">
                <label for="edit-pitch">{{ tr('practiceHistory.pitch') }}</label>
                <label class="check"
                  ><input type="checkbox" v-model="fields.rest" />{{ tr('revisionEditor.rest') }}</label
                >
              </div>
              <div class="pitch">
                <span class="pick">
                  <select
                    id="edit-pitch"
                    :aria-label="tr('scoreEditor.editPitch')"
                    v-model="fields.midi"
                    :disabled="fields.rest"
                  >
                    <option v-for="i in 128" :key="i" :value="i - 1">
                      {{ label(i - 1) }} · MIDI {{ i - 1 }}
                    </option>
                  </select>
                </span>
                <button
                  :aria-label="tr('composer.lowerASemitone')"
                  :title="tr('composer.lowerASemitone')"
                  :disabled="fields.rest || fields.midi === 0"
                  @click="fields.midi--"
                >
                  <Minus :size="16" />
                </button>
                <button
                  :aria-label="tr('composer.raiseASemitone')"
                  :title="tr('composer.raiseASemitone')"
                  :disabled="fields.rest || fields.midi === 127"
                  @click="fields.midi++"
                >
                  <Plus :size="16" />
                </button>
              </div>
            </div>
            <div class="wide">
              <div class="beat-label">
                <label for="edit-beats">{{ tr('scoreEditor.beats') }}</label>
                <small id="beat-help">{{ tr('scoreEditor.pressToAddABeat') }}</small>
              </div>
              <div class="duration" @keydown="extendDuration">
                <input
                  id="edit-beats"
                  aria-describedby="beat-help"
                  aria-keyshortcuts="-"
                  type="number"
                  min="0"
                  max="256"
                  step="any"
                  v-model="fields.length"
                />
                <div class="presets" role="group" :aria-label="tr('scoreEditor.commonDurations')">
                  <button
                    v-for="v in beats"
                    :key="v"
                    :aria-label="beatLabel(v)"
                    :aria-pressed="fields.length === v"
                    @click="fields.length = v"
                  >
                    <svg viewBox="0 0 16 20" aria-hidden="true">
                      <ellipse v-if="v === 4" cx="8" cy="13" rx="5.5" ry="3.3" fill="none" />
                      <template v-else>
                        <path d="M8.5 14V2" />
                        <ellipse
                          cx="5"
                          cy="15"
                          rx="3.8"
                          ry="2.6"
                          transform="rotate(-22 5 15)"
                          :fill="v === 2 ? 'none' : 'currentColor'"
                        />
                        <path v-if="v < 1" class="flag" d="M8.5 1Q9 3 12 5T13 12Q14 7 8.5 6Z" />
                        <path v-if="v === 0.25" class="flag" d="M8.5 6Q9 8 12 10T13 17Q14 12 8.5 11Z" />
                      </template>
                    </svg>
                    {{ v === 0.25 ? '¼' : v === 0.5 ? '½' : v }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </details>
        <details open>
          <summary>
            <PracticeNotes :size="17" />{{ tr('scoreEditor.chordsLyricsExpression')
            }}<ChevronDown :size="16" />
          </summary>
          <div class="grid">
            <label class="wide"
              >{{ tr('scoreEditor.additionalChordNotes')
              }}<input :placeholder="tr('scoreEditor.midiNumbersEG6467')" v-model="fields.chord"
            /></label>
            <label
              >{{ tr('scoreEditor.graceNoteMidi')
              }}<input type="number" min="0" max="127" placeholder="0–127" v-model="fields.grace"
            /></label>
            <label
              >{{ tr('scoreEditor.ornament')
              }}<span class="pick">
                <select :aria-label="tr('scoreEditor.ornament')" v-model="fields.ornament">
                  <option value="">{{ tr('common.none') }}</option>
                  <option
                    v-if="fields.ornament && !Object.hasOwn(ornaments, fields.ornament)"
                    :value="fields.ornament"
                  >
                    {{ fields.ornament }}
                  </option>
                  <option v-for="(name, key) in ornaments" :key="key" :value="key">
                    {{ tr(name) }}
                  </option>
                </select></span
              >
            </label>
            <label class="wide"
              >{{ tr('scoreEditor.lyrics')
              }}<input
                maxlength="64"
                :placeholder="tr('scoreEditor.lyricsForThisNote')"
                v-model="fields.lyric"
            /></label>
            <label class="wide"
              >{{ tr('scoreEditor.expression')
              }}<input
                maxlength="64"
                :placeholder="tr('scoreEditor.eGGentlyBrightly')"
                v-model="fields.expression"
            /></label>
            <label class="wide"
              >{{ tr('scoreEditor.dynamics')
              }}<span class="pick">
                <select :aria-label="tr('scoreEditor.dynamics')" v-model="fields.dynamic">
                  <option value="">{{ tr('common.none') }}</option>
                  <option
                    v-if="fields.dynamic && !Object.hasOwn(dynamics, fields.dynamic)"
                    :value="fields.dynamic"
                  >
                    {{ fields.dynamic }}
                  </option>
                  <option v-for="(name, key) in dynamics" :key="key" :value="key">
                    {{ key }} · {{ tr(name) }}
                  </option>
                </select></span
              >
            </label>
            <label class="wide"
              >{{ tr('scoreEditor.localTempo')
              }}<span class="tempo">
                <input
                  type="number"
                  min="10"
                  max="400"
                  :aria-label="tr('scoreEditor.localTempo')"
                  placeholder="10–400"
                  v-model="fields.tempo"
                /> </span
            ></label>
          </div>
        </details>
        <details @toggle="loadSheets">
          <summary>
            <Layers :size="17" />{{ tr('scoreEditor.extraParts') }}
            <small>{{ parts.length }} / 15</small><ChevronDown :size="16" />
          </summary>
          <p>{{ tr('scoreEditor.copyTheMainPartFromMy') }}</p>
          <div class="part">
            <span class="pick">
              <select
                :aria-label="tr('scoreEditor.savedScores')"
                v-model="source"
                :disabled="!sheets?.length"
              >
                <option v-if="!sheets?.length" :value="undefined">
                  {{ loading ? tr('scoreEditor.loadingScores') : tr('scoreEditor.noSavedScores') }}
                </option>
                <option v-for="sheet in sheets" :key="sheet.id" :value="sheet">
                  {{ scoreTitle(sheet) }} · {{ categoryLabel(sheet.category) }}
                </option>
              </select>
            </span>
            <button :disabled="!source || parts.length >= 15" @click="changePart()">
              <Plus :size="15" />{{ tr('scoreEditor.addPart') }}
            </button>
          </div>
          <div class="part" v-for="(part, i) in parts" :key="i">
            <span>{{ i + 1 }} · {{ partLabel(part) }}</span><small>{{ part.bpm }} BPM</small>
            <button
              class="remove"
              :aria-label="tr('scoreEditor.removePart') + partLabel(part)"
              @click="changePart(i)"
            >
              <Trash2 :size="15" />{{ tr('scoreEditor.remove') }}
            </button>
          </div>
        </details>
      </div>
      <p v-if="error" role="alert"><CircleAlert :size="16" />{{ error }}</p>
      <footer>
        <button v-if="selected" class="remove" @click="apply('delete')">
          <Trash2 :size="15" />{{ tr('scoreEditor.deleteNote') }}
        </button>
        <button v-if="music.cursor < music.notes.length" @click="apply('insert')">
          <ListStart :size="15" />{{ tr('scoreEditor.insertBefore') }}
        </button>
        <button :class="{ confirm: !selected }" @click="apply('append')">
          <Plus :size="15" />{{ tr('scoreEditor.append') }}
        </button>
        <button v-if="selected" class="confirm" @click="apply('replace')">
          <Replace :size="15" />{{ tr('scoreEditor.replace') }}
        </button>
      </footer>
    </template>
  </dialog>
</template>

<style scoped src="./scoreEditor.css"></style>
