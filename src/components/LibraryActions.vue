<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from 'vue'
import { Copy, Download, FolderPen, NotebookPen, PencilLine, Trash2, X } from '@lucide/vue'
import { withIntroduction, type Sheet } from '../learning/scoreFiles'
import { customIntroduction, defaultIntroduction } from '../learning/scoreIntroduction'
import IntroductionField from './IntroductionField.vue'
import type { LibraryEntry } from '../learning/scoreLibrary'
import { exportScore } from '../learning/exportScore'

const props = defineProps<{
  categories: string[]
  saveSheets: (changes: Sheet[], previous?: Sheet | null) => Promise<void>
  deleteSheet: (sheet: Sheet) => Promise<void>
}>()
const emit = defineEmits<{ copy: [sheet: Sheet]; message: [text: string] }>()
const dialog = ref<HTMLDialogElement>()
const field = ref<HTMLInputElement>()
const introductionField = ref<InstanceType<typeof IntroductionField>>()
const entry = shallowRef<LibraryEntry>()
const sheet = computed(() => entry.value?.sheet)
const busy = ref(false)
const hasDraft = ref(false)
type Field = 'name' | 'category' | 'introduction'
const titles = {
  name: '重命名曲谱',
  category: '编辑分类',
  introduction: '编辑介绍',
  delete: '删除曲谱',
}
const labels = { name: '保存曲名', category: '保存分类', introduction: '保存介绍' }
const fallback = computed(() => (sheet.value ? defaultIntroduction(sheet.value) : ''))
const introduction = computed(() => customIntroduction(input.value, fallback.value))
const mode = ref<'options' | 'delete' | Field>('options')
const input = ref('')
const changed = computed(() => {
  const key = mode.value
  if (!sheet.value || key === 'options' || key === 'delete') return false
  if (key === 'introduction') return introduction.value !== (sheet.value.introduction ?? '')
  const value = input.value.trim()
  return (key === 'category' || !!value) && value !== sheet.value[key]
})
const problem = ref('')
async function show(target: LibraryEntry, pending: boolean, introduce = false) {
  entry.value = target
  mode.value = 'options'
  hasDraft.value = pending
  problem.value = ''
  if (introduce) {
    input.value = target.sheet.introduction || fallback.value
    mode.value = 'introduction'
  }
  await nextTick()
  dialog.value?.showModal()
  if (introduce) introductionField.value?.select()
}
function close() {
  if (busy.value) return
  dialog.value?.close()
  entry.value = undefined
}
async function edit(key: Field) {
  if (!sheet.value) return
  problem.value = ''
  input.value = key === 'introduction' ? sheet.value.introduction || fallback.value : sheet.value[key]
  mode.value = key
  await nextTick()
  field.value?.select()
  introductionField.value?.select()
}
function copy() {
  const source = sheet.value
  if (!source || busy.value) return
  close()
  emit('copy', source)
}
async function submit() {
  const source = sheet.value
  if (!source || busy.value) return
  problem.value = ''
  busy.value = true
  try {
    if (mode.value === 'options') emit('message', await exportScore(source))
    else if (mode.value === 'delete') {
      await props.deleteSheet(source)
      emit('message', '已删除「' + source.name + '」的本机曲谱')
    } else if (mode.value === 'introduction') {
      if (!changed.value) return
      const updated = withIntroduction(source, introduction.value)
      await props.saveSheets([updated], entry.value?.local ? source : null)
      emit('message', updated.introduction ? '曲谱介绍已保存' : '已恢复默认介绍')
    } else {
      if (!changed.value) return
      const key = mode.value
      const value = input.value.trim()
      // The composer also saves both fields. Keep older drafts on their own revision.
      const saved = { ...source, [key]: value, time: Math.max(Date.now(), source.time + 1) }
      await props.saveSheets([saved], source)
      if (key === 'name') emit('message', '曲名已改为「' + value + '」')
      else emit('message', value ? '分类已改为「' + value + '」' : '已清除分类')
    }
  } catch {
    problem.value =
      mode.value === 'options' ? '未能导出 MusicXML，请重试。' : '未能保存更改，请重新打开曲库后再试。'
  } finally {
    busy.value = false
  }
  if (!problem.value) close()
}
defineExpose({ show })
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="actions-title"
    :class="{ introducing: mode === 'introduction' }"
    @cancel.prevent="close"
    @click.self="close"
  >
    <div v-if="sheet">
      <div class="caption">
        <h2 id="actions-title">
          {{ mode === 'options' ? sheet.name : titles[mode] }}
        </h2>
        <button aria-label="关闭曲谱操作" :disabled="busy" @click="close"><X :size="17" /></button>
      </div>
      <div class="options" v-if="mode === 'options'">
        <button v-if="entry?.local" :disabled="busy" @click="edit('name')">
          <PencilLine :size="16" />重命名
        </button>
        <button v-if="entry?.local" :disabled="busy" @click="edit('category')">
          <FolderPen :size="16" />编辑分类
        </button>
        <button :disabled="busy" @click="edit('introduction')">
          <NotebookPen :size="16" />编辑介绍
        </button>
        <button :disabled="busy" @click="copy"><Copy :size="16" />另存副本</button>
        <button :disabled="busy" @click="submit"><Download :size="16" />导出 MusicXML</button>
        <button
          class="danger"
          v-if="entry?.local"
          :disabled="busy"
          @click="
            mode = 'delete';
            problem = ''
          "
        >
          <Trash2 :size="16" />删除曲谱
        </button>
        <p v-if="hasDraft">另存和导出使用已保存的版本。未保存的修改可从「草稿」继续编辑。</p>
      </div>
      <form v-else @submit.prevent="submit">
        <template v-if="mode === 'name'">
          <label
            >曲名<input ref="field" v-model="input" maxlength="90" required :disabled="busy"
          /></label>
          <p v-if="hasDraft">
            此曲还有未保存的修改。重命名后，旧版草稿需要另存副本。也可以取消，在编辑器中一起修改曲名和曲谱。
          </p>
        </template>
        <template v-else-if="mode === 'category'">
          <label
            >曲谱分类<input
              ref="field"
              v-model="input"
              list="library-categories"
              maxlength="40"
              placeholder="输入或选择分类，留空可清除"
              :disabled="busy"
          /></label>
          <datalist id="library-categories">
            <option v-for="category in categories" :key="category" :value="category" />
          </datalist>
          <p v-if="entry?.work">内置谱例仍保留「{{ entry.work.grade }}」难度。</p>
          <p v-if="hasDraft">此曲还有未保存的修改。更改分类后，旧版草稿需要另存副本。</p>
        </template>
        <template v-else-if="mode === 'introduction'">
          <p class="sheet-name">{{ sheet.name }}</p>
          <IntroductionField
            ref="introductionField"
            v-model="input"
            :fallback="fallback"
            :disabled="busy"
          />
          <p v-if="!entry?.local">保存后会在本机保留这首内置谱例，曲库中仍只显示一份。</p>
        </template>
        <template v-else>
          <p>
            确定删除「{{
              sheet.name
            }}」的本机曲谱？书签和历史评分会一起删除，录音和未保存的草稿会保留。此操作无法撤销。
          </p>
          <p v-if="entry?.work">内置谱例将恢复到原始版本。</p>
        </template>
        <footer>
          <button type="button" :disabled="busy" @click="close">取消</button>
          <button v-if="mode !== 'delete'" class="save" type="submit" :disabled="busy || !changed">
            {{ labels[mode] }}
          </button>
          <button v-else class="danger" type="submit" :disabled="busy">确认删除曲谱</button>
        </footer>
      </form>
      <p v-if="problem" role="alert">{{ problem }}</p>
    </div>
  </dialog>
