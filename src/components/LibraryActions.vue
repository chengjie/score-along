<script setup lang="ts">
import { tr } from '../i18n'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { Copy, Download, FolderPen, NotebookPen, PencilLine, Trash2, X } from '@lucide/vue'
import { withIntroduction, type Sheet } from '../learning/scoreFiles'
import { customIntroduction, defaultIntroduction } from '../learning/scoreIntroduction'
import IntroductionField from './IntroductionField.vue'
import MusicSource from './MusicSource.vue'
import type { MusicTarget } from '../learning/useMusicIndex'
import type { LibraryEntry } from '../learning/scoreLibrary'
import { categoryLabel, scoreTitle } from '../learning/repertoire'
import { exportScore } from '../learning/exportScore'

const props = defineProps<{
  categories: string[]
  saveSheets: (changes: Sheet[], previous?: Sheet | null) => Promise<void>
  deleteSheet: (sheet: Sheet) => Promise<void>
}>()
const emit = defineEmits<{
  copy: [sheet: Sheet]
  message: [text: string]
  music: [target: MusicTarget]
}>()
const dialog = ref<HTMLDialogElement>()
const field = ref<HTMLInputElement>()
const introductionField = ref<InstanceType<typeof IntroductionField>>()
const entry = shallowRef<LibraryEntry>()
const sheet = computed(() => entry.value?.sheet)
const busy = ref(false)
const hasDraft = ref(false)
type Field = 'name' | 'category' | 'introduction'
const titles = computed(() => ({
  name: tr('libraryActions.renameScore'),
  category: tr('libraryActions.editCategory'),
  introduction: tr('composer.editDescription'),
  delete: tr('libraryActions.deleteScore'),
}))
const labels = computed(() => ({
  name: tr('libraryActions.saveTitle'),
  category: tr('libraryActions.saveCategory'),
  introduction: tr('libraryActions.saveDescription'),
}))
const fallback = computed(() => (sheet.value ? defaultIntroduction(sheet.value) : ''))
const introduction = computed(() => customIntroduction(input.value, fallback.value))
const mode = ref<'options' | 'delete' | Field>('options')
const input = ref('')
const initialText = computed(() => {
  if (!sheet.value) return ''
  if (mode.value === 'name') return scoreTitle(sheet.value)
  if (mode.value === 'category') return categoryLabel(sheet.value.category)
  if (mode.value === 'introduction') return sheet.value.introduction || fallback.value
  return ''
})
// Refresh untouched text if the language changes while a dialog is open.
// A translated default is never an edit, and a typed value belongs to the user.
watch(initialText, (next, previous) => {
  if (input.value === previous) input.value = next
})
const changed = computed(() => {
  const key = mode.value
  if (!sheet.value || key === 'options' || key === 'delete') return false
  if (key === 'introduction') return introduction.value !== (sheet.value.introduction ?? '')
  const value = input.value.trim()
  return (key === 'category' || !!value) && value !== sheet.value[key] && value !== initialText.value
})
const problem = ref('')
async function show(target: LibraryEntry, pending: boolean, introduce = false) {
  entry.value = target
  mode.value = 'options'
  hasDraft.value = pending
  problem.value = ''
  if (introduce) {
    mode.value = 'introduction'
    input.value = initialText.value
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
  mode.value = key
  input.value = initialText.value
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
      emit('message', tr('libraryActions.removed', { v0: scoreTitle(source) }))
    } else if (mode.value === 'introduction') {
      if (!changed.value) return
      const updated = withIntroduction(source, introduction.value)
      await props.saveSheets([updated], entry.value?.local ? source : null)
      emit(
        'message',
        updated.introduction
          ? tr('libraryActions.scoreDescriptionSaved')
          : tr('libraryActions.defaultDescriptionRestored'),
      )
    } else {
      if (!changed.value) return
      const key = mode.value
      const value = input.value.trim()
      // The composer also saves both fields. Keep older drafts on their own revision.
      const saved = { ...source, [key]: value, time: Math.max(Date.now(), source.time + 1) }
      await props.saveSheets([saved], source)
      if (key === 'name') emit('message', tr('libraryActions.renamed', { v0: scoreTitle(saved) }))
      else
        emit(
          'message',
          value
            ? tr('libraryActions.categorized', { v0: categoryLabel(value) })
            : tr('libraryActions.categoryCleared'),
        )
    }
  } catch {
    problem.value =
      mode.value === 'options'
        ? tr('libraryActions.couldNotExportMusicxmlTryAgain')
        : tr('libraryActions.couldNotSaveChangesReopenThe')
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
          {{ mode === 'options' ? scoreTitle(sheet) : titles[mode] }}
        </h2>
        <button :aria-label="tr('libraryActions.closeScoreActions')" :disabled="busy" @click="close">
          <X :size="17" />
        </button>
      </div>
      <div class="options" v-if="mode === 'options'">
        <MusicSource
          v-if="entry?.local"
          :sheet-id="sheet.id"
          :disabled="busy"
          @music="
            close();
            emit('music', $event)
          "
        />
        <button v-if="entry?.local" :disabled="busy" @click="edit('name')">
          <PencilLine :size="16" />{{ tr('captureStudio.rename') }}
        </button>
        <button v-if="entry?.local" :disabled="busy" @click="edit('category')">
          <FolderPen :size="16" />{{ tr('libraryActions.editCategory') }}
        </button>
        <button :disabled="busy" @click="edit('introduction')">
          <NotebookPen :size="16" />{{ tr('composer.editDescription') }}
        </button>
        <button :disabled="busy" @click="copy">
          <Copy :size="16" />{{ tr('composer.saveACopy') }}
        </button>
        <button :disabled="busy" @click="submit">
          <Download :size="16" />{{ tr('libraryActions.exportMusicxml') }}
        </button>
        <button
          class="danger"
          v-if="entry?.local"
          :disabled="busy"
          @click="
            mode = 'delete';
            problem = ''
          "
        >
          <Trash2 :size="16" />{{ tr('libraryActions.deleteScore') }}
        </button>
        <p v-if="hasDraft">{{ tr('libraryActions.saveACopyAndExportUse') }}</p>
      </div>
      <form v-else @submit.prevent="submit">
        <template v-if="mode === 'name'">
          <label
            >{{ tr('compositionFiles.title')
            }}<input ref="field" v-model="input" maxlength="90" required :disabled="busy"
          /></label>
          <p v-if="hasDraft">{{ tr('libraryActions.thisScoreHasUnsavedChangesIf') }}</p>
        </template>
        <template v-else-if="mode === 'category'">
          <label
            >{{ tr('libraryActions.scoreCategory')
            }}<input
              ref="field"
              v-model="input"
              list="library-categories"
              maxlength="40"
              :placeholder="tr('libraryActions.enterOrSelectACategoryLeave')"
              :disabled="busy"
          /></label>
          <datalist id="library-categories">
            <option
              v-for="category in categories"
              :key="category"
              :value="category"
              :label="categoryLabel(category)"
            />
          </datalist>
          <p v-if="entry?.work">
            {{
              tr('libraryActions.theBuiltInExampleKeepsIts', { v0: categoryLabel(entry.work.grade) })
            }}
          </p>
          <p v-if="hasDraft">{{ tr('libraryActions.thisScoreHasUnsavedChangesAfter') }}</p>
        </template>
        <template v-else-if="mode === 'introduction'">
          <p class="sheet-name">{{ scoreTitle(sheet) }}</p>
          <IntroductionField
            ref="introductionField"
            v-model="input"
            :fallback="fallback"
            :disabled="busy"
          />
          <p v-if="!entry?.local">{{ tr('libraryActions.savingKeepsALocalCopyOf') }}</p>
        </template>
        <template v-else>
          <p>{{ tr('libraryActions.deleteTheLocalScoreThisAlso', { v0: scoreTitle(sheet) }) }}</p>
          <p v-if="entry?.work">{{ tr('libraryActions.theBuiltInExampleWillRevert') }}</p>
        </template>
        <footer>
          <button type="button" :disabled="busy" @click="close">{{ tr('common.cancel') }}</button>
          <button v-if="mode !== 'delete'" class="save" type="submit" :disabled="busy || !changed">
            {{ labels[mode] }}
          </button>
          <button v-else class="danger" type="submit" :disabled="busy">
            {{ tr('libraryActions.confirmScoreDeletion') }}
          </button>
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
