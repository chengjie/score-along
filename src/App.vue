<script setup lang="ts">
import { tr, uiLabel, locale } from './i18n'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  defineAsyncComponent,
  nextTick,
  computed,
  onMounted,
  onBeforeUnmount,
  ref,
  shallowRef,
  watch,
} from 'vue'
import {
  PanelLeft,
  Sun,
  Moon,
  Search,
  Maximize2,
  Minimize2,
  CircleHelp,
  Mic,
  MicOff,
  X,
  ArrowLeft,
  AudioWaveform,
  Ear,
  Disc3,
} from '@lucide/vue'
import {
  Metronome,
  ScoreBooks,
  PracticeNotes,
  VoiceMic,
  PianoKeys,
  MusicBook,
  MixerSliders,
} from './components/musicIcons'
import './studio.css'
import { useAudio } from './audio'
import { useInstrumentKeys } from './useInstrumentKeys'
import { restoreDesk, restoreAtlas, deskKey, atlasKey } from './learning/continuity'
import { positions, type Tuning, type KeyLights } from './learning/instruments'
import { pianoKey } from './learning/piano'
import type { Sheet } from './learning/scoreFiles'
import type { MusicTarget } from './learning/useMusicIndex'
import type { CompositionStart } from './learning/composition'
import type { ScoreInstrument } from './learning/scoreGuide'
import type { ScoreSpan } from './learning/useScoreSelection'
import type { Step } from './learning/score'
import { reference, harp, reedText, fingerings, scoreFingerings, type Reed } from './music'
import { practiceSounds } from './tones'
import { level, toneChoice } from './tonePreference'
import { autoBackup } from './learning/vault'
import { feed, installing, updateMessage } from './updates'
import LeaveDialog from './components/LeaveDialog.vue'
import CommandCenter from './components/CommandCenter.vue'
import TonePicker from './components/TonePicker.vue'
import InstrumentView from './components/InstrumentView.vue'
import InputDevice from './components/InputDevice.vue'
import PitchMeter from './components/PitchMeter.vue'
import PreferencesView from './components/PreferencesView.vue'
const MidiLab = defineAsyncComponent(() => import('./components/MidiLab.vue'))
const GuitarLab = defineAsyncComponent(() => import('./components/GuitarLab.vue'))
const ScorePractice = defineAsyncComponent(() => import('./components/ScorePractice.vue'))
const MusicLibrary = defineAsyncComponent(() => import('./components/MusicLibrary.vue'))
const VocalStudio = defineAsyncComponent(() => import('./components/VocalStudio.vue'))
const Encyclopedia = defineAsyncComponent(() => import('./components/Encyclopedia.vue'))
const EarTraining = defineAsyncComponent(() => import('./components/EarTraining.vue'))
const Recorder = defineAsyncComponent(() => import('./components/Recorder.vue'))
const CaptureStudio = defineAsyncComponent(() => import('./components/CaptureStudio.vue'))
const MetronomeTool = defineAsyncComponent(() => import('./components/MetronomeTool.vue'))
const Composer = defineAsyncComponent(() => import('./components/Composer.vue'))

