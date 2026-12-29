<script setup lang="ts">
import { scoreTitle, categoryLabel } from '../learning/repertoire'
import { tr, uiLabel } from '../i18n'
import { computed, nextTick, ref, shallowRef } from 'vue'
import { FilePenLine, PencilLine, Search, Trash2, X } from '@lucide/vue'
import { deleteComposition, type Composition } from '../learning/composition'
import { draftTitle, draftTime, filterDrafts, type LibraryDraft } from '../learning/scoreLibrary'
import { libraryKeys } from '../learning/libraryKeys'

const props = defineProps<{ drafts: LibraryDraft[]; disabled: boolean }>()
const emit = defineEmits<{ resume: [id: string]; refresh: []; create: [] }>()
const query = ref('')
const input = ref<HTMLInputElement>()
const results = computed(() => filterDrafts(props.drafts, query.value))
const dialog = ref<HTMLDialogElement>()
const selected = shallowRef<Composition>()
const problem = ref('')
async function confirm(draft: Composition) {
  selected.value = draft
  problem.value = ''
  await nextTick()
  dialog.value?.showModal()
}
function remove() {
  const draft = selected.value
  if (!draft) return
  try {
    if (!deleteComposition(draft.id, draft)) {
      problem.value = tr('libraryDrafts.theDraftHasChangedReturnTo')
      emit('refresh')
      return
    }
    emit('refresh')
    dialog.value?.close()
  } catch {
    problem.value = tr('libraryDrafts.couldNotDeleteTheDraftTry')
  }
}
</script>

<template>
  <div class="drafts">
    <div class="repertoire">
      <div class="search">
        <Search :size="16" aria-hidden="true" />
        <input
          type="text"
          v-model="query"
          ref="input"
          :aria-label="tr('libraryDrafts.searchDrafts')"
          :placeholder="tr('libraryDrafts.searchDraftOrOriginalTitleCategory')"
        />
        <button
          v-if="query"
          :aria-label="tr('libraryDrafts.clearSearch')"
          @click="
            query = '';
            input?.focus()
          "
        >
          <X :size="14" />
        </button>
      </div>
      <span>{{ tr('libraryDrafts.draftsStayOnThisDeviceSave') }}</span>
    </div>
    <ul
      v-if="results.length"
      class="draft-list"
      :aria-label="tr('libraryDrafts.draftList')"
      data-score-collection
    >
      <li v-for="{ draft, sheet, stale, label } in results" :key="draft.id">
        <button
          class="open-draft"
          :disabled="disabled"
          data-score-entry
          @keydown="libraryKeys($event)"
          :aria-label="tr('libraryDrafts.continueEditing') + draftTitle(draft)"
          @click="emit('resume', draft.id)"
        >
          <span class="icon"><FilePenLine :size="20" /></span>
          <span class="draft-info">
            <span class="caption">
              <b :title="draftTitle(draft)">{{ draftTitle(draft) }}</b>
              <small :class="{ attention: stale }">{{ uiLabel(label) }}</small>
            </span>
            <span class="details">
              {{
                [
                  sheet &&
                    sheet.name !== draft.name &&
                    tr('libraryDrafts.original') + scoreTitle(sheet),
                  categoryLabel(draft.category),
                  draft.music.notes.length + tr('libraryDrafts.notes'),
                  draft.music.bpm + ' BPM',
                  draft.raw?.trim() && tr('libraryDrafts.pendingNumberedNotation'),
                  stale && tr('libraryDrafts.saveAsACopy'),
                ]
                  .filter(Boolean)
                  .join(' · ')
              }}
            </span>
          </span>
          <span class="time">{{ draftTime(draft.modified) }}</span>
          <span class="continue"
            ><PencilLine :size="15" />{{ tr('libraryDrafts.continueEditing2') }}</span
          >
        </button>
        <button
          class="remove"
          :disabled="disabled"
          :aria-label="tr('libraryDrafts.deleteDraft') + draftTitle(draft)"
          :title="tr('compositionFiles.deleteDraft')"
          @click="confirm(draft)"
        >
          <Trash2 :size="16" />
        </button>
      </li>
    </ul>
    <div v-else class="empty" role="status">
      <Search v-if="drafts.length" :size="25" aria-hidden="true" />
      <svg v-else class="empty-staff" viewBox="0 0 600 84" aria-hidden="true">
        <path
          v-for="i in 5"
          :key="i"
          :transform="'translate(0 ' + (i * 6 - 18) + ')'"
          d="M0 35 C110 16 140 76 252 45 S434 17 510 43 Q550 57 600 52"
        />
        <g transform="translate(163 54) rotate(-10)">
          <ellipse rx="6" ry="4" />
          <path d="M5 0v-26q9 4 8 12" />
        </g>
        <g transform="translate(286 30) rotate(-12)">
          <ellipse rx="6" ry="4" />
          <path d="M5 0v-24h28v23" />
          <ellipse cx="28" cy="-1" rx="6" ry="4" />
        </g>
        <g transform="translate(448 38)">
          <ellipse rx="6" ry="4" />
          <path d="M5 0v-27" />
        </g>
      </svg>
      <b>{{
        drafts.length ? tr('libraryDrafts.noMatchingDrafts') : tr('libraryDrafts.noDraftsYet')
      }}</b>
      <button
        v-if="drafts.length"
        @click="
          query = '';
          input?.focus()
        "
      >
        {{ tr('libraryDrafts.clearFilters') }}
      </button>
      <template v-else
        >{{ tr('libraryDrafts.editsYouHavenTSavedTo') }}
        <button :disabled="disabled" @click="emit('create')">
          {{ tr('libraryDrafts.createAScore') }}
        </button>
      </template>
    </div>
    <dialog ref="dialog" :aria-label="tr('compositionFiles.deleteDraft')" @click.self="dialog?.close()">
      <div v-if="selected">
        <h2>{{ tr('libraryDrafts.deleteTheDraftOf', { v0: draftTitle(selected) }) }}</h2>
        <p>{{ tr('libraryDrafts.thisCanTBeUndoneSaved') }}</p>
        <p v-if="problem" role="alert">{{ problem }}</p>
        <footer>
          <button autofocus @click="dialog?.close()">{{ tr('common.cancel') }}</button>
          <button class="danger" :disabled="!!problem" @click="remove">
            {{ tr('compositionFiles.deleteDraft') }}
          </button>
        </footer>
      </div>
    </dialog>
  </div>
