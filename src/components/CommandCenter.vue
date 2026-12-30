<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { ref, computed, onMounted, onBeforeUnmount, nextTick, shallowRef, type Component } from 'vue'
import {
  Search,
  X,
  ArrowUpRight,
  ArrowRight,
  BookOpen,
  ChevronDown,
  AudioWaveform,
  FileMusic,
  Disc3,
  Guitar,
  Headphones,
  ListMusic,
  PencilLine,
} from '@lucide/vue'
import { Harmonica, Metronome, PianoKeys } from './musicIcons'
import { catalog, edition, scoreTitle } from '../learning/repertoire'
import { scoreSearchText } from '../learning/scoreLibrary'
import type { Sheet } from '../learning/scoreFiles'
import { list } from '../learning/shelf'
import { useMusicIndex, type MusicTarget } from '../learning/useMusicIndex'
const props = defineProps<{
  mode: 'help' | 'search'
  entries: readonly { id: string; name: string; icon: Component }[]
}>()
const emit = defineEmits<{
  close: []
  go: [id: string]
  sheet: [s: Sheet]
  music: [target: MusicTarget]
}>()
const help = computed(() => [
  ['library', tr('navigation.library'), tr('commandCenter.allScoresIncludesImportsSavedScores')],
  ['score', tr('navigation.practice'), tr('commandCenter.clickANoteToMoveThere')],
  ['vocal', tr('navigation.vocal'), tr('commandCenter.listenToTheGuideAndSing')],
  ['music', tr('musicNav.library'), tr('musicNav.guide')],
  ['play', tr('navigation.instruments'), tr('commandCenter.chooseHarmonicaPianoOrGuitarClick')],
  ['learn', tr('navigation.theory'), tr('commandCenter.exploreNoteNamesSolfGeStaff')],
  ['ear', tr('navigation.earTraining'), tr('commandCenter.comparePitchesIdentifySolfGeSyllables')],
  ['compose', tr('common.newScore'), tr('commandCenter.tryANoteOnPianoGuitar')],
  ['metronome', tr('common.metronome'), tr('commandCenter.pressSpaceToStartOrStop')],
  ['record', tr('navigation.recordings'), tr('commandCenter.openRecordingPlaybackFromDrillsOr')],
  ['settings', tr('navigation.settings'), tr('commandCenter.setTheA4ReferencePitchTolerance')],
  ['capture', tr('navigation.capture'), tr('commandCenter.openFromPreferencesCalibrateInSilence')],
])
const sub = computed(() => [
  ['compose', tr('common.newScore'), tr('commandCenter.composeCompositionScoreEditingNumberedStaff')],
  ['metronome', tr('common.metronome'), tr('commandCenter.standaloneMetronomeBpmMeterTimeSignature')],
  ['catalog', tr('common.allScores'), tr('commandCenter.classicsExamplesBuiltInMusicLibrary')],
  [
    'record',
    tr('navigation.recordings'),
    tr('commandCenter.recordingLibraryReviewPlaybackCalibrationLatency'),
  ],
  ['harmonica', tr('commandCenter.chromaticHarmonica'), tr('commandCenter.label12HoleBlowDrawSlide')],
  ['piano', tr('commandCenter.pianoAndMidi'), tr('commandCenter.keyboardSightReading')],
  ['guitar', tr('commandCenter.guitarAndTab'), tr('commandCenter.fretboardChordsTuning')],
  ['capture', tr('navigation.capture'), tr('commandCenter.samplesCustomHarmonica')],
])
const tools: Record<string, Component> = {
  catalog: ListMusic,
  compose: PencilLine,
  metronome: Metronome,
  record: Headphones,
  harmonica: Harmonica,
  piano: PianoKeys,
  guitar: Guitar,
  capture: AudioWaveform,
}
function iconFor(id: string) {
  return props.entries.find((m) => m.id === id)?.icon ?? tools[id]
}
const normalize = (s: string) => s.toLowerCase().replaceAll('♯', '#').replaceAll('♭', 'b')
const dialog = ref<HTMLDialogElement>(),
  input = ref<HTMLInputElement>(),
  q = ref(''),
  idx = ref(0)