// Sidebar order is independent of the existing ⌘1–7 shortcuts.
const menus = [
  { id: 'library', name: '我的曲谱', icon: ScoreBooks, shortcut: '1' },
  { id: 'score', name: '演奏练习', icon: PracticeNotes, shortcut: '2' },
  { id: 'vocal', name: '歌唱练习', icon: VoiceMic, shortcut: '3' },
  {
    id: 'music',
    get name() {
      return tr('musicNav.library')
    },
    icon: Disc3,
    shortcut: '8',
  },
  { id: 'play', name: '虚拟乐器', icon: PianoKeys, shortcut: '4' },
  { id: 'learn', name: '乐理百科', icon: MusicBook, shortcut: '5' },
  { id: 'ear', name: '练耳', icon: Ear, shortcut: '7' },
  { id: 'settings', name: '偏好设置', icon: MixerSliders, shortcut: '6' },
] as const
const navigation = menus.filter((menu) => menu.id !== 'settings')
type Page = (typeof menus)[number]['id'] | 'record' | 'capture' | 'compose'
const page = ref<Page>('library')
const composer = ref<InstanceType<typeof Composer>>()
const composeFrom = ref<Page>('library')
// Keep the live practice session mounted only while editing its own score.
// A separate practice run launched from a draft still has its own checkpoint.
const editingPractice = ref(false)
const creation = shallowRef<CompositionStart>({ fresh: false })
const compositionDraftId = ref<string>()
const compositionPractice = shallowRef<Partial<ScoreSpan>>()
const current = computed(() =>
  page.value === 'compose'
    ? tr('navigation.editor')
    : page.value === 'record'
      ? tr('navigation.recordings')
      : page.value === 'capture'
        ? tr('navigation.capture')
        : menus.find((m) => m.id === page.value)!.name,
)
const active = computed(() =>
  page.value === 'compose'
    ? 'library'
    : page.value === 'record'
      ? 'score'
      : page.value === 'capture'
        ? 'settings'
        : page.value,
)
const atDesk = computed(() => page.value === 'score' || page.value === 'library')
const requested = shallowRef<Sheet>()
const scoreInstrument = ref<ScoreInstrument>()
const vocalSheet = shallowRef<Sheet>()
const recordContext = shallowRef<{ sheet: Sheet; bpm: number; harmonicaShift?: number }>()
const atlasStep = shallowRef<Step>()
const atlasOctave = ref<4 | 5>()
const atlasHarpShift = ref(0)
const entry = ref(0)
const lights = ref<KeyLights | null>(null)
const desk = restoreDesk(localStorage.getItem(deskKey))
const tuning = ref<Tuning>(desk.tuning)
const instrument = ref(desk.instrument)
const a4 = ref(Number(localStorage.getItem('a4')) || 440)
const topD = ref(localStorage.getItem('top') === 'D7')
const tolerance = ref(Number(localStorage.getItem('tolerance')) || 25)
watch([a4, topD, tolerance], () => {
  localStorage.setItem('a4', String(a4.value))
  localStorage.setItem('top', topD.value ? 'D7' : 'C7')
  localStorage.setItem('tolerance', String(tolerance.value))
})
const reed = ref<Reed>(desk.reed)

const other = ref(desk.other)
const settings = computed(() => ({ a4: a4.value, topD: topD.value, tolerance: tolerance.value }))

const audio = useAudio()
const {
  devices,
  device,
  activeDevice,
  switchInput,
  start,
  stop,
  listen,
  silence,
  reading,
  mic,
  pending,
  playing,
  problem,
} = audio
const instrumentView = ref<InstanceType<typeof InstrumentView>>()
const keys = useInstrumentKeys({
  audio,
  instrument,
  reed,
  other,
  a4,
  topD,
  tuning,
  piano: () => instrumentView.value?.piano,
})
const { enabled: keyboardEnabled, notes: heldKeys, stringNo, activeReed } = keys

const selectedReed = computed(() => (instrument.value === 0 ? activeReed.value : null))
const target = computed(() => (selectedReed.value ? harp(selectedReed.value, topD.value) : other.value))
const lastAtlas = restoreAtlas(localStorage.getItem(atlasKey))
const atlas = ref(lastAtlas.target)
const atlasInstrument = ref(lastAtlas.instrument)
const atlasTonic = ref(lastAtlas.tonic)
const atlasTuning = ref(lastAtlas.tuning)
// Standalone lookup remembers the actual note even after leaving a score.
const atlasPitch = computed(() => {
  if (!atlasStep.value) return atlas.value
  const midi =
    atlas.value + (practiceSounds[atlasInstrument.value] === 'harmonica' ? atlasHarpShift.value : 0)
  return pianoKey(midi) ? midi : 60
})
watch([atlasInstrument, atlasTonic, atlasTuning, atlasPitch], ([instrument, tonic, tuning, target]) => {
  localStorage.setItem(atlasKey, JSON.stringify({ instrument, tonic, tuning, target }))
})
watch(
  [instrument, tuning, reed, other],
  () => {
    if (page.value === 'play')
      localStorage.setItem(
        deskKey,
        JSON.stringify({
          instrument: instrument.value,
          tuning: tuning.value,
          reed: reed.value,
          other: other.value,
        }),
      )
  },
  { deep: true },
)

