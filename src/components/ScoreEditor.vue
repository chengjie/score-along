<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { Plus, Trash2, X } from '@lucide/vue'
import { label } from '../music'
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
const dynamics = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'sfz']
const ornaments: Record<string, string> = {
  'trill-mark': '颤音',
  turn: '回音',
  mordent: '波音',
  'inverted-mordent': '反波音',
}
const sheets = shallowRef<Sheet[]>()
const source = shallowRef<Sheet>()
const loading = ref(false)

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
        <small v-if="selected"
          >第 {{ music.cursor + 1 }} 个音 ·
          {{ selected.midi === null ? '休止' : label(selected.midi) }}</small
        >
        <small v-else>在谱面点选单个音符后可替换或删除</small>
        <button aria-label="关闭" @click="dialog?.close()"><X :size="17" /></button>
      </div>
      <div class="sections">
        <details open>
          <summary>音高与时值</summary>
          <div class="grid">
            <label class="wide"
              >音高
              <select aria-label="编辑音高" v-model="fields.midi" :disabled="fields.rest">
                <option v-for="i in 128" :key="i" :value="i - 1">
                  {{ label(i - 1) }} · MIDI {{ i - 1 }}
                </option>
              </select>
            </label>
            <label
              >拍数<input type="number" min="0" max="256" step="any" v-model="fields.length"
            /></label>
            <label class="check"><input type="checkbox" v-model="fields.rest" />休止符</label>
          </div>
        </details>
        <details open>
          <summary>和弦、歌词与表情</summary>
          <div class="grid">
            <label class="wide"
              >和弦附加音<input placeholder="MIDI 编号，空格分隔" v-model="fields.chord"
            /></label>
            <label class="wide">歌词<input maxlength="64" v-model="fields.lyric" /></label>
            <label class="wide">表情<input maxlength="64" v-model="fields.expression" /></label>
            <label
              >力度
              <select aria-label="力度" v-model="fields.dynamic">
                <option value="">无</option>
                <option v-if="fields.dynamic && !dynamics.includes(fields.dynamic)">
                  {{ fields.dynamic }}
                </option>
                <option v-for="d in dynamics" :key="d">{{ d }}</option>
              </select>
            </label>
            <label
              >装饰
              <select aria-label="装饰" v-model="fields.ornament">
                <option value="">无</option>
                <option v-if="fields.ornament && !ornaments[fields.ornament]">
                  {{ fields.ornament }}
                </option>
                <option v-for="(name, key) in ornaments" :key="key" :value="key">{{ name }}</option>
              </select>
            </label>
            <label class="wide"
              >倚音 MIDI<input
                type="number"
                min="0"
                max="127"
                placeholder="0–127"
                v-model="fields.grace"
            /></label>
            <label class="wide"
              >局部速度<input
                type="number"
                min="10"
                max="400"
                placeholder="10–400 BPM"
                v-model="fields.tempo"
            /></label>
          </div>
        </details>
        <details @toggle="loadSheets">
          <summary>附加声部 <small>{{ parts.length }} / 15</small></summary>
          <p>从曲库复制主声部。添加或移除后立即生效，可回到谱面撤销。</p>
          <div class="part">
            <select aria-label="曲库曲谱" v-model="source" :disabled="!sheets?.length">
              <option v-if="!sheets?.length" :value="undefined">
                {{ loading ? '正在读取曲库…' : '曲库暂无曲谱' }}
              </option>
              <option v-for="sheet in sheets" :key="sheet.id" :value="sheet">
                {{ sheet.name }} · {{ sheet.category }}
              </option>
            </select>
            <button :disabled="!source || parts.length >= 15" @click="changePart()">
              <Plus :size="15" />添加声部
            </button>
          </div>
          <div class="part" v-for="(part, i) in parts" :key="i">
            <span>{{ i + 1 }} · {{ part.name }}</span><small>{{ part.bpm }} BPM</small>
            <button :aria-label="'移除声部 ' + part.name" @click="changePart(i)">
              <Trash2 :size="15" />移除
            </button>
          </div>
        </details>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <button v-if="selected" class="remove" @click="apply('delete')">
          <Trash2 :size="14" />删除选中
        </button>
        <button v-if="music.cursor < music.notes.length" @click="apply('insert')">前插</button>
        <button :class="{ confirm: !selected }" @click="apply('append')">追加单音</button>
        <button v-if="selected" class="confirm" @click="apply('replace')">替换</button>
      </footer>
    </template>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(676px, calc(100vw - 32px));
  max-height: calc(100vh - 32px);
  padding: 0 22px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 14px 42px #08051440;
  font-size: 14px;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
dialog::backdrop {
  background: #08051445;
}
.head,
footer,
.part,
.check {
  display: flex;
  align-items: center;
  gap: 10px;
}
.head,
footer {
  padding: 14px 0;
}
h2 {
  font-size: 18px;
}
.head button {
  margin-left: auto;
  padding: 0 7px;
}
.sections {
  min-height: 0;
  overflow-y: auto;
  padding: 0 5px;
  margin: 0 -5px;
}
details,
footer {
  border-top: 1px solid var(--line);
}
summary {
  cursor: pointer;
  font-weight: 620;
  padding: 13px 0;
}
summary::marker {
  color: var(--muted);
}
.grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 11px 14px;
  padding-bottom: 16px;
}
.wide {
  grid-column: span 2;
}
label,
p,
button {
  font-size: 13px;
}
label,
p,
.remove {
  color: var(--muted);
}
select,
input:not([type='checkbox']),
button {
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--surface);
  color: var(--ink);
  min-height: 34px;
  padding: 0 11px;
}
select,
input:not([type='checkbox']) {
  display: block;
  width: 100%;
  margin-top: 4px;
  font: inherit;
  font-size: 14px;
}
.check {
  align-self: end;
  min-height: 34px;
  gap: 5px;
}
.check input {
  accent-color: var(--accent);
}
.part {
  margin: 10px 0;
}
.part > :first-child {
  min-width: 0;
  flex: 1;
  margin: 0;
  overflow-wrap: anywhere;
}
[role='alert'] {
  padding: 10px 0;
  color: var(--ink);
}
footer {
  justify-content: flex-end;
}
.remove {
  margin-right: auto;
  border-color: transparent;
  background: transparent;
}
button:hover:enabled {
  color: var(--green);
  background: var(--sea);
}
button.confirm {
  background: var(--accent);
  color: var(--metro-on);
  font-weight: 650;
}
@media (max-height: 750px) {
  .head,
  footer {
    padding: 10px 0;
  }
  summary {
    padding: 8px 0;
  }
  .grid {
    row-gap: 7px;
    padding-bottom: 9px;
  }
  .part {
    margin: 6px 0;
  }
}
</style>