const sheets = shallowRef(catalog.map(edition))
const songs = useMusicIndex(props.mode === 'search')
const searchItems = computed(() => [
  ...sheets.value.map((b) => ({
    group: 'commandCenter.scores',
    icon: FileMusic,
    title: scoreTitle(b),
    extra: scoreSearchText(b),
    run: () => emit('sheet', b),
  })),
  ...songs.value.map((song) => ({
    group: 'musicNav.group',
    icon: Disc3,
    title: song.title || song.filename,
    byline: song.artist || (song.title && song.filename),
    extra: [song.artist, song.filename, ...song.tags].join(' '),
    run: () => emit('music', { id: song.id }),
  })),
  ...props.entries.map((m) => ({
    group: 'app.workspace',
    icon: m.icon,
    title: uiLabel(m.name),
    extra: [m.name, help.value.find((r) => r[0] === m.id)?.[2]].join(' '),
    run: () => emit('go', m.id),
  })),
  ...sub.value.map(([id, title, extra]) => ({
    group: 'commandCenter.tools',
    icon: iconFor(id),
    title,
    extra,
    run: () => emit('go', id),
  })),
])
const result = computed(() => {
  const s = normalize(q.value.trim())
  const words = s.split(/\s+/)
  const items = searchItems.value
  if (!s) return items.slice(0, 80)
  const rank = (v: (typeof items)[number]) => {
    const title = normalize(v.title)
    if (title === s) return 4
    if (title.startsWith(s)) return 3
    if (title.includes(s)) return 2
    return v.group === 'commandCenter.tools' ? 1 : 0
  }
  return items
    .filter((v) => words.every((w) => normalize(v.title + ' ' + v.extra).includes(w)))
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, 80)
})
function select(i: number) {
  const hit = result.value[i]
  if (!hit) return
  emit('close')
  hit.run()
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || !['ArrowUp', 'ArrowDown', 'Enter'].includes(e.key)) return
  e.preventDefault()
  if (e.key === 'Enter') return select(idx.value)
  idx.value = Math.max(0, Math.min(result.value.length - 1, idx.value + (e.key === 'ArrowUp' ? -1 : 1)))
  dialog.value?.querySelectorAll('.hit')[idx.value]?.scrollIntoView({ block: 'nearest' })
}
onMounted(async () => {
  dialog.value?.showModal()
  await nextTick()
  input.value?.focus()
  try {
    const all = await list<Sheet>('sheet')
    sheets.value = [...all, ...sheets.value.filter((s) => !all.some((a) => a.id === s.id))]
  } catch {
    /* built-in catalog remains available */
  }
})
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <dialog
    ref="dialog"
    class="command"
    :aria-label="mode === 'search' ? tr('musicNav.searchTitle') : tr('app.userGuide2')"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <section>
      <div class="commandBar">
        <Search v-if="mode === 'search'" :size="19" /><BookOpen v-else :size="19" />
        <input
          v-if="mode === 'search'"
          ref="input"
          type="text"
          :aria-label="tr('app.searchEverywhere')"
          :placeholder="tr('musicNav.searchHint')"
          v-model="q"
          @input="
            idx = 0;
            dialog?.scrollTo(0, 0)
          "
          @keydown="key"
        />
        <h2 v-else>{{ tr('app.userGuide2') }}</h2>
        <button :aria-label="tr('commandCenter.closePanel')" @click="emit('close')">
          <X :size="17" />
        </button>
      </div>
      <template v-if="mode === 'search'">
        <div class="results">
          <button
            v-for="(r, i) in result"
            class="hit"
            :class="{ chosen: i === idx }"
            :key="i"
            @click="select(i)"
            @pointermove="idx = i"
            @focus="idx = i"
          >
            <component :is="r.icon" :size="17" />
            <span>{{ r.title }}<small v-if="'byline' in r && r.byline"> · {{ r.byline }}</small></span>
            <small>{{ tr(r.group) }}</small>
            <ArrowUpRight :size="16" />
          </button>
          <p v-if="!result.length" role="status">
            {{ tr('commandCenter.noMatchesTryAnInstrumentOr') }}
          </p>
        </div>
        <footer>
          <kbd>↑ ↓</kbd>{{ tr('commandCenter.select') }}<kbd>{{ tr('commandCenter.enter') }}</kbd
          >{{ tr('commandCenter.open') }}<kbd>Esc</kbd>{{ tr('common.close') }}
        </footer>
      </template>
      <div v-else class="guide">
        <p>{{ tr('commandCenter.chooseAPieceFromMyScores') }}</p>
        <div class="guide-actions">
          <button class="primary" @click="emit('go', 'library')">
            {{ tr('commandCenter.openMyScores') }}
          </button>
          <button class="link" @click="emit('go', 'catalog')">
            {{ tr('commandCenter.browseAllScores') }}<ArrowRight :size="15" />
          </button>
        </div>
        <details v-for="[id, title, body] in help" :key="id">
          <summary>
            <component :is="iconFor(id)" :size="17" />{{ title }}
            <ChevronDown :size="15" />
          </summary>
          <p>{{ body }}</p>
          <button class="link" @click="emit('go', id)">
            {{ tr('commandCenter.goTo', { v0: title }) }}<ArrowUpRight :size="15" />
          </button>
        </details>
        <div class="shortcuts">
          <span><kbd>⌘K</kbd>{{ tr('commandCenter.search') }}</span>
          <span><kbd>⌘1–5</kbd>{{ tr('commandCenter.switchPages') }}</span>
          <span><kbd>⌘6</kbd>{{ tr('navigation.settings') }}</span>
          <span><kbd>⌘7</kbd>{{ tr('navigation.earTraining') }}</span>
          <span><kbd>⌘8</kbd>{{ tr('musicNav.library') }}</span>
          <span><kbd>⌘⇧F</kbd>{{ tr('app.focusMode') }}</span>
          <span><kbd>Esc</kbd>{{ tr('commandCenter.stopOrExit') }}</span>
          <span><kbd>?</kbd>{{ tr('commandCenter.help') }}</span>
        </div>
      </div>
    </section>
  </dialog>