const toneSource = computed(() =>
  page.value === 'play'
    ? practiceSounds[instrument.value]
    : page.value === 'learn'
      ? practiceSounds[atlasInstrument.value]
      : 'piano',
)
function audition(hz: number, fingering?: Reed) {
  void listen(hz, toneSource.value, fingering)
}
const goal = computed(() => reference(target.value, a4.value))
const lastPlayed = ref<number>()
watch([page, instrument, tuning], () => {
  lastPlayed.value = undefined
})
watch(heldKeys, (held) => {
  if (held.length) lastPlayed.value = held.length === 1 ? target.value : undefined
})
const routes = computed(() => fingerings(target.value, topD.value))
function choose(r: Reed) {
  keys.stopNotes()
  reed.value = r
  preview()
}
function preview() {
  lastPlayed.value = target.value
  audition(goal.value, selectedReed.value ?? undefined)
}
function chooseMidi(m: number) {
  if (instrument.value === 1 && !pianoKey(m)) return
  keys.stopNotes()
  other.value = m
  preview()
}
function setSlide(slide: boolean) {
  if (slide === reed.value.slide) return
  silence()
  reed.value.slide = slide
}
function swap(i: number) {
  if (i === instrument.value) return
  silence()
  const m = target.value
  if (i === 0 && harp(reed.value, topD.value) !== m) reed.value = routes.value[0] ?? reed.value
  instrument.value = i
  other.value =
    i === 2 && !positions(tuning.value).some((p) => p.midi === m) ? positions(tuning.value)[0].midi : m
}

const desktop = isTauri()
const folded = ref(false)
const compact = window.matchMedia('(max-width: 1040px)')
const narrow = ref(compact.matches)
const musicExpanded = ref(false)
function resizeMusic() {
  narrow.value = compact.matches
  musicExpanded.value = false
}
const sidebarHidden = computed(
  () => folded.value || (page.value === 'music' && narrow.value && !musicExpanded.value),
)
function expandSidebar() {
  folded.value = false
  if (page.value === 'music') musicExpanded.value = true
}
const night = ref(localStorage.getItem('studio.theme') !== 'light')
const immersive = ref(false)
const overlay = ref<'search' | 'help'>()
watch(
  night,
  (v) => {
    document.documentElement.dataset.theme = v ? 'night' : 'light'
    localStorage.setItem('studio.theme', v ? 'night' : 'light')
  },
  { immediate: true },
)
const vocals = ref<InstanceType<typeof VocalStudio>>()
const musicRef = ref<InstanceType<typeof MusicLibrary>>()
const musicSeen = ref(false)
const musicLeaving = ref(false)
const musicReturn = shallowRef<Sheet>()
const musicRequest = shallowRef<MusicTarget & { seq: number }>()
let musicSequence = 0
const recorder = ref<InstanceType<typeof Recorder>>()
const capture = ref<InstanceType<typeof CaptureStudio>>()
const scoreFocus = ref(false)
const scoreView = ref<InstanceType<typeof ScorePractice>>()
const ear = ref<InstanceType<typeof EarTraining>>()
const metronome = ref<'panel' | 'mini' | 'pinned'>()
const metronomeBlocked = computed(() =>
  Boolean(
    scoreView.value?.audioBusy ||
    ear.value?.audioBusy ||
    composer.value?.audioBusy ||
    vocals.value?.audioBusy ||
    recorder.value?.audioBusy ||
    capture.value?.audioBusy ||
    installing.value,
  ),
)
function showMetronome() {
  keys.reset()
  metronome.value = 'panel'
}

const pendingLeave = ref<{ warning: string; run: () => void }>()
watch([page, overlay, pendingLeave, installing], keys.reset, { flush: 'sync' })
watch([overlay, metronome, installing], () => {
  if (overlay.value || metronome.value === 'panel' || installing.value) {
    composer.value?.prepareLeave()
    ear.value?.stop()
  }
})
async function guarded(run: () => void) {
  overlay.value = undefined
  if (pendingLeave.value || composer.value?.saving || musicLeaving.value) return
  if (page.value === 'music' && musicRef.value) {
    musicLeaving.value = true
    try {
      if (!(await musicRef.value.flush())) {
        problem.value = tr('musicNav.saveFailure')
        return
      }
    } catch {
      problem.value = tr('musicNav.saveFailure')
      return
    } finally {
      musicLeaving.value = false
    }
  }
  composer.value?.prepareLeave()
  if (composer.value?.guardLeave(run)) return
  recorder.value?.prepareLeave()
  vocals.value?.prepareLeave()
  scoreView.value?.prepareLeave()
  const warning =
    vocals.value?.leaveWarning ||
    recorder.value?.leaveWarning ||
    capture.value?.leaveWarning ||
    scoreView.value?.leaveWarning
  if (warning) pendingLeave.value = { warning, run }
  else run()
}
function discard() {
  const action = pendingLeave.value
  pendingLeave.value = undefined
  if (action) scoreView.value?.discardEdits()
  action?.run()
}