</template>

<style scoped>
dialog {
  width: min(386px, 90vw);
  margin: auto;
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border-radius: 16px;
  border: 1px solid var(--line);
  box-shadow: 0 15px 64px #0004;
}
dialog::backdrop {
  background: #08091399;
}
dialog.introducing {
  width: min(460px, 90vw);
}
.sheet-name {
  margin: 0 6px;
  font-size: 13px;
}
dialog > div {
  padding: 16px;
}
.caption,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  justify-content: space-between;
}
.caption {
  padding: 0 0 12px 6px;
}
h2 {
  font-size: 16px;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
button {
  padding: 9px 13px;
  border-radius: 8px;
}
.caption button {
  padding: 7px;
  color: var(--muted);
}
button:enabled:hover {
  background: var(--surface);
}
.options {
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.options button {
  justify-content: flex-start;
  width: 100%;
  gap: 12px;
}
p {
  margin: 8px 6px;
  color: var(--muted);
  line-height: 1.6;
  overflow-wrap: anywhere;
}
.danger,
p[role='alert'] {
  color: #ac3049;
}
:root[data-theme='night'] :is(.danger, p[role='alert']) {
  color: #ff92a4;
}
.danger:enabled:hover {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
form label {
  display: grid;
  gap: 7px;
  margin: 0;
  border: 0;
}
form label input {
  font: inherit;
  padding: 9px 10px;
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--ink);
  border-radius: 8px;
  min-width: 0;
  width: 100%;
}
footer {
  justify-content: flex-end;
  margin-top: 18px;
}
footer button {
  border: 1px solid var(--line);
}
.save,
.save:enabled:hover {
  background: var(--green);
  color: var(--on-primary);
}
</style>
