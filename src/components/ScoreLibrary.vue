<script setup lang="ts">
import { tr } from '../i18n'
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue'
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
  Disc3,
  Ellipsis,
  Eye,
  FileUp,
  Files,
  LayoutGrid,
  List,
  ListChecks,
  Music2,
  PencilLine,
  Plus,
  Repeat2,
  ScanLine,
  Search,
  Star,
  X,
} from '@lucide/vue'
import { readScore, sheetFromPart, type Sheet } from '../learning/scoreFiles'
import type { HarmonicaTuning } from '../learning/harmonicaPractice'
import { NumberScore, ScoreBooks } from './musicIcons'
import LibraryActions from './LibraryActions.vue'
import LibraryDrafts from './LibraryDrafts.vue'
import { compositionDrafts, type Composition } from '../learning/composition'
import { importEditorDraft } from '../learning/compositionLegacy'
import Repertoire from './Repertoire.vue'
import RepertoireCard from './RepertoireCard.vue'
import ScoreGrade from './ScoreGrade.vue'
import ScoreQuickLook from './ScoreQuickLook.vue'
import { categoryLabel, editionWork, scoreTitle, stages } from '../learning/repertoire'
import { libraryKeys } from '../learning/libraryKeys'
import {
  filterEntries,
  draftTime,
  draftTitle,
  libraryDrafts,
  initialFilters,
  keyName,
  libraryEntries,
  meter,
  rangeError,
  scoreGrade,
  type LibraryEntry,
  type LibraryFilters,
} from '../learning/scoreLibrary'

const VocalImport = defineAsyncComponent(() => import('./VocalImport.vue'))
const props = defineProps<{
  a4: number
  topD: boolean
  tunings: ReadonlyMap<string, HarmonicaTuning>
  sheets: Sheet[]
  featured: {
    title: string
    label: string
    detail: string
    action: string
    markCount?: number
    star?: boolean
  }
  saveSheets: (changes: Sheet[], previous?: Sheet | null) => Promise<void>
  deleteSheet: (s: Sheet) => Promise<void>
}>()
const emit = defineEmits<{
  resume: []
  resumeDraft: [id: string]
  openFull: []
  open: [sheet: Sheet]
  bookmarks: [sheet: Sheet]
  edit: [sheet: Sheet]
  create: [action: 'scan' | 'numbers']
  compose: [sheet?: Sheet]
  read: [e: Event]
}>()
const filters = defineModel<LibraryFilters>('filters', { required: true })
const graded = defineModel<boolean>('graded', { required: true })
const layoutKey = 'studio.library.favorites.layout'
const grid = ref(localStorage.getItem(layoutKey) === 'grid')
const showGrid = computed(() => graded.value || grid.value)
watch(grid, (value) => {
  try {
    localStorage.setItem(layoutKey, value ? 'grid' : 'list')
  } catch {
    // Keep the current layout usable even if the WebView cannot persist it.
  }
})
const quick = shallowRef<{ id: string; trigger: HTMLElement }>()
const previewEntry = computed(
  () => quick.value && entries.value.find((entry) => entry.sheet.id === quick.value?.id),
)
function peek(entry: LibraryEntry, event: Event) {
  if (event.currentTarget instanceof HTMLElement)
    quick.value = { id: entry.sheet.id, trigger: event.currentTarget }
}
function finishPeek(action?: 'open' | 'edit' | 'compose') {
  const target = quick.value
  const entry = previewEntry.value
  if (!target || !entry) return
  quick.value = undefined
  if (action === 'open') emit('open', entry.sheet)
  else if (action === 'edit') emit('edit', entry.sheet)
  else if (action === 'compose') emit('compose', entry.sheet)
  else
    void nextTick(() => {
      if (target.trigger.isConnected) target.trigger.focus({ preventScroll: true })
      else resetFocus()
    })
}
function resetFocus() {
  document.querySelector<HTMLInputElement>('.score-library .search input')?.focus()
}
const batchBusy = ref(false)
const batchStatus = ref(importEditorDraft())
const actions = ref<InstanceType<typeof LibraryActions>>()
const showingDrafts = ref(false)
const localDrafts = shallowRef<Composition[]>([])
function loadDrafts() {
  try {
    localDrafts.value = compositionDrafts()
  } catch {
    batchStatus.value = tr('scoreLibrary.couldnTReadLocalDraftsCheck')
  }
}
loadDrafts()
const drafts = computed(() => libraryDrafts(localDrafts.value, props.sheets))
const activeDrafts = computed(
  () => new Set(drafts.value.flatMap(({ sheet, stale }) => (sheet && !stale ? [sheet.id] : []))),
)
const recent = computed(() => drafts.value[0]?.draft)
function switchCollection(tab: 'all' | 'favorites' | 'drafts') {
  if (tab === 'drafts') {
    endSelection()
    loadDrafts()
    showingDrafts.value = true
  } else {
    showingDrafts.value = false
    graded.value = tab === 'all'
  }
}

async function importGroup(e: Event) {
  const el = e.target as HTMLInputElement,
    files = Array.from(el.files ?? [])
  el.value = ''
  if (!files.length || batchBusy.value) return
  switchCollection('all')
  endSelection()
  batchStatus.value = tr('scoreLibrary.importing') + files.length + tr('scoreLibrary.scores')
  if (files.length > 50) {
    batchStatus.value = tr('scoreLibrary.upTo50ScoresPerBatch')
    return
  }
  const add: Sheet[] = [],
    fail: string[] = []
  batchBusy.value = true
  try {
    for (const f of files) {
      try {
        const parts = await readScore(f)
        add.push({
          ...sheetFromPart(f.name, parts, 0),
          name: f.name,
          category: '批量导入',
        })
      } catch {
        fail.push(f.name)
      }
    }
    if (add.length) {
      await props.saveSheets(add)
      resetFilters()
    }
    batchStatus.value =
      tr('scoreLibrary.saved') +
      add.length +
      tr('scoreLibrary.scores2') +
      (fail.length ? tr('scoreLibrary.unrecognized') + fail.join('、') : '')
  } catch {
    batchStatus.value = tr('scoreLibrary.couldnTSaveToMyScores')
  } finally {
    batchBusy.value = false
  }
}