function clearScoreRequest() {
  requested.value = undefined
  scoreInstrument.value = undefined
  compositionPractice.value = undefined
  compositionDraftId.value = undefined
}
function go(id: Page, keepPractice = false) {
  editingPractice.value = keepPractice
  if (mic.value || pending.value) stop()
  silence()
  problem.value = ''
  if (id !== 'vocal') vocalSheet.value = undefined
  if (id === 'music') musicSeen.value = true
  else {
    musicExpanded.value = false
    musicRequest.value = undefined
    musicReturn.value = undefined
  }
  if (id !== 'record') recordContext.value = undefined
  if (id !== 'learn' && atlasStep.value) {
    atlas.value = atlasPitch.value
    atlasStep.value = undefined
  }
  if (id !== 'score' && !keepPractice) {
    scoreFocus.value = false
    clearScoreRequest()
  }
  showCatalog.value = false
  page.value = id
  document.querySelector('main')?.scrollTo(0, 0)
}
function visit(id: Page) {
  if (id !== page.value) return guarded(() => go(id))
}
function compose(options: CompositionStart, fromPractice = false) {
  if (page.value === 'compose') return
  guarded(() => {
    if (options.resumeId && compositionPractice.value) scoreView.value?.returnToComposer()
    else composeFrom.value = page.value
    creation.value = options
    go('compose', fromPractice)
  })
}
function composeWithInstrument() {
  compose({
    fresh: true,
    start: {
      instrument: practiceSounds[instrument.value],
      base: instrumentView.value?.piano?.base,
      stringNo: stringNo.value,
      tuning: tuning.value,
      slide: reed.value.slide,
      candidate: lastPlayed.value,
    },
  })
}
function openSheet(
  sheet: Sheet,
  instrument?: ScoreInstrument,
  range?: Partial<ScoreSpan>,
  draftId?: string,
) {
  guarded(() => {
    go('score')
    scoreInstrument.value = instrument
    compositionPractice.value = range
    compositionDraftId.value = draftId
    requested.value = sheet
    entry.value++
  })
}
function openMusic(target?: MusicTarget, fromVocal?: Sheet) {
  guarded(() => {
    if (page.value !== 'music') musicReturn.value = fromVocal
    go('music')
    musicRequest.value = target ? { ...target, seq: ++musicSequence } : undefined
  })
}
function openMusicSheet(sheet: Sheet, toVocal: boolean) {
  if (toVocal) sing(sheet)
  else openSheet(sheet)
}
function sing(sheet: Sheet) {
  guarded(() => {
    go('vocal')
    vocalSheet.value = sheet
  })
}
function openRecorder(sheet: Sheet | undefined, bpm: number, harmonicaShift?: number) {
  guarded(() => {
    go('record')
    recordContext.value = sheet ? { sheet, bpm, harmonicaShift } : undefined
  })
}
function showAtlas(
  midi: number,
  view: number,
  tonic?: number,
  step?: Step,
  tonicOctave?: 4 | 5,
  harpShift = 0,
) {
  guarded(() => {
    const fromDesk = page.value === 'play'
    go('learn')
    atlasInstrument.value = view
    if (fromDesk) atlasTuning.value = tuning.value
    if (tonic !== undefined) atlasTonic.value = tonic
    atlasStep.value = step
    atlasOctave.value = tonicOctave
    atlasHarpShift.value = harpShift
    atlas.value = midi
  })
}
function playNote(midi: number) {
  const i = atlasInstrument.value
  const position = scoreFingerings(midi, topD.value)[0]
  if (
    (i === 0 && !position) ||
    (i === 1 && !pianoKey(midi)) ||
    (i === 2 && !positions(atlasTuning.value).some((p) => p.midi === midi))
  )
    return
  go('play')
  instrument.value = i
  if (i === 0) reed.value = position
  if (i === 2) tuning.value = atlasTuning.value
  other.value = midi
}
const showCatalog = ref(false)
watch(
  [scoreView, showCatalog],
  ([view, tool]) => {
    if (!view || !tool || !atDesk.value) return
    showCatalog.value = false
    void view.openLibrary()
  },
  { flush: 'post' },
)
function navigate(id: string) {
  overlay.value = undefined
  if (id === 'compose') return compose({ fresh: true })
  if (id === 'metronome') return showMetronome()
  if (id === 'catalog') {
    guarded(() => {
      go('library')
      showCatalog.value = true
    })
  } else if (id === 'piano' || id === 'guitar' || id === 'harmonica') {
    guarded(() => {
      go('play')
      swap(id === 'piano' ? 1 : id === 'guitar' ? 2 : 0)
    })
  } else if (menus.some((m) => m.id === id) || id === 'capture' || id === 'record') visit(id as Page)
}
function contextMenu(e: MouseEvent) {
  // Keep text editing commands without exposing WebKit's Reload menu elsewhere.
  if (e.target instanceof Element && e.target.matches(':read-write')) return
  e.preventDefault()
}
function keyboard(e: KeyboardEvent) {
  if (installing.value || musicLeaving.value) return
  if (e.defaultPrevented || e.isComposing || overlay.value || document.querySelector('dialog[open]'))
    return
  // macOS may omit keyup for other keys while Command is held.
  if (e.key === 'Meta') keys.reset()
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    overlay.value = 'search'
    return
  }
  if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
    e.preventDefault()
    immersive.value = !immersive.value
    return
  }
  if (e.key === 'Escape' && !scoreFocus.value && immersive.value) immersive.value = false
  const el = e.target as HTMLElement
  if (
    (el.isContentEditable ||
      el.closest?.('input,select,textarea,[role=textbox],[role=combobox],[role=slider]')) &&
    e.key !== 'Escape'
  )
    return
  if (e.key === '?') {
    e.preventDefault()
    overlay.value = 'help'
    return
  }
  if (page.value === 'compose') {
    composer.value?.keydown(e)
    if (e.defaultPrevented) return
  }
  if (e.key === 'Escape') {
    ear.value?.stop()
    keys.reset()
    stop()
    silence()
    return
  }
  const shortcut =
    e.metaKey && !e.altKey && !e.shiftKey && menus.find((menu) => menu.shortcut === e.key)
  if (shortcut) {
    e.preventDefault()
    void visit(shortcut.id)?.then(() =>
      nextTick(() => document.querySelector<HTMLElement>('main h1')?.focus()),
    )
    return
  }
  if (page.value === 'play') keys.down(e)
  if (page.value === 'ear') ear.value?.keydown(e)
}
let copyTimer = 0
function scheduledCopy() {
  if (document.hidden || installing.value) return
  void autoBackup({
    ...settings.value,
    tone: toneChoice.value,
    dynamics: level.value,
    low: Number(localStorage.getItem('voice.low')) || 48,
    high: Number(localStorage.getItem('voice.high')) || 72,
    minutes: Number(localStorage.getItem('studio.minutes')) || 5,
  })
}
onMounted(async () => {
  compact.addEventListener('change', resizeMusic)
  window.addEventListener('keydown', keyboard)
  if (desktop) window.addEventListener('contextmenu', contextMenu)
  let checkingLaunch = false
  let phase = 'score library'
  let deadline = 0
  try {
    checkingLaunch = isTauri() && (await invoke<boolean>('verifying'))
    if (checkingLaunch) {
      deadline = window.setTimeout(
        () => void invoke('mounted', { failure: 'Timeout during ' + phase }),
        '__studioMusicCheck' in window ? 1200000 : '__studioVoiceCheck' in window ? 180000 : 16500,
      )
    }
    await nextTick()
    if (checkingLaunch) {
      if (!document.querySelector('main h1') || !document.querySelector('nav button.active'))
        throw Error('Missing workspace navigation')
      phase = 'loading diagnostics'
      const { verifyDesktop } = await import('./learning/verify')
      await verifyDesktop((name) => {
        phase = name
        void invoke('mounted', { stage: name })
      })
    } else if (isTauri()) {
      scheduledCopy()
      copyTimer = window.setInterval(scheduledCopy, 900000)
      document.addEventListener('visibilitychange', scheduledCopy)
    }
  } catch (e) {
    if (checkingLaunch) await invoke('mounted', { failure: phase + ' ' + String(e) })
    else problem.value = tr('app.startupCheckFailedReopenTheApp')
  } finally {
    clearTimeout(deadline)
  }
})
onBeforeUnmount(() => {
  compact.removeEventListener('change', resizeMusic)
  window.removeEventListener('keydown', keyboard)
  window.removeEventListener('contextmenu', contextMenu)
  clearInterval(copyTimer)
  document.removeEventListener('visibilitychange', scheduledCopy)
})
</script>