</template>
<style scoped>
.command {
  width: min(560px, 92vw);
  max-height: min(660px, 86vh);
  margin-top: max(7vh, (100vh - 660px) / 2);
  padding: 0;
  scroll-padding-block: 64px 48px;
  overscroll-behavior: contain;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 22px 72px #07051c40;
}
.command::backdrop {
  background: #0b082566;
  backdrop-filter: blur(5px);
}
.commandBar,
.command footer {
  display: flex;
  align-items: center;
  position: sticky;
  z-index: 1;
  gap: 10px;
  background: var(--panel);
}
.commandBar {
  top: 0;
  padding: 12px 14px 12px 20px;
  border-bottom: 1px solid var(--line);
}
.commandBar > svg {
  color: var(--green);
}
.commandBar h2 {
  font-size: 17px;
}
.command .commandBar input[type='text'] {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 16px;
}
.commandBar:has(input:focus) {
  border-color: var(--accent);
}
.commandBar button {
  width: 30px;
  height: 30px;
  border-radius: var(--control-radius);
  margin-left: auto;
  color: var(--muted);
}
.commandBar button:hover {
  background: var(--surface);
}
.command p {
  font-size: 13px;
  line-height: 1.75;
  color: var(--muted);
}
.results {
  padding: 8px;
}
.results p {
  text-align: center;
  padding: 32px 8px;
}
.hit {
  width: 100%;
  gap: 10px;
  padding: 11px 12px;
  border-radius: var(--control-radius);
  text-align: left;
  font-weight: 500;
}
.hit span {
  flex: 1;
  overflow-wrap: anywhere;
}
.hit small {
  font-size: 12px;
}
.hit:not(.chosen) svg {
  color: var(--muted);
}
.hit.chosen {
  background: var(--sea);
  color: var(--green);
}
.hit.chosen small {
  color: inherit;
}
.command footer {
  bottom: 0;
  padding: 10px 20px;
  border-top: 1px solid var(--line);
  justify-content: flex-end;
  gap: 6px;
  color: var(--muted);
  font-size: 12px;
}
.command kbd {
  border-color: var(--line);
  background: var(--surface);
  box-shadow: 0 1px var(--line);
  color: var(--ink);
  margin-left: 8px;
}
.guide {
  padding: 16px 20px 20px;
}
.guide-actions {
  display: flex;
  gap: 14px;
  flex-wrap: wrap;
  margin: 12px 0 18px;
}
.guide details {
  border-top: 1px solid var(--line);
}
.guide summary {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 42px;
  cursor: pointer;
  list-style: none;
  font-weight: 550;
}
.guide summary::-webkit-details-marker {
  display: none;
}
.guide summary svg:last-child {
  margin-left: auto;
  color: var(--muted);
}
.guide details[open] summary svg:last-child {
  transform: rotate(180deg);
}
.guide summary:hover,
.guide summary svg:first-child,
.guide details[open] summary {
  color: var(--green);
}
.guide details p,
.guide details button {
  margin: 0 0 12px 27px;
}
.shortcuts {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 12px;
  padding-top: 18px;
  border-top: 1px solid var(--line);
  color: var(--muted);
  font-size: 12px;
}
.shortcuts kbd {
  display: inline-block;
  margin: 0 6px 0 0;
  min-width: 42px;
}
@media (max-height: 730px) {
  .guide summary {
    min-height: 37px;
  }
  .guide-actions {
    margin-bottom: 12px;
  }
  .shortcuts {
    gap: 8px;
    padding-top: 10px;
  }
}
</style>