const multi = ref<HTMLInputElement>()
const single = ref<HTMLInputElement>()
const menu = ref(false)
const trigger = ref<HTMLButtonElement>()
const options = ref<HTMLElement>()
watch(menu, (open, _, cleanup) => {
  if (!open) return
  const outside = (e: Event) => {
    if (!options.value?.contains(e.target as Node)) menu.value = false
  }
  document.addEventListener('pointerdown', outside)
  document.addEventListener('focusin', outside)
  cleanup(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('focusin', outside)
  })
})
const tags = ref('')
const managing = ref(false)
const selected = ref(new Set<string>())
const entries = computed(() => libraryEntries(props.sheets))
const favorites = computed(() => props.sheets.filter((s) => s.star))
const categorySuggestions = computed(() => [
  ...new Set([...stages, ...props.sheets.map((sheet) => sheet.category).filter(Boolean)]),
])
const categories = computed(() => {
  const choices = new Set(graded.value ? stages : [])
  for (const s of graded.value ? props.sheets : favorites.value) choices.add(s.category || '未分类')
  return [...choices]
})
const results = computed(() => {
  const visible = filterEntries(entries.value, filters.value, graded.value, props.tunings)
  // Batch tags apply only to stored documents, never to catalog previews.
  return managing.value ? visible.filter((entry) => entry.local) : visible
})
const checked = computed(() =>
  results.value.map((e) => e.sheet).filter((s) => selected.value.has(s.id)),
)
const allSelected = computed(
  () => results.value.length > 0 && checked.value.length === results.value.length,
)
watch(results, () => {
  // A selection applies only to visible rows, including after a search is cleared.
  selected.value = new Set(checked.value.map((s) => s.id))
})
watch(
  graded,
  () => {
    showingDrafts.value = false
    endSelection()
    resetFilters()
    batchStatus.value = ''
  },
  { flush: 'sync' },
)
watch(
  categories,
  (choices) => {
    if (filters.value.category && !choices.includes(filters.value.category)) filters.value.category = ''
  },
  { immediate: true },
)
function resetFilters() {
  filters.value = initialFilters()
}
function endSelection() {
  managing.value = false
  tags.value = ''
  selected.value.clear()
}
function chooseFiles(batch: boolean) {
  dismissMenu()
  if (batch) multi.value?.click()
  else single.value?.click()
}
function openFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  // Some file pickers let users override the file type filter.
  if (/\.(pdf|png|jpe?g)$/i.test(file.name)) {
    batchStatus.value = tr('scoreLibrary.chooseImportScoreScanStaffImage')
  } else if (file.type.startsWith('audio/') && !/\.midi?$/i.test(file.name)) {
    batchStatus.value = tr('scoreLibrary.chooseImportScoreExtractMelodyFrom')
  } else {
    showingDrafts.value = false
    batchStatus.value = ''
    emit('read', e)
    return
  }
  input.value = ''
}
function dismissMenu() {
  menu.value = false
  trigger.value?.focus({ preventScroll: true })
}
const audioDialog = ref<HTMLDialogElement>()
const analyzing = ref(false)
const audioError = ref('')
function openAudio() {
  dismissMenu()
  audioError.value = ''
  analyzing.value = true
  audioDialog.value?.showModal()
}
function closeAudio() {
  if (batchBusy.value) return
  audioDialog.value?.close()
  analyzing.value = false
}
async function saveMelody(sheet: Sheet) {
  if (batchBusy.value) return
  batchBusy.value = true
  audioError.value = ''
  try {
    await props.saveSheets([sheet])
  } catch {
    audioError.value = tr('scoreLibrary.couldnTSaveTheMelodyCheck')
    return
  } finally {
    batchBusy.value = false
  }
  closeAudio()
  switchCollection('all')
  resetFilters()
  emit('open', sheet)
}
function toggleRow(id: string) {
  if (selected.value.has(id)) selected.value.delete(id)
  else selected.value.add(id)
}
async function favorite(s: Sheet) {
  if (batchBusy.value) return
  batchBusy.value = true
  batchStatus.value = ''
  try {
    await props.saveSheets([{ ...s, star: !s.star }])
  } catch {
    batchStatus.value = tr('scoreLibrary.couldnTSaveFavoriteStatusTry')
  } finally {
    batchBusy.value = false
  }
}
const labels = computed(() =>
  tags.value
    .trim()
    .split(/[,，\s]+/)
    .filter(Boolean),
)
async function tagGroup(remove = false) {
  if (batchBusy.value || !labels.value.length || !checked.value.length) return
  const changes = checked.value.map((s) => ({
    ...s,
    tags: remove
      ? (s.tags ?? []).filter((t) => !labels.value.includes(t))
      : [...new Set([...(s.tags ?? []), ...labels.value])],
  }))
  batchBusy.value = true
  try {
    await props.saveSheets(changes)
    batchStatus.value = tr('scoreLibrary.tagsUpdated') + changes.length + tr('scoreLibrary.scores2')
    endSelection()
  } catch {
    batchStatus.value = tr('scoreLibrary.couldnTSaveTags')
  } finally {
    batchBusy.value = false
  }
}
function title(source: Sheet | string) {
  const name = typeof source === 'string' ? source : scoreTitle(source)
  return name.replace(/\.(musicxml|xml|mxl|midi?)$/i, '') || name
}
function source(s: Sheet) {
  if (editionWork(s.id)) return tr('scoreLibrary.builtInExample')
  const ext = s.name.match(/\.(musicxml|xml|mxl|midi?)$/i)?.[1].toLowerCase()
  if (!ext) return tr('scoreLibrary.localScore')
  if (ext.startsWith('mid')) return 'MIDI'
  return ext === 'mxl' ? 'MXL' : 'MusicXML'
}
</script>
<template>
  <Teleport defer to="#score-actions">
    <div class="file-actions">
      <div class="import-options" ref="options" @keydown.esc.stop.prevent="dismissMenu">
        <button
          ref="trigger"
          :disabled="batchBusy"
          :aria-expanded="menu"
          @click="
            trigger?.focus();
            menu = !menu
          "
        >
          <FileUp :size="16" />{{ tr('compositionActions.importScore') }}<ChevronDown :size="15" />
        </button>
        <div
          class="file-menu"
          v-if="menu"
          role="group"
          :aria-label="tr('scoreLibrary.chooseHowToImport')"
        >
          <strong>{{ tr('scoreLibrary.chooseHowToImport') }}</strong>
          <button @click="chooseFiles(false)">
            <FileUp :size="18" /><span
              >{{ tr('scoreLibrary.openScoreFile')
              }}<small>{{ tr('scoreLibrary.previewMusicxmlMxlOrMidiBefore') }}</small></span
            >
          </button>
          <button @click="emit('create', 'scan')">
            <ScanLine :size="18" /><span
              >{{ tr('scoreLibrary.scanStaffImageOrPdf')
              }}<small>{{ tr('scoreLibrary.printedSingleVoiceScorePngJpg') }}</small></span
            >
          </button>
          <button @click="emit('create', 'numbers')">
            <NumberScore :size="18" /><span
              >{{ tr('composer.enterNumberedNotation')
              }}<small>{{ tr('scoreLibrary.typeOrPasteNumberedNotationPhotos') }}</small></span
            >
          </button>
          <button @click="openAudio">
            <AudioLines :size="18" /><span
              >{{ tr('scoreLibrary.extractMelodyFromAudio')
              }}<small>{{ tr('scoreLibrary.extractLeadVocalsFromASong') }}</small></span
            >
          </button>
          <div class="batch">
            <button @click="chooseFiles(true)">
              <Files :size="18" /><span
                >{{ tr('scoreLibrary.batchImportScores')
                }}<small>{{ tr('scoreLibrary.saveUpTo50MusicxmlMxl') }}</small></span
              >
            </button>
          </div>
          <small>{{ tr('scoreLibrary.onlyImportMaterialYouHavePermission') }}</small>
        </div>
      </div>
      <button class="new-score" :disabled="batchBusy" @click="emit('compose')">
        <Plus :size="16" />{{ tr('common.newScore') }}
      </button>
      <input
        hidden
        ref="single"
        type="file"
        accept=".musicxml,.xml,.mxl,.mid,.midi"
        :aria-label="tr('scoreLibrary.chooseMusicxml')"
        @change="openFile"
      />
      <input
        hidden
        ref="multi"
        type="file"
        accept=".musicxml,.xml,.mxl,.mid,.midi"
        multiple
        :aria-label="tr('scoreLibrary.selectMultipleScores')"
        @change="importGroup"
      />
    </div>
  </Teleport>
  <dialog
    ref="audioDialog"
    class="audio-import"
    :aria-label="tr('scoreLibrary.localAudioAnalysis')"
    @cancel.prevent="closeAudio"
  >
    <p v-if="audioError" role="alert">{{ audioError }}</p>
    <VocalImport v-if="analyzing" :a4="a4" :inert="batchBusy" @close="closeAudio" @save="saveMelody" />
  </dialog>
  <ScoreQuickLook
    v-if="previewEntry"
    :sheet="previewEntry.sheet"
    :local="previewEntry.local"
    @introduce="actions?.show(previewEntry, false, true)"
    @close="finishPeek()"
    @open="finishPeek('open')"
    @edit="finishPeek('edit')"
    @compose="finishPeek('compose')"
  />
  <div class="score-library">
    <LibraryActions
      ref="actions"
      :categories="categorySuggestions"
      :save-sheets="saveSheets"
      :delete-sheet="deleteSheet"
      @copy="emit('compose', $event)"
      @message="batchStatus = $event"
    />
    <div class="collections" role="group" :aria-label="tr('scoreLibrary.scoreSource')">
      <button :aria-pressed="!showingDrafts && graded" @click="switchCollection('all')">
        <ScoreBooks :size="18" />{{ tr('common.allScores') }}
        <span aria-hidden="true">{{ entries.length }}</span>
      </button>
      <button
        class="my-scores"
        :aria-pressed="!showingDrafts && !graded"
        @click="switchCollection('favorites')"
      >
        <Star :size="16" />{{ tr('common.favorites') }}
        <span aria-hidden="true">{{ favorites.length }}</span>
      </button>
      <button :aria-pressed="showingDrafts" @click="switchCollection('drafts')">
        <PencilLine :size="16" />{{ tr('common.drafts') }}
        <span aria-hidden="true">{{ drafts.length }}</span>
      </button>
      <small v-if="!showingDrafts && !managing && results.length"
        ><kbd>{{ tr('scoreLibrary.arrows') }}</kbd>{{ tr('scoreLibrary.select') }}
        <kbd>{{ tr('metronomeTool.space') }}</kbd>{{ tr('scoreLibrary.preview') }}
        <kbd>{{ tr('commandCenter.enter') }}</kbd>{{ tr('commandCenter.open') }}</small
      >
    </div>
    <div v-if="batchStatus" class="message" role="status">
      <span>{{ batchStatus }}</span>
      <button :aria-label="tr('scoreLibrary.dismissLibraryTips')" @click="batchStatus = ''">
        <X :size="15" />
      </button>
    </div>
    <LibraryDrafts
      v-if="showingDrafts"
      :drafts="drafts"
      :disabled="batchBusy"
      @resume="emit('resumeDraft', $event)"
      @refresh="loadDrafts"
      @create="emit('compose')"
    />
    <template v-else>
      <section
        :aria-label="tr('scoreLibrary.recent')"
        v-if="!managing && !filters.query.trim() && (graded || featured.star || recent)"
        class="recent"
        :class="{ paired: recent && (graded || featured.star) }"
      >
        <div v-if="graded || featured.star" class="launch">
          <div class="art" aria-hidden="true" v-once>
            <svg viewBox="0 0 680 140" preserveAspectRatio="none" fill="none">
              <path
                v-for="i in 5"
                :key="i"
                :transform="`translate(0 ${(i - 3) * 9})`"
                d="M0 75 Q116 3 226 76 T437 70 Q536 13 688 52"
                stroke="#d8ccff"
                opacity=".36"
              />
              <path
                v-for="i in 5"
                :key="'echo' + i"
                :transform="`translate(0 ${(i - 3) * 7})`"
                d="M0 111 C164 192 243 -23 370 35 S501 158 690 100"
                stroke="#cbafff"
                opacity=".2"
              />
              <g fill="#e5dbff">
                <ellipse cx="132" cy="56" rx="7" ry="4.8" transform="rotate(-23 132 56)" />
                <ellipse cx="172" cy="66" rx="7" ry="4.8" transform="rotate(-23 172 66)" />
                <path d="M137 54V19l42 10v35h-2V36l-38-9v27z" />
              </g>
              <g fill="#8df5df">
                <ellipse cx="211" cy="85" rx="7" ry="4.8" transform="rotate(-23 211 85)" />
                <path d="M216 83V48h2c1 10 19 13 11 29 2-12-6-12-11-17v23z" />
              </g>
            </svg>
            <div class="vinyl" />
          </div>
          <div class="last">
            <span class="eyebrow" :title="featured.label">
              <Bookmark v-if="featured.markCount" :size="15" />
              <Disc3 v-else :size="16" />
              <span>{{ featured.label }}</span>
            </span>
            <h2 :title="featured.title">{{ title(featured.title) }}</h2>
            <span :title="featured.detail">{{ featured.detail }}</span>
          </div>
          <div class="launch-actions">
            <button
              :disabled="batchBusy"
              :aria-haspopup="featured.markCount && featured.markCount > 1 ? 'dialog' : undefined"
              @click="emit('resume')"
            >
              <Repeat2 v-if="featured.markCount" :size="16" /><BookOpen v-else :size="16" />
              {{ featured.action }}
            </button>
            <button
              v-if="featured.markCount"
              class="open-full"
              :disabled="batchBusy"
              @click="emit('openFull')"
            >
              <BookOpen :size="16" />{{ tr('scoreLibrary.openFullScore') }}
            </button>
          </div>
        </div>
        <div class="recent-edit" v-if="recent">
          <div class="last">
            <span class="eyebrow"
              ><PencilLine :size="15" />{{ tr('scoreLibrary.recentlyEdited') }}</span
            >
            <h2 :title="draftTitle(recent)">{{ draftTitle(recent) }}</h2>
            <span>{{
              tr('scoreLibrary.notes', {
                v0: draftTime(recent.modified),
                v1: recent.music.notes.length,
              })
            }}</span>
          </div>
          <button :disabled="batchBusy" @click="emit('resumeDraft', recent.id)">
            <PencilLine :size="15" />{{ tr('libraryDrafts.continueEditing2') }}
          </button>
        </div>
      </section>
      <template v-if="graded || favorites.length">
        <Repertoire
          :key="String(graded)"
          :graded="graded"
          :top-d="topD"
          :categories="categories"
          v-model="filters"
        >
          <div
            v-if="!graded"
            class="view-mode"
            role="group"
            :aria-label="tr('scoreLibrary.favoritesView')"
          >
            <button
              :aria-pressed="!grid"
              :aria-label="tr('scoreLibrary.compactList')"
              :title="tr('scoreLibrary.compactList')"
              @click="grid = false"
            >
              <List :size="17" />
            </button>
            <button
              :aria-pressed="grid"
              :aria-label="tr('scoreLibrary.grid')"
              :title="tr('scoreLibrary.grid')"
              @click="grid = true"
            >
              <LayoutGrid :size="16" />
            </button>
          </div>
          <button
            v-if="sheets.length"
            class="manage"
            :aria-pressed="managing"
            @click="managing ? endSelection() : (managing = true)"
          >
            <ListChecks :size="17" />{{
              managing ? tr('compositionFiles.done') : tr('scoreLibrary.manage')
            }}
          </button>
        </Repertoire>
        <div v-if="managing" class="tag-tools" @keydown.esc="endSelection">
          <button
            :disabled="!results.length"
            @click="selected = new Set(allSelected ? [] : results.map((e) => e.sheet.id))"
          >
            {{
              allSelected ? tr('scoreLibrary.deselectAll') : tr('scoreLibrary.selectFilteredResults')
            }}
          </button>
          <span>{{ tr('scoreLibrary.selected', { v0: checked.length }) }}</span>
          <input
            v-model="tags"
            :aria-label="tr('scoreLibrary.editTagsInBulk')"
            :placeholder="tr('scoreLibrary.separateTagsWithCommas')"
            maxlength="100"
            @keydown.enter.prevent="!$event.isComposing && tagGroup()"
          />
          <button :disabled="!checked.length || !labels.length || batchBusy" @click="tagGroup()">
            {{ tr('scoreLibrary.addTags') }}
          </button>
          <button :disabled="!checked.length || !labels.length || batchBusy" @click="tagGroup(true)">
            {{ tr('scoreLibrary.removeTags') }}
          </button>
        </div>
        <ul
          v-if="results.length"
          class="score-list"
          data-score-collection
          :class="{ grid: showGrid }"
          :aria-label="graded ? tr('scoreLibrary.allScoresList') : tr('scoreLibrary.favoriteScores')"
        >
          <li
            v-for="entry in results"
            :key="entry.sheet.id"
            :data-grade="scoreGrade(entry)"
            :class="{ local: entry.local, chosen: managing && selected.has(entry.sheet.id) }"
          >
            <button
              class="book"
              data-score-entry
              :class="{ tile: showGrid }"
              :title="scoreTitle(entry.sheet)"
              :aria-description="managing ? undefined : tr('scoreLibrary.openAScoreToPractice')"
              :aria-pressed="managing ? selected.has(entry.sheet.id) : undefined"
              :aria-keyshortcuts="managing ? undefined : 'Space'"
              :disabled="batchBusy"
              @keydown="libraryKeys($event, managing ? undefined : () => peek(entry, $event))"
              @click="managing ? toggleRow(entry.sheet.id) : emit('open', entry.sheet)"
            >
              <span v-if="managing" class="check"
                ><Check v-if="selected.has(entry.sheet.id)" :size="14"
              /></span>
              <RepertoireCard
                v-if="showGrid"
                :entry="entry"
                :title="title(entry.sheet)"
                :source="source(entry.sheet)"
                :draft="activeDrafts.has(entry.sheet.id)"
              />
              <template v-else>
                <span class="cover">
                  <template v-if="keyName(entry.sheet)">{{ keyName(entry.sheet) }}</template>
                  <Music2 v-else :size="18" />
                </span>
                <span class="work">
                  <b
                    ><span v-if="activeDrafts.has(entry.sheet.id)" class="draft-label">{{
                      tr('repertoireCard.draft')
                    }}</span
                    >{{ title(entry.sheet) }}</b
                  >
                  <span :title="entry.sheet.tags?.join(' · ')">
                    {{
                      [
                        source(entry.sheet),
                        meter(entry.sheet),
                        entry.work &&
                          entry.sheet.category !== entry.work.grade &&
                          categoryLabel(entry.sheet.category),
                        entry.sheet.introduction?.split('\n', 1)[0],
                        ...(entry.sheet.tags ?? []),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    }}
                  </span>
                </span>
                <span class="tempo">{{ Math.round(entry.sheet.bpm) }} BPM</span>
                <span class="category"><ScoreGrade :entry="entry" /></span>
              </template>
            </button>
            <template v-if="!managing">
              <div class="mark-slot">
                <button
                  v-if="entry.sheet.marks.length"
                  class="marks"
                  :disabled="batchBusy"
                  :title="
                    tr('scoreLibrary.restore') +
                    title(entry.sheet) +
                    tr('scoreLibrary.selectionTempoAndLoopSettings')
                  "
                  :aria-label="
                    tr('scoreLibrary.resumePractice') +
                    title(entry.sheet) +
                    ' · ' +
                    entry.sheet.marks.length +
                    tr('scoreLibrary.bookmarks')
                  "
                  @click="emit('bookmarks', entry.sheet)"
                >
                  <Bookmark :size="14" />{{
                    tr('scoreLibrary.bookmarks2', { v0: entry.sheet.marks.length })
                  }}
                </button>
              </div>
              <button
                class="edit"
                :aria-label="tr('scoreLibrary.editScore') + title(entry.sheet)"
                :title="entry.local ? tr('scoreLibrary.editScore2') : tr('scoreLibrary.editACopy')"
                :disabled="batchBusy"
                @click="entry.local ? emit('edit', entry.sheet) : emit('compose', entry.sheet)"
              >
                <PencilLine :size="16" aria-hidden="true" />
              </button>
              <button
                class="quick-look"
                aria-haspopup="dialog"
                :aria-label="tr('scoreLibrary.quickLook') + title(entry.sheet)"
                :title="tr('scoreLibrary.quickLookSpace')"
                :disabled="batchBusy"
                @click="peek(entry, $event)"
              >
                <Eye :size="17" aria-hidden="true" />
              </button>
              <button
                class="star"
                :disabled="batchBusy"
                :aria-label="
                  (entry.sheet.star ? tr('scoreLibrary.unfavorite') : tr('scoreLibrary.favorite')) +
                  scoreTitle(entry.sheet)
                "
                :title="entry.sheet.star ? tr('scoreLibrary.unfavorite2') : tr('recorder.favorite')"
                :aria-pressed="entry.sheet.star"
                @click="favorite(entry.sheet)"
              >
                <Star :size="17" :fill="entry.sheet.star ? 'currentColor' : 'none'" />
              </button>
              <button
                class="more"
                :disabled="batchBusy"
                :aria-label="tr('scoreLibrary.moreActions') + title(entry.sheet)"
                :title="tr('common.moreActions')"
                aria-haspopup="dialog"
                @click="actions?.show(entry, activeDrafts.has(entry.sheet.id))"
              >
                <Ellipsis :size="17" />
              </button>
            </template>
          </li>
        </ul>
        <div v-else class="empty" role="status">
          <Search :size="22" /><b>{{
            (graded && rangeError(filters)) || tr('scoreLibrary.noMatchingScores')
          }}</b>
          <button @click="resetFilters">{{ tr('libraryDrafts.clearFilters') }}</button>
        </div>
        <p v-if="graded" class="catalog-note">
          {{
            managing
              ? tr('scoreLibrary.onlySavedScoresAreAvailableFor')
              : tr('scoreLibrary.clickATitleToPracticeThe')
          }}
        </p>
      </template>
      <div v-else class="empty">
        <Star :size="24" /><b>{{ tr('scoreLibrary.noFavoritesYet') }}</b>
        <span>{{ tr('scoreLibrary.clickAStarInAllScores') }}</span>
        <button @click="graded = true">
          {{ tr('commandCenter.browseAllScores') }} <ArrowRight :size="14" />
        </button>
      </div>
    </template>
  </div>
</template>
<style scoped>
.file-actions,
.import-options,
.collections,
.tag-tools,
.message,
.launch,
.marks {
  display: flex;
  align-items: center;
}
.file-actions,
.score-library {
  font-size: 13px;
  --rim: 1px solid var(--line);
}
.file-actions {
  gap: 10px;
}
.file-actions button,
.score-library button {
  gap: 7px;
}
.file-actions button,
.manage,
.tag-tools button {
  font-weight: 540;
  white-space: nowrap;
}
.new-score,
.tag-tools input,
.manage,
.import-options > button {
  height: var(--control-height);
  border-radius: var(--control-radius);
  padding: 0 13px;
}
.import-options > button {
  height: calc(var(--control-height) - 2px);
}
.import-options,
.score-library .tag-tools input {
  color: var(--ink);
  background: var(--field);
  border: var(--rim);
  box-shadow: var(--shadow-sm);
}
.import-options:hover,
.manage:hover,
.message button:hover {
  background: var(--surface);
}
.manage[aria-pressed='true'] {
  color: var(--green);
  background: var(--sea);
}
.import-options {
  position: relative;
  border-radius: var(--control-radius);
}
.new-score {
  background: var(--green);
  color: var(--on-primary);
  box-shadow: var(--shadow-sm);
}
.new-score:hover {
  filter: brightness(1.08);
}
.import-options > button {
  font-weight: 630;
}
.import-options > button:hover,
.import-options > button[aria-expanded='true'] {
  background: #2316481a;
}
.file-menu {
  position: absolute;
  top: calc(100% + 7px);
  right: 0;
  width: min(365px, 88vw);
  max-height: calc(100vh - var(--toolbar) - 16px);
  overflow: auto;
  background: var(--panel);
  border: var(--rim);
  color: var(--ink);
  border-radius: var(--radius);
  box-shadow: 0 12px 40px #08062236;
  padding: 8px;
}
.file-menu strong {
  display: block;
  color: var(--muted);
  font-size: 12px;
  padding: 5px 10px 7px;
}
.file-actions .file-menu button {
  justify-content: flex-start;
  text-align: left;
  width: 100%;
  padding: 10px;
  gap: 12px;
  border-radius: 9px;
  white-space: normal;
}
.file-menu svg {
  box-sizing: content-box;
  padding: 8px;
  border-radius: var(--control-radius);
  background: var(--sea);
  color: var(--green);
}
.file-menu button:hover,
.file-menu button:focus-visible {
  background: var(--surface);
}
.file-menu small {
  display: block;
  color: var(--muted);
  line-height: 1.45;
  font-size: 12px;
  margin-top: 3px;
  font-weight: 400;
}
.file-menu .batch {
  border-top: var(--rim);
  margin-top: 5px;
  padding-top: 5px;
}
.file-menu > small {
  padding: 6px 10px 4px;
  border-top: var(--rim);
}
.audio-import {
  width: min(840px, 90vw);
  max-height: 86vh;
  overflow: auto;
  margin: auto;
  padding: 24px;
  border: 1px solid var(--line);
  background: var(--panel);
  color: var(--ink);
  border-radius: var(--radius);
  box-shadow: 0 16px 70px #0004;
}
.audio-import::backdrop {
  background: #080913a3;
  backdrop-filter: blur(5px);
}
.score-library {
  container: library / inline-size;
}
.collections {
  border-bottom: var(--rim);
  margin-bottom: 18px;
  gap: 24px;
}
.collections button {
  padding: 0 2px 12px;
  font-size: 14px;
  font-weight: 520;
  position: relative;
  color: var(--muted);
}
.collections span {
  font-size: 12px;
  min-width: 22px;
  padding: 2px 7px;
  font-variant-numeric: tabular-nums;
  background: var(--surface);
  border-radius: 12px;
}
.collections button[aria-pressed='true'],
.collections button:hover {
  color: var(--green);
}
.collections button[aria-pressed='true'] {
  font-weight: 620;
}
.collections button[aria-pressed='true'] span {
  background: var(--sea);
}
.collections button[aria-pressed='true']:after {
  content: '';
  position: absolute;
  height: 2px;
  border-radius: 4px;
  inset: auto 0 -1px;
  background: var(--green);
}
.recent {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  margin-bottom: 16px;
}
.recent.paired {
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
}
.recent-edit {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: var(--rim);
  background: linear-gradient(115deg, color-mix(in srgb, var(--sea) 55%, var(--panel)), var(--panel));
  border-radius: var(--radius);
  padding: 14px 20px;
  box-shadow: var(--shadow-sm);
  min-width: 0;
}
.recent-edit .last {
  flex: 1;
}
.recent-edit .last span {
  color: var(--muted);
}
.recent-edit .last span:first-child {
  color: var(--green);
}
.recent-edit .last h2 {
  color: var(--ink);
}
.recent-edit button {
  flex: none;
  white-space: nowrap;
  background: var(--sea);
  color: var(--green);
  height: var(--control-height);
  border-radius: var(--control-radius);
  padding: 0 14px;
}
.recent-edit button:hover {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.paired .last h2 {
  font-size: 17px;
}
.paired .last span {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.paired .launch .last {
  flex: 1;
  margin-right: 10px;
}
.paired .vinyl {
  width: clamp(156px, 18cqw, 210px);
  right: 44%;
  top: 62%;
}
.paired .art {
  opacity: 0.68;
  mask-image: linear-gradient(to right, transparent 6%, #000 48%);
}
.launch {
  min-width: 0;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: var(--radius);
  justify-content: space-between;
  padding: 20px 26px;
  min-height: clamp(124px, 16vh, 156px);
  color: #fff;
  background:
    radial-gradient(ellipse 30% 140% at 67% 115%, #7c69d9, transparent),
    radial-gradient(ellipse 44% 140% at 72% -10%, #7762bd, transparent),
    linear-gradient(104deg, #242039, #453574 52%, #2c2054);
  box-shadow:
    inset 0 0 0 1px #e4deff24,
    var(--shadow-sm);
}
.art {
  position: absolute;
  inset: 0 0 0 auto;
  width: 73%;
  z-index: -1;
  mask-image: linear-gradient(to right, transparent, #000 24%);
}
.art svg {
  width: 100%;
  height: 100%;
  stroke-width: 1;
}
.vinyl {
  position: absolute;
  top: 58%;
  right: 45%;
  width: clamp(192px, 24cqw, 270px);
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    repeating-radial-gradient(circle, transparent 0 2px, #d1cfff20 2px 2.8px, transparent 3.1px 4px),
    repeating-radial-gradient(circle, transparent 0 23px, #07051c66 24px 26px),
    conic-gradient(
      from 19deg,
      #131223,
      #514d7b 12%,
      #211c3a 20%,
      #09091a 35%,
      #211c3a 53%,
      #625a83 60%,
      #211c3a 71%,
      #0c0a22 84%,
      #131223
    );
  box-shadow:
    inset 0 0 0 3px #14101f,
    inset 0 0 0 4px #d2bffc55,
    0 0 0 1px #ebddff36,
    0 10px 28px #0a051b94;
  transform: translate(50%, -50%);
}
.vinyl:before,
.vinyl:after {
  content: '';
  position: absolute;
  inset: 31%;
  border-radius: 50%;
  background:
    linear-gradient(
      152deg,
      transparent 48%,
      #fff2 48% 51%,
      transparent 51% 58%,
      #fff2 58% 61%,
      transparent 61%
    ),
    linear-gradient(135deg, #f2d4ff, #b398f9 42%, #7861cd);
  box-shadow:
    0 0 0 5px #120f22,
    0 0 0 6px #d2bffc36,
    inset 0 0 0 3px #eedcff2e;
}
.vinyl:after {
  inset: 48%;
  background: #19152a;
  box-shadow:
    0 0 0 2px #fff4,
    0 0 0 13px #cebaff55,
    0 0 0 14px #e4ddff66,
    0 0 0 27px #ccbfff22,
    0 0 0 28px #e4ddff55;
}
@media (prefers-reduced-motion: no-preference) {
  .vinyl {
    transition: transform 800ms cubic-bezier(0.16, 0.78, 0.24, 1);
  }
  .launch:has(button:enabled:is(:hover, :focus-visible)) .vinyl {
    transform: translate(50%, -50%) rotate(30deg);
  }
}
.last {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: 6px;
  width: 38%;
}
.last > span {
  overflow-wrap: anywhere;
  color: #ded7f6;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}
.last .eyebrow {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #a0f3df;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.05em;
}
.last h2 {
  font-size: clamp(20px, 2.5cqw, 26px);
  line-height: 1.4;
  font-weight: 650;
}
.last .eyebrow span,
.last h2 {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.launch-actions {
  display: grid;
  gap: 6px;
  flex: none;
}
.launch button {
  white-space: nowrap;
  background: #f4f0ff;
  color: #312452;
  border-radius: var(--control-radius);
  padding: 0 15px;
  height: var(--control-height);
  font-weight: 620;
  box-shadow: 0 4px 14px #15112b24;
}
.launch button:hover {
  background: #fff;
}
.launch .open-full {
  color: #f2edff;
  background: #241b4266;
  border: 1px solid #e8e0ff59;
  height: 32px;
  font-weight: 540;
  box-shadow: none;
}
.launch .open-full:enabled:hover {
  background: #55457d;
  border-color: #e8e0ff99;
}
.collections small {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 5px;
  padding-bottom: 12px;
  color: var(--muted);
  font-size: 12px;
}
.collections kbd {
  background: var(--field);
  border: var(--rim);
  box-shadow: var(--shadow-sm);
  font-size: 11px;
  padding: 1px 5px;
  margin-left: 7px;
}
.view-mode {
  display: flex;
  background: var(--panel);
  border: var(--rim);
  border-radius: var(--control-radius);
  padding: 2px;
  margin-left: auto;
}
.view-mode button {
  height: calc(var(--control-height) - 6px);
  width: 34px;
  border-radius: 6px;
}
.view-mode button:hover {
  background: var(--surface);
}
.view-mode button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
.message button {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}
.manage {
  margin-left: auto;
  color: var(--muted);
}
.view-mode + .manage {
  margin-left: 0;
}
.catalog-note {
  margin: 16px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.message,
.tag-tools {
  padding: 9px 13px;
  gap: 12px;
  border-radius: 10px;
  margin-bottom: 14px;
  background: var(--sea);
  color: var(--green);
  flex-wrap: wrap;
}
.message {
  justify-content: space-between;
  overflow-wrap: anywhere;
}
.tag-tools input {
  font: inherit;
  flex: 1;
  min-width: 140px;
}
.tag-tools button {
  padding: 5px;
}
.tag-tools span {
  color: var(--muted);
}
.score-list {
  background: var(--panel);
  border: var(--rim);
  border-radius: var(--radius);
  list-style: none;
  margin: 0;
  padding: 0;
}
.score-list li {
  --grade-ink: var(--grade-day, var(--muted));
  position: relative;
  display: flex;
  align-items: center;
  border-radius: var(--radius);
  min-width: 0;
  margin: 0;
  padding-right: 10px;
}
:root[data-theme='night'] .score-list li {
  --grade-ink: var(--grade-night, var(--muted));
}
[data-grade='入门'] {
  --grade-day: #087151;
  --grade-night: #6cddad;
}
[data-grade='初级'] {
  --grade-day: #08658b;
  --grade-night: #6cd3fa;
}
[data-grade='进阶'] {
  --grade-day: #414fbc;
  --grade-night: #a2aeff;
}
[data-grade='中级'] {
  --grade-day: #904f06;
  --grade-night: #ffc26b;
}
[data-grade='高级'] {
  --grade-day: #ac3049;
  --grade-night: #ff92a4;
}
[data-grade='综合'] {
  --grade-day: #8437ab;
  --grade-night: #dc9fff;
}
.score-list:not(.grid) li + li:before {
  position: absolute;
  content: '';
  border-top: var(--rim);
  inset: 0 18px auto;
  pointer-events: none;
}
.score-list li:hover {
  background: color-mix(in srgb, var(--sea) 53%, var(--panel));
}
.score-list li.chosen {
  background: var(--sea);
}
.score-list .book {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 56px;
  padding: 8px 14px;
  gap: 12px;
  text-align: left;
  border-radius: inherit;
  color: var(--muted);
  font-weight: 450;
}
.score-list .book::after {
  content: '';
  position: absolute;
  inset: 0;
}
.cover {
  display: grid;
  place-items: center;
  width: 36px;
  height: var(--control-height);
  font-size: 16px;
  font-weight: 620;
  flex: none;
  color: var(--grade-ink);
  background: color-mix(in srgb, currentColor 13%, var(--panel));
  border-radius: 8px;
}
.work {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 2px;
}
.work b,
.work > span {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.work b {
  color: var(--ink);
  font-size: 15px;
  font-weight: 610;
}
.work span {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.tempo {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.category {
  display: flex;
  justify-content: center;
  width: clamp(86px, 12cqw, 160px);
}
.mark-slot {
  width: 102px;
  display: flex;
  justify-content: center;
}
.score-list .marks {
  position: relative;
  background: var(--sea);
  color: var(--green);
  border-radius: 8px;
  padding: 7px 9px;
  white-space: nowrap;
  font-size: 12px;
  gap: 5px;
}
.score-list .marks:hover {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.work .draft-label {
  color: var(--green);
  font-size: 11px;
  margin-right: 6px;
  background: var(--sea);
  padding: 2px 5px;
  border-radius: 5px;
}
.more,
.edit,
.quick-look,
.star {
  flex: none;
  color: var(--muted);
  position: relative;
  width: 32px;
  height: 32px;
  border-radius: 8px;
}
.more:hover,
.edit:hover,
.quick-look:hover,
.star:hover {
  background: var(--surface);
  color: var(--ink);
}
.star[aria-pressed='true'] {
  color: var(--green);
}
.score-list.grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: 1fr;
  gap: 14px;
  border: 0;
  background: none;
}
.grid li {
  background: var(--panel);
  border: var(--rim);
  padding: 0;
  align-items: stretch;
  box-shadow: var(--shadow-sm);
}
.grid li:is(:hover, :focus-within) {
  border-color: var(--accent);
}
@media (prefers-reduced-motion: no-preference) {
  .grid li {
    transition:
      background-color 0.15s,
      border-color 0.15s,
      box-shadow 0.15s;
  }
  .grid li:hover {
    box-shadow: 0 4px 12px #1a163c14;
  }
}
.score-list .tile {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 15px 17px;
  align-content: start;
}
.grid .more {
  position: absolute;
  right: 8px;
  bottom: 7px;
}
.grid :is(.mark-slot, .star, .quick-look, .edit, .check) {
  position: absolute;
}
.grid :is(.star, .quick-look, .edit) {
  top: 11px;
  right: 10px;
}
.grid .quick-look {
  right: 43px;
}
.grid .edit {
  right: 76px;
}
.grid .mark-slot {
  right: 10px;
  top: 73px;
  justify-content: flex-end;
}
.grid .check {
  top: 18px;
  right: 16px;
}
@container library (min-width: 840px) {
  .score-list.grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container library (min-width: 1140px) {
  .score-list.grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
.check {
  width: 17px;
  height: 17px;
  display: grid;
  place-items: center;
  border: 1px solid var(--muted);
  border-radius: 5px;
}
.chosen .check {
  color: var(--on-primary);
  background: var(--green);
  border-color: var(--green);
}
.empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 56px 20px;
  color: var(--muted);
  border: var(--rim);
  border-radius: var(--radius);
  background: var(--panel);
}
.empty > svg {
  box-sizing: content-box;
  border-radius: 50%;
  background: var(--sea);
  color: var(--green);
  padding: 14px;
  margin-bottom: 4px;
}
.empty b {
  color: var(--ink);
  font-size: 15px;
}
.empty button {
  color: var(--green);
  padding: 8px 12px;
  border-radius: var(--control-radius);
}
.empty button:hover {
  background: var(--sea);
}
@container library (max-width:790px) {
  .launch,
  .recent-edit {
    padding: 14px 18px;
    min-height: 104px;
  }
  .recent {
    margin-bottom: 14px;
  }
  .paired .launch button,
  .paired .recent-edit button {
    padding: 0 10px;
  }
  .paired .vinyl {
    right: 42%;
  }
  .paired .art {
    mask-image: linear-gradient(to right, transparent 20%, #000 80%);
  }
  .mark-slot:empty {
    width: 0;
  }
  .score-list:not(.grid) .tempo {
    display: none;
  }
  .vinyl {
    right: 50%;
    width: 22cqw;
  }
  .last > span {
    font-size: 12px;
  }
  .score-list.grid {
    gap: 12px;
  }
  .manage,
  .new-score {
    padding-inline: 10px;
  }
}
@container library (max-width:670px) {
  .collections small {
    display: none;
  }
}
@container library (max-width:600px) {
  .recent.paired {
    grid-template-columns: minmax(0, 1fr);
  }
  .art {
    opacity: 0.25;
  }
  .last {
    width: 60%;
  }
  .score-list.grid {
    grid-template-columns: 1fr;
  }
}
</style>
