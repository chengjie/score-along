<script setup lang="ts">
import { scoreTitle } from '../learning/repertoire'
import { tr } from '../i18n'
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Copy, X } from '@lucide/vue'
import type { Composition } from '../learning/composition'
import { copyComposition } from '../learning/compositionSource'
import type { ScoreSpan } from '../learning/useScoreSelection'
import { signature } from '../learning/notation'
import type { Sheet } from '../learning/scoreFiles'

const props = defineProps<{
  sheet: Sheet
  selection?: ScoreSpan
  practice: boolean
  editError?: string
}>()
const emit = defineEmits<{
  close: []
  edit: []
  create: [fresh: boolean, draft?: Composition]
}>()
const dialog = ref<HTMLDialogElement>()
const { steps } = props.sheet
const selection = props.selection
let plan: ReturnType<typeof copyComposition> | undefined
let error = props.editError
if (!error) {
  try {
    plan = copyComposition(props.sheet, selection)
  } catch (e) {
    error = e instanceof Error ? e.message : tr('compositionSource.thisPassageCanTBeCopied')
  }
}
const name = ref(plan?.draft.name ?? '')
function create() {
  if (!plan) return
  emit('create', true, { ...plan.draft, name: name.value.trim() || plan.draft.name })
}
function bars({ left, right }: ScoreSpan) {
  const from = steps[left].bar
  const to = steps[right].bar
  return from === to
    ? tr('recorder.bar', { v0: from })
    : tr('scorePractice.measureRange', { v0: from, v1: to })
}
const expanded = plan && selection && (plan.left !== selection.left || plan.right !== selection.right)
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog
    class="compose-source"
    ref="dialog"
    aria-labelledby="source-title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <form @submit.prevent="create">
      <div class="row">
        <h2 id="source-title">
          {{
            editError
              ? tr('compositionSource.thisScoreCanTBeEdited')
              : selection
                ? tr('compositionSource.composeFromSelection')
                : tr('compositionSource.composeFromCopy')
          }}
        </h2>
        <button type="button" :aria-label="tr('common.close')" @click="emit('close')">
          <X :size="18" />
        </button>
      </div>
      <div class="copy-range">
        <strong>{{ scoreTitle(sheet) }}</strong>
        <template v-if="plan">
          <span>{{
            tr('compositionSource.melody1Bpm', {
              v0: bars(plan),
              v1: signature[(steps[plan.left].fifths ?? 0) + 7],
              v2: steps[plan.left].beats ?? 4,
              v3: 4 / steps[plan.left].unit,
              v4: sheet.bpm,
            })
          }}</span>
          <template v-if="expanded && selection">
            <div class="extent" :aria-label="tr('compositionSource.copyRange')">
              <span v-if="plan.left < selection.left">{{
                selection.left - plan.left === 1
                  ? tr('compositionSource.precedingNote')
                  : tr('compositionSource.includePrecedingNotes', { v0: selection.left - plan.left })
              }}</span>
              <b>{{
                selection.right === selection.left
                  ? tr('compositionSource.singleNote')
                  : tr('compositionSource.notesSelected', { v0: selection.right - selection.left + 1 })
              }}</b>
              <span v-if="plan.right > selection.right">{{
                plan.right - selection.right === 1
                  ? tr('compositionSource.followingNote')
                  : tr('compositionSource.includeFollowingNotes', { v0: plan.right - selection.right })
              }}</span>
            </div>
            <span>{{ tr('compositionSource.toKeepCompleteBarsAndTies', { v0: bars(plan) }) }}</span>
          </template>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
      <template v-if="plan">
        <label
          >{{ tr('compositionSource.copyTitle')
          }}<input v-model="name" maxlength="90" :placeholder="plan.draft.name"
        /></label>
        <p v-if="selection">{{ tr('compositionSource.copyTheMelodyAndMarkingsIn') }}</p>
        <p v-else>{{ tr('compositionSource.copyTheFullMelodyMarkingsAnd') }}</p>
      </template>
      <div class="row actions">
        <button type="button" class="link" @click="emit('create', true)">
          {{ tr('compositionSource.newBlankScore') }}
        </button>
        <button v-if="practice" type="button" class="link" @click="emit('create', false)">
          {{ tr('compositionSource.resumeLatestDraft') }}
        </button>
        <button type="button" class="cancel" @click="emit('close')">{{ tr('common.cancel') }}</button>
        <button v-if="plan" class="primary" type="submit">
          <Copy :size="15" />{{ tr('compositionSource.createCopy') }}
        </button>
        <button v-else class="primary" type="button" @click="emit('edit')">
          {{ tr('compositionSource.backToOriginal') }}
        </button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.compose-source {
  margin: auto;
  width: min(492px, 92vw);
  max-height: 86vh;
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: 0 18px 48px #07061555;
  font-size: 14px;
}
.compose-source::backdrop {
  background: rgb(6 7 15 / 0.6);
}
form {
  padding: 22px;
  display: grid;
  gap: 16px;
}
.row,
label {
  display: flex;
  gap: 12px;
  align-items: center;
}
h2 {
  margin-right: auto;
  font-size: 18px;
}
.copy-range {
  display: grid;
  gap: 6px;
  background: var(--surface);
  border-radius: 10px;
  padding: 14px;
  overflow-wrap: anywhere;
}
.copy-range span,
p {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--muted);
}
.extent {
  margin-block: 5px;
  display: flex;
  gap: 2px;
  text-align: center;
  font-size: 13px;
  border-radius: 6px;
  overflow: hidden;
}
.extent > * {
  flex: 1;
  padding: 6px 2px;
  background: var(--sea);
  line-height: 1.6;
}
.extent b {
  background: var(--accent);
  color: var(--on-primary);
}
.compose-source form label {
  margin: 0;
  min-height: 0;
  border: 0;
  padding: 0;
}
label input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  color: inherit;
  font: inherit;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
}
.cancel {
  margin-left: auto;
}
.actions {
  flex-wrap: wrap;
}
.actions button {
  font-size: 13px;
  white-space: nowrap;
}
</style>
