<script setup lang="ts">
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
import { isExtensionDash } from '../learning/editor'
import { writtenLength } from '../learning/notation'
import { editNote, noteFields, type NoteAction } from '../learning/compositionAdvanced'
import type { useComposition } from '../learning/useComposition'
import type { Sheet } from '../learning/scoreFiles'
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
const dynamics: Record<string, string> = {
  ppp: '极弱',
  pp: '很弱',
  p: '弱',
  mp: '中弱',
  mf: '中强',
  f: '强',
  ff: '很强',
  fff: '极强',
  sfz: '突强',
}
const ornaments: Record<string, string> = {
  'trill-mark': '颤音',
  turn: '回音',
  mordent: '波音',
  'inverted-mordent': '反波音',
}
const sheets = shallowRef<Sheet[]>()
const source = shallowRef<Sheet>()
const loading = ref(false)

function noteText(midi: number | null, length: number) {
  return (midi === null ? '休止符' : label(midi)) + ' · ' + writtenLength(length) + ' 拍'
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
    error.value = '单音不能超过 256 拍。'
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
    error.value = '无法读取本机曲库，请收起此栏后重试。'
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
        <h2 id="advanced-title">高级编辑</h2>
        <div class="context" v-if="selected">
          第 {{ music.cursor + 1 }} 个音
          <span>{{ noteText(selected.midi, selected.length) }}</span>
          <template v-if="preview"> <ArrowRight :size="14" /><strong>{{ preview }}</strong> </template>
        </div>
        <small v-else>在谱面选中单个音符后可替换或删除</small>
        <button aria-label="关闭" @click="dialog?.close()"><X :size="17" /></button>
      </div>
      <div class="sections">
        <details open>
          <summary><Music2 :size="17" />音高与时值<ChevronDown :size="16" /></summary>
          <div class="grid">
            <div class="wide">
              <div class="pitch-label">
                <label for="edit-pitch">音高</label>
                <label class="check"><input type="checkbox" v-model="fields.rest" />休止符</label>
              </div>
              <div class="pitch">
                <span class="pick">
                  <select
                    id="edit-pitch"
                    aria-label="编辑音高"
                    v-model="fields.midi"
                    :disabled="fields.rest"
                  >
                    <option v-for="i in 128" :key="i" :value="i - 1">
                      {{ label(i - 1) }} · MIDI {{ i - 1 }}
                    </option>
                  </select>
                </span>
                <button
                  aria-label="降低半音"
                  title="降低半音"
                  :disabled="fields.rest || fields.midi === 0"
                  @click="fields.midi--"
                >
                  <Minus :size="16" />
                </button>
                <button
                  aria-label="升高半音"
                  title="升高半音"
                  :disabled="fields.rest || fields.midi === 127"
                  @click="fields.midi++"
                >
                  <Plus :size="16" />
                </button>
              </div>
            </div>
            <div class="wide">
              <div class="beat-label">
                <label for="edit-beats">拍数</label>
                <small id="beat-help">按 - 延长一拍</small>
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
                <div class="presets" role="group" aria-label="常用拍数">
                  <button
                    v-for="v in beats"
                    :key="v"
                    :aria-label="v + ' 拍'"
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
          <summary><PracticeNotes :size="17" />和弦、歌词与表情<ChevronDown :size="16" /></summary>
          <div class="grid">
            <label class="wide"
              >和弦附加音<input placeholder="MIDI 编号，如 64 67" v-model="fields.chord"
            /></label>
            <label
              >倚音 MIDI<input
                type="number"
                min="0"
                max="127"
                placeholder="0–127"
                v-model="fields.grace"
            /></label>
            <label
              >装饰<span class="pick">
                <select aria-label="装饰" v-model="fields.ornament">
                  <option value="">无</option>
                  <option v-if="fields.ornament && !Object.hasOwn(ornaments, fields.ornament)">
                    {{ fields.ornament }}
                  </option>
                  <option v-for="(name, key) in ornaments" :key="key" :value="key">{{ name }}</option>
                </select></span
              >
            </label>
            <label class="wide"
              >歌词<input maxlength="64" placeholder="当前音的歌词" v-model="fields.lyric"
            /></label>
            <label class="wide"
              >表情<input maxlength="64" placeholder="如轻柔、明快" v-model="fields.expression"
            /></label>
            <label class="wide"
              >力度<span class="pick">
                <select aria-label="力度" v-model="fields.dynamic">
                  <option value="">无</option>
                  <option v-if="fields.dynamic && !Object.hasOwn(dynamics, fields.dynamic)">
                    {{ fields.dynamic }}
                  </option>
                  <option v-for="(name, key) in dynamics" :key="key" :value="key">
                    {{ key }} · {{ name }}
                  </option>
                </select></span
              >
            </label>
            <label class="wide"
              >局部速度<span class="tempo">
                <input
                  type="number"
                  min="10"
                  max="400"
                  aria-label="局部速度"
                  placeholder="10–400"
                  v-model="fields.tempo"
                /> </span
            ></label>
          </div>
        </details>
        <details @toggle="loadSheets">
          <summary>
            <Layers :size="17" />附加声部 <small>{{ parts.length }} / 15</small
            ><ChevronDown :size="16" />
          </summary>
          <p>从曲库复制主声部。增删立即生效，可在谱面撤销。</p>
          <div class="part">
            <span class="pick">
              <select aria-label="曲库曲谱" v-model="source" :disabled="!sheets?.length">
                <option v-if="!sheets?.length" :value="undefined">
                  {{ loading ? '正在读取曲库…' : '曲库暂无曲谱' }}
                </option>
                <option v-for="sheet in sheets" :key="sheet.id" :value="sheet">
                  {{ sheet.name }} · {{ sheet.category }}
                </option>
              </select>
            </span>
            <button :disabled="!source || parts.length >= 15" @click="changePart()">
              <Plus :size="15" />添加声部
            </button>
          </div>
          <div class="part" v-for="(part, i) in parts" :key="i">
            <span>{{ i + 1 }} · {{ part.name }}</span><small>{{ part.bpm }} BPM</small>
            <button class="remove" :aria-label="'移除声部 ' + part.name" @click="changePart(i)">
              <Trash2 :size="15" />移除
            </button>
          </div>
        </details>
      </div>
      <p v-if="error" role="alert"><CircleAlert :size="16" />{{ error }}</p>
      <footer>
        <button v-if="selected" class="remove" @click="apply('delete')">
          <Trash2 :size="15" />删除此音
        </button>
        <button v-if="music.cursor < music.notes.length" @click="apply('insert')">
          <ListStart :size="15" />在前插入
        </button>
        <button :class="{ confirm: !selected }" @click="apply('append')">
          <Plus :size="15" />追加到谱尾
        </button>
        <button v-if="selected" class="confirm" @click="apply('replace')">
          <Replace :size="15" />替换
        </button>
      </footer>
    </template>
  </dialog>
</template>

<style scoped src="./scoreEditor.css"></style>