<template>
  <div v-if="installing" role="status" class="updating">
    {{ updateMessage }}
  </div>
  <LeaveDialog
    v-if="pendingLeave"
    :warning="pendingLeave.warning"
    @stay="pendingLeave = undefined"
    @discard="discard"
  />
  <CommandCenter
    v-if="overlay"
    :mode="overlay"
    :entries="menus"
    @close="overlay = undefined"
    @go="navigate"
    @sheet="openSheet"
    @music="openMusic"
  />
  <div
    class="shell"
    :class="{
      immersive,
      folded: sidebarHidden,
      desktop,
      composing: page === 'compose',
      'score-focus': scoreFocus && page === 'score',
    }"
    :inert="installing || musicLeaving"
  >
    <aside>
      <div class="mast" data-tauri-drag-region="deep">
        <button
          class="fold"
          @click="folded = true"
          :title="tr('app.collapseSidebar')"
          :aria-label="tr('app.collapseSidebar')"
        >
          <PanelLeft :size="17" />
        </button>
        <div class="brand" :title="tr('app.brand')">
          <img class="brand-icon" src="/mark.svg" alt="" draggable="false" />
          <span class="brand-name"
            >ScoreAlong<small v-if="locale !== 'en'">{{ tr('app.scorealong') }}</small></span
          >
        </div>
      </div>
      <button class="searchLaunch" @click="overlay = 'search'" :title="tr('app.searchEverywhere')">
        <Search :size="15" />{{ tr('musicNav.quickSearch') }}<kbd>⌘ K</kbd>
      </button>

      <nav :aria-label="tr('app.workspace')">
        <template v-for="(m, i) in navigation" :key="m.id">
          <span v-if="i === 0 || i === 3" class="nav-label">{{
            i ? tr('common.musicTools') : tr('app.practiceSpace')
          }}</span>
          <button
            :aria-current="m.id === active ? 'page' : undefined"
            :aria-keyshortcuts="'Meta+' + m.shortcut"
            :class="{ active: m.id === active }"
            @click="visit(m.id)"
          >
            <component :is="m.icon" />{{ uiLabel(m.name) }}
          </button>
        </template>
        <button
          :aria-label="tr('app.standaloneMetronome')"
          aria-haspopup="dialog"
          :aria-expanded="metronome === 'panel'"
          @click="showMetronome"
        >
          <Metronome />{{ tr('common.metronome') }}
        </button>
      </nav>
      <div class="spacer"></div>
      <div class="dock">
        <button
          :title="night ? tr('app.switchToLightMode') : tr('app.switchToDarkMode')"
          :aria-label="night ? tr('app.switchToLightMode') : tr('app.switchToDarkMode')"
          @click="night = !night"
        >
          <Sun v-if="night" /><Moon v-else />
        </button>
        <button
          :title="tr('app.focusModeF')"
          :aria-label="tr('app.focusMode')"
          @click="immersive = true"
        >
          <Maximize2 />
        </button>
        <button
          :title="tr('app.userGuide')"
          :aria-label="tr('app.userGuide2')"
          @click="overlay = 'help'"
        >
          <CircleHelp />
        </button>
      </div>
      <button
        class="settings"
        aria-keyshortcuts="Meta+6"
        :class="{ active: active === 'settings' }"
        @click="visit('settings')"
      >
        <MixerSliders />{{ tr('navigation.settings')
        }}<small v-if="feed?.version">{{ tr('app.updateAvailable') }}</small>
      </button>
    </aside>
    <main>
      <header v-show="page !== 'compose'" data-tauri-drag-region="deep">
        <div v-if="page !== 'compose'" class="pageName">
          <button
            v-if="sidebarHidden && !immersive"
            class="fold"
            @click="expandSidebar"
            :title="tr('app.expandSidebar')"
            :aria-label="tr('app.expandSidebar')"
          >
            <PanelLeft :size="18" />
          </button>

          <button
            v-if="page === 'record' || page === 'capture' || (page === 'learn' && atlasStep)"
            class="link"
            @click="visit(page === 'capture' ? 'settings' : 'score')"
          >
            <ArrowLeft :size="16" />{{
              page === 'capture' ? tr('app.backToPreferences') : tr('app.backToPractice')
            }}
          </button>
          <h1 tabindex="-1">{{ uiLabel(current) }}</h1>
          <button class="link" v-if="immersive" @click="immersive = false">
            <Minimize2 :size="17" />{{ tr('app.exitFocusMode') }}
          </button>
        </div>

        <div class="input-tools" v-if="page === 'play' || page === 'learn'">
          <TonePicker
            :instrument="toneSource"
            :disabled="pending"
            @pick="page === 'play' && preview()"
          />
          <template v-if="page === 'play'">
            <button class="standard" @click="visit('settings')">A4 = {{ a4 }} Hz</button>
            <button class="mic" :class="{ live: mic }" @click="mic || pending ? stop() : start()">
              <component :is="mic ? Mic : MicOff" :size="17" />{{
                pending
                  ? tr('app.cancelConnection')
                  : mic
                    ? tr('app.turnOffMicrophone')
                    : tr('app.turnOnMicrophone')
              }}
            </button>
          </template>
        </div>
        <button v-if="page === 'settings'" class="link" @click="visit('capture')">
          <AudioWaveform :size="16" />{{ tr('navigation.capture') }}
        </button>
        <div v-if="atDesk" id="score-actions" />
        <div v-if="page === 'ear'" id="ear-actions" />
        <div v-show="page === 'music'" id="music-actions" data-tauri-drag-region="false" />
      </header>
      <div v-if="problem" class="warning" role="alert">
        {{ uiLabel(problem) }}
        <button v-if="!mic && !pending && page === 'play'" class="link" @click="start()">
          {{ tr('app.reconnectInput') }}
        </button>
        <button :aria-label="tr('app.dismiss')" @click="problem = ''"><X /></button>
      </div>
      <template v-if="page === 'play'">
        <InstrumentView
          ref="instrumentView"
          v-model:enabled="keyboardEnabled"
          v-model:string-no="stringNo"
          :held="heldKeys"
          :instrument="instrument"
          v-model:tuning="tuning"
          :lights="lights"
          :reed="activeReed"
          :top-d="topD"
          :target="target"
          @atlas="showAtlas(target, instrument)"
          @swap="swap"
          @pick="(r) => choose({ ...r, slide: reed.slide })"
          @slide="setSlide"
          @select="chooseMidi"
          @compose="composeWithInstrument"
        />
        <InputDevice
          :mic="mic"
          :devices="devices"
          :reading="reading"
          :active-device="activeDevice"
          :device="device"
          @switch="switchInput"
        />
        <PitchMeter
          :target="target"
          :goal="goal"
          :reed="selectedReed"
          :playing="playing"
          :mic="mic"
          :reading="reading"
          :a4="a4"
          :tolerance="tolerance"
          @preview="preview"
          @atlas="showAtlas(target, instrument)"
        />
        <div v-if="!instrument && keyboardEnabled" class="hints">
          <span><kbd>Shift</kbd> {{ tr('app.holdSlide') }}</span>
          <span><kbd>←</kbd><kbd>→</kbd> {{ tr('app.changeHole') }}</span
          ><span><kbd>↑</kbd><kbd>↓</kbd> {{ tr('app.blowDraw') }}</span
          ><span><kbd>S</kbd> {{ tr('app.lockSlide') }}</span
          ><span><kbd>Space</kbd> {{ tr('common.preview') }}</span>
        </div>
        <div class="routes" v-if="!instrument && routes.length > 1">
          <span>{{ tr('app.alternateFingerings') }}</span
          ><button
            v-for="r in routes"
            :key="reedText(r)"
            @click="
              instrument = 0;
              choose(r)
            "
          >
            {{ reedText(r) }}
          </button>
        </div>

        <MidiLab v-if="instrument === 1" @lights="lights = $event" />
        <GuitarLab
          v-if="instrument === 2"
          v-model:tuning="tuning"
          :target="target"
          @tune="chooseMidi"
        />
      </template>
      <Composer
        v-else-if="page === 'compose'"
        ref="composer"
        :a4="a4"
        v-bind="creation"
        :top-d="topD"
        :from-practice="editingPractice"
        @saved="
          (s, revision) => {
            if (editingPractice) scoreView?.acceptEdit(s, revision)
          }
        "
        @back="visit(composeFrom)"
        @practice="openSheet"
      >
        <button
          v-if="folded && !immersive"
          class="fold"
          @click="folded = false"
          :aria-label="tr('app.expandSidebar')"
        >
          <PanelLeft :size="17" />
        </button>
        <button
          v-if="immersive"
          class="link"
          @click="immersive = false"
          :aria-label="tr('app.exitFocusMode')"
        >
          <Minimize2 :size="17" />
        </button>
      </Composer>
      <ScorePractice
        v-if="atDesk || editingPractice"
        v-show="!editingPractice"
        :editing="editingPractice"
        ref="scoreView"
        :key="entry"
        v-model:focused="scoreFocus"
        :reader="page === 'score' || editingPractice"
        :requested="requested"
        :for-instrument="scoreInstrument"
        :composition-practice="compositionPractice"
        :composition-draft-id="compositionDraftId"
        @clear-request="clearScoreRequest"
        :top-d="topD"
        :a4="a4"
        :tolerance="tolerance"
        @reader="page = $event ? 'score' : 'library'"
        @compose="compose"
        @edit-practice="compose($event, true)"
        @sing="sing"
        @music="openMusic"
        @record="openRecorder"
        @atlas="showAtlas"
      >
        <template #navigation>
          <button
            v-if="folded && !immersive"
            class="fold"
            @click="folded = false"
            :aria-label="tr('app.expandSidebar')"
            :title="tr('app.expandSidebar')"
          >
            <PanelLeft :size="17" />
          </button>
          <button
            v-if="immersive"
            class="link"
            @click="immersive = false"
            :aria-label="tr('app.exitFocusMode')"
            :title="tr('app.exitFocusMode')"
          >
            <Minimize2 :size="17" />
          </button>
        </template>
      </ScorePractice>
      <EarTraining v-else-if="page === 'ear'" ref="ear" :a4="a4" />
      <Encyclopedia
        v-else-if="page === 'learn'"
        :step="atlasStep"
        :tonic-octave="atlasStep ? atlasOctave : undefined"
        :harp-shift="atlasStep ? atlasHarpShift : undefined"
        :target="atlas"
        :a4="a4"
        :top-d="topD"
        v-model:instrument="atlasInstrument"
        v-model:tuning="atlasTuning"
        v-model:tonic="atlasTonic"
        @listen="audition"
        @change="atlas = $event"
        @play="playNote"
      />
      <VocalStudio
        v-else-if="page === 'vocal'"
        ref="vocals"
        :requested="vocalSheet"
        :a4="a4"
        :tolerance="tolerance"
        @score="openSheet($event, 'voice')"
        @music="openMusic(undefined, $event)"
      />
      <Recorder
        ref="recorder"
        :context="recordContext"
        :tolerance="tolerance"
        v-else-if="page === 'record'"
        :a4="a4"
      />
      <CaptureStudio ref="capture" v-else-if="page === 'capture'" :a4="a4" :top-d="topD" />
      <PreferencesView
        v-else-if="page === 'settings'"
        :playing="playing"
        @audition="audition(a4)"
        v-model:a4="a4"
        v-model:top-d="topD"
        v-model:tolerance="tolerance"
      />
      <MusicLibrary
        v-if="musicSeen"
        v-show="page === 'music'"
        ref="musicRef"
        :visible="page === 'music' && !overlay && metronome !== 'panel' && !installing && !pendingLeave"
        :from-vocal="!!musicReturn"
        :a4="a4"
        :request="musicRequest"
        @return="musicReturn ? sing(musicReturn) : visit('vocal')"
        @sheet="openMusicSheet"
      />
    </main>
    <MetronomeTool
      v-if="metronome"
      :mode="metronome"
      :night="night"
      :blocked="metronomeBlocked"
      @mode="metronome = $event"
      @close="metronome = undefined"
    />
  </div>
</template>
<style scoped>
@media (max-height: 700px) {
  .shell nav {
    gap: 2px;
  }
  .shell .nav-label {
    margin-block: 12px 3px;
  }
}
.shell.composing main {
  padding: 0 clamp(14px, 1.7vw, 28px) 12px;
  overflow: hidden;
}
.desktop.composing:is(.folded, .immersive) :deep(.compose-head) {
  padding-left: 94px;
}
@media (max-width: 1040px) {
  .shell.composing {
    grid-template-columns: minmax(0, 1fr);
  }
  .shell.composing aside {
    display: none;
  }
  .desktop.composing :deep(.compose-head) {
    padding-left: 94px;
  }
}
.shell:has(> .metro-dock) {
  grid-template-rows: minmax(0, 1fr) auto;
}
.shell:has(> .metro-dock) aside {
  grid-row: 1 / -1;
}
.shell.score-focus:has(> .metro-dock) main > :deep(.score) {
  height: 100%;
}
.updating {
  position: fixed;
  inset: 0;
  z-index: 999;
  display: grid;
  place-items: center;
  background: var(--glass);
  color: var(--ink);
  font-size: 18px;
}
</style>