</template>

<style scoped>
.drafts {
  color: var(--muted);
}
.repertoire,
.search,
.draft-list li,
.caption,
.continue,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
}
.repertoire {
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 14px;
  font-size: 12px;
  flex-wrap: wrap;
}
.search {
  flex: 1;
  min-width: 240px;
  background: var(--field);
  border: 1px solid var(--line);
  height: var(--control-height);
  padding: 0 11px;
  border-radius: var(--control-radius);
  box-shadow: var(--shadow-sm);
}
.search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--sea);
}
.drafts .repertoire .search input {
  border: 0;
  background: transparent;
  flex: 1;
  min-width: 0;
  box-shadow: none;
  outline: 0;
  font: inherit;
  font-size: 13px;
  color: var(--ink);
  padding: 0;
}
.draft-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.draft-list li {
  margin: 0;
  min-width: 0;
  padding-right: 12px;
  border-radius: 13px;
  position: relative;
}
.draft-list li + li:before {
  position: absolute;
  content: '';
  inset: 0 16px auto;
  border-top: 1px solid var(--line);
  pointer-events: none;
}
.draft-list li:hover {
  background: color-mix(in srgb, var(--sea) 56%, var(--panel));
}
.draft-list .open-draft {
  flex: 1;
  text-align: left;
  min-width: 0;
  padding: 13px 6px 13px 16px;
  border-radius: 12px;
  gap: 14px;
  font-weight: 450;
}
.draft-info {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 5px;
}
.icon,
.remove {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 9px;
  flex: none;
}
.icon,
.caption small {
  background: var(--sea);
  color: var(--green);
}
.caption small {
  border-radius: 5px;
  padding: 2px 6px;
  font-size: 11px;
  white-space: nowrap;
}
.caption small.attention {
  background: var(--surface);
  color: var(--ink);
}
.caption b,
.details {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.caption b,
.empty b {
  color: var(--ink);
  font-size: 15px;
  font-weight: 610;
}
.details,
.time {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.continue {
  color: var(--green);
  gap: 5px;
  font-weight: 550;
}
.remove:hover,
.danger:hover {
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.remove:hover,
.danger,
[role='alert'] {
  color: #ac3049;
}
:root[data-theme='night'] :is(.remove:hover, .danger, [role='alert']) {
  color: #ff92a4;
}
.empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 52px 16px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.empty-staff {
  width: min(100%, 660px);
  height: clamp(54px, 9vh, 94px);
  stroke: var(--accent);
  fill: none;
  mask-image: linear-gradient(90deg, transparent, black 33% 67%, transparent);
}
.empty-staff > path {
  stroke-width: 1;
  opacity: 0.35;
}
.empty-staff ellipse {
  fill: var(--accent);
}
.empty button {
  color: var(--green);
  padding: 6px;
}
dialog {
  width: min(405px, 90vw);
  margin: auto;
  color: var(--ink);
  padding: 0;
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 15px;
}
dialog::backdrop {
  background: #08091399;
}
dialog > div {
  padding: 22px;
}
h2 {
  font-size: 17px;
  overflow-wrap: anywhere;
}
dialog p {
  line-height: 1.6;
  margin: 12px 0 18px;
  color: var(--muted);
}
footer {
  justify-content: flex-end;
}
footer button {
  padding: 8px 15px;
  border-radius: 8px;
  border: 1px solid var(--line);
}
@container library (max-width:600px) {
  .time {
    display: none;
  }
}
</style>
