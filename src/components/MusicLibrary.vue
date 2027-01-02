<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch, nextTick } from 'vue'
import {
  ArrowLeft,
  Play,
  Pause,
  Volume2,
  Search,
  Star,
  Plus,
  ListMusic,
  HardDrive,
  Ellipsis,
  X,
  Disc3,
  Trash2,
  RotateCcw,
  AudioLines,
  FileMusic,
  ChevronRight,
  Check,
  ArrowUp,
  Clock3,
  FolderOpen,
  Music2,
  History,
  Archive,
  SlidersHorizontal,
} from '@lucide/vue'
import { invoke } from '@tauri-apps/api/core'
import { tr } from '../i18n'
import { nativeMessage } from '../i18n/native'
import { vocalCapabilities, type Capabilities } from '../learning/vocalNative'
import {
  musicIndex,
  queuePaused,
  musicActivity,
  musicWriting,
  libraryFailure,
  loadMusic,
  songById,
  readSession,
  readVoice,
  enqueueMusic,
  exportStem,
  cancelMusic,
  resumeQueue,
  prioritize,
  addMusic,
  changeSong,
  clearVoices,
  removeVersion,
  trashSong,
  purgeSong,
  type Song,
  type SongSession,
  type Version,
  type Options,
} from '../learning/musicLibrary'
import {
  musicRead,
  musicReveal,
  musicDesktop,
  musicFree,
  musicLocation,
  musicFolderPick,
  musicFolderApply,
  musicFolderReveal,
  type MusicLocation,
  type MusicFolderChoice,
} from '../learning/musicStore'
import {
  activeVersion,
  recentVersion,
  supported,
  cacheStats,
  cacheBytes,
  stemBytes,
  resultBytes,
  coerceError,
} from '../learning/musicState'
import { useReviewSave, compareVersions } from '../learning/musicReview'
import { decodeMusic } from '../learning/musicAudio'
import { list, put } from '../learning/shelf'
import type { Sheet } from '../learning/scoreFiles'
import type { MusicTarget } from '../learning/useMusicIndex'
import VocalImport from './VocalImport.vue'
import MusicCover from './MusicCover.vue'
const props = defineProps<{
  visible: boolean
  fromVocal: boolean
  a4: number
  request?: MusicTarget & { seq: number }
}>()
const emit = defineEmits<{ sheet: [sheet: Sheet, toVocal: boolean]; return: [] }>()
const t = (key: string, v0?: string | number, v1?: string | number) => tr('music.' + key, { v0, v1 })
const time = (s: number) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
const size = (n: number) =>
  n >= 1024 ** 3
    ? (n / 1024 ** 3).toFixed(2) + ' GiB'
    : n < 1024 ** 2
      ? Math.ceil(n / 1024) + ' KiB'
      : (n / 1024 ** 2).toFixed(1) + ' MiB'
const format = (s: Song) => s.original.split('.').at(-1)!.toUpperCase()
const desktop = musicDesktop()
const caps = shallowRef<Capabilities>()
const ok = computed(() => caps.value?.mdx && caps.value.game && caps.value.full && caps.value.tiny)
const now = ref(performance.now())
const interval = setInterval(() => {
  if (musicActivity.value) now.value = performance.now()
}, 500)
const message = ref(''),
  problem = ref(''),
  busy = ref(false),
  loadError = ref(''),
  ready = ref(false)
const search = ref(''),
  filter = ref('all'),
  order = ref('latest'),
  checked = ref<string[]>([]),
  selected = ref('')
const all = computed(() => musicIndex.value.filter((s) => !s.removed))
const trash = computed(() => musicIndex.value.filter((s) => !!s.removed))
const jobs = computed(() => all.value.filter((s) => s.job).sort((a, b) => a.job!.order - b.job!.order))
const recent = computed(
  () => all.value.filter((s) => s.current && s.opened).sort((a, b) => b.opened - a.opened)[0],
)
const last = computed(() => recent.value && recentVersion(recent.value))
const rows = computed(() => {
  const key = search.value.trim().toLocaleLowerCase()
  return (filter.value === 'deleted' ? trash.value : all.value)
    .filter((s) => {
      if (
        key &&
        ![s.title, s.artist, s.filename, ...s.tags].some((x) => x.toLocaleLowerCase().includes(key))
      )
        return false
      switch (filter.value) {
        case 'favorites':
          return s.favorite
        case 'pending':
          return !!activeVersion(s)?.pending
        case 'new':
          return !s.current && !s.job
        case 'analyzing':
          return ['running', 'queued'].includes(s.job?.state ?? '')
        case 'failed':
          return ['failed', 'interrupted'].includes(s.job?.state ?? '')
        case 'linked':
          return !!s.links.length
        default:
          return true
      }
    })
    .sort((a, b) => {
      switch (order.value) {
        case 'name':
          return a.title.localeCompare(b.title)
        case 'added':
          return b.created - a.created
        case 'remaining':
          return (activeVersion(b)?.pending ?? 0) - (activeVersion(a)?.pending ?? 0)
        default:
          return (b.removed || b.opened || b.created) - (a.removed || a.opened || a.created)
      }
    })
})
const chosen = computed(() => rows.value.filter((s) => checked.value.includes(s.id)))
const playable = computed(() => rows.value.find((s) => s.id === selected.value && !s.removed))
const elapsed = computed(() =>
  musicActivity.value ? time(Math.max(0, now.value - musicActivity.value.started) / 1000) : '',
)
function status(s: Song) {
  if (s.job?.state === 'running' && musicActivity.value?.id === s.id)
    return musicActivity.value.stage + ' · ' + Math.round(musicActivity.value.progress * 100) + '%'
  if (s.job) return t(s.job.state)
  const v = activeVersion(s)
  if (v) return v.pending ? t('count', v.pending) : t('done')
  return t(supported(s) ? 'new' : 'playOnly')
}
function clearFilters() {
  search.value = ''
  filter.value = 'all'
}
watch([search, filter], () => {
  checked.value = []
  if (!playable.value) stop()
})
const player = ref<HTMLAudioElement>(),
  playing = ref(false),
  cursor = ref(0),
  volume = ref(0.8)
let media = '',
  playSequence = 0
function stop() {
  playSequence++
  const audio = player.value
  if (audio) {
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
  }
  if (media) URL.revokeObjectURL(media)
  media = ''
  playing.value = false
  cursor.value = 0
}
function pick(s: Song) {
  if (selected.value !== s.id) stop()
  selected.value = s.id
}
function seek(pos: number) {
  cursor.value = pos
  if (media && player.value) player.value.currentTime = pos
}
async function listen(s: Song) {
  pick(s)
  const audio = player.value!
  if (!audio.paused) {
    audio.pause()
    return
  }
  const token = ++playSequence
  try {
    if (!media) {
      const data = await musicRead(s.id, s.original)
      if (token !== playSequence || !props.visible) return
      media = URL.createObjectURL(
        new Blob([data.slice().buffer], { type: s.type || 'audio/' + format(s).toLowerCase() }),
      )
      audio.src = media
      audio.currentTime = cursor.value
    }
    audio.volume = volume.value
    await audio.play()
  } catch (e) {
    if (token === playSequence) {
      stop()
      problem.value = coerceError(e)
    }
  }
}
watch(volume, (n) => {
  if (player.value) player.value.volume = n
})
const { saving, failure, flush: writeReview, change, recover, rescue } = useReviewSave()
const editorRef = ref<InstanceType<typeof VocalImport>>()
async function flush() {
  editorRef.value?.pause()
  return writeReview()
}
defineExpose({ flush })
const editor = shallowRef<{
  id: string
  version: string
  token: number
  session: SongSession
  update: (s: SongSession) => void
}>()
const working = computed(() => editor.value && songById(editor.value.id))
const version = computed(() => working.value?.versions.find((v) => v.id === editor.value?.version))
const source = shallowRef<AudioBuffer>(),
  lead = shallowRef<AudioBuffer>()
let opening = 0
async function closeSong() {
  if (!(await flush())) return
  opening++
  editor.value = undefined
  source.value = lead.value = undefined
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroll
}
async function openSong(song: Song, versionId = song.current, original?: boolean, at?: number) {
  if (!(await flush())) return
  const token = ++opening
  const s = songById(song.id)!
  const v = s.versions.find((x) => x.id === versionId)
  if (!v) {
    if (s.job) show('queue', s)
    else if (!supported(s)) pick(s)
    else show('analyze', s)
    return
  }
  hide()
  message.value = ''
  const pos = at ?? (selected.value === s.id && cursor.value ? cursor.value : undefined)
  stop()
  const session = await readSession(s, v)
  if (token !== opening) return
  if (!editor.value) scroll = scroller.value?.scrollTop ?? 0
  if (original !== undefined && session.originalMode !== original && session.other) {
    const prev = session.active
    session.active = session.other
    session.other = prev
    session.originalMode = original
  }
  if (pos !== undefined) {
    const m = session.active
    m.position = Math.min(v.duration, pos)
    const i = m.notes.findIndex((n) => n.end > m.position)
    if (i >= 0) {
      m.index = i
      m.draft = { ...m.notes[i] }
    }
  }
  if (!v.leadBytes) {
    for (const m of [session.active, session.other]) {
      if (m?.audition === 'voice' || m?.audition === 'backing') m.audition = 'song'
    }
  }
  const update = (snapshot: SongSession) => change(s.id, v.id, snapshot)
  source.value = lead.value = undefined
  editor.value = { id: s.id, version: v.id, token, session, update }
  if (pos !== undefined || session.originalMode !== v.original) update(session)
  else
    void run(() =>
      changeSong(s.id, (s) => {
        s.opened = Date.now()
        s.lastVersion = v.id
      }),
    )
  const fail = (e: unknown) => {
    if (token === opening) problem.value = coerceError(e)
  }
  void musicRead(s.id, s.original)
    .then(decodeMusic)
    .then((b) => {
      if (token === opening) source.value = b
    })
    .catch(fail)
  void readVoice(s, v)
    .then((b) => {
      if (token === opening) lead.value = b
    })
    .catch(fail)
}
const scroller = ref<HTMLElement>()
let scroll = 0
const fileInput = ref<HTMLInputElement>(),
  dropped = ref(false),
  incoming = shallowRef<File[]>([])
type Pane =
  | 'add'
  | 'more'
  | 'edit'
  | 'analyze'
  | 'queue'
  | 'storage'
  | 'relocate'
  | 'links'
  | 'versions'
  | 'trash'
  | 'purge'
  | 'removeVersion'
  | 'clear'
  | 'compare'
const pane = ref<Pane>(),
  dialog = ref<HTMLDialogElement>(),
  actionId = ref(''),
  targets = ref<string[]>([])
const target = computed(() => songById(actionId.value))
const selectedVersion = shallowRef<Version>(),
  diff = shallowRef<Awaited<ReturnType<typeof compareVersions>>>()
const targetList = computed(() => musicIndex.value.filter((s) => targets.value.includes(s.id)))
const summed = (arr: Song[], fn: (s: Song) => number) => arr.reduce((n, s) => n + fn(s), 0)
const mode = ref<Options['mode']>('mix'),
  method = ref<Options['method']>('auto')
const title = ref(''),
  artist = ref(''),
  tags = ref(''),
  sheets = shallowRef<Sheet[]>([]),
  link = ref(''),
  free = ref<number>()
const linked = computed(() =>
  sheets.value.filter((s) => target.value?.links.some((l) => l.id === s.id)),
)
const available = computed(() =>
  sheets.value.filter((s) => !musicIndex.value.some((song) => song.links.some((l) => l.id === s.id))),
)
const bytes = computed(() => incoming.value.reduce((n, f) => n + f.size, 0))
const currentModal = computed(() => (pane.value ? t(pane.value) : ''))
const folder = shallowRef<MusicLocation>()
const lastBackup = ref<string | null>()
const destination = shallowRef<MusicFolderChoice>()
const storageReady = computed(() => ready.value && (!desktop || folder.value?.available))
const canRelocate = computed(
  () =>
    storageReady.value &&
    !musicActivity.value &&
    !musicWriting.value &&
    !saving.value &&
    !failure.value &&
    !jobs.value.some((s) => s.job?.state === 'running' || s.job?.state === 'queued'),
)
async function run(fn: () => unknown, block = false) {
  if (block && busy.value) return
  if (block) busy.value = true
  problem.value = ''
  try {
    await fn()
  } catch (e) {
    problem.value = coerceError(e)
  } finally {
    if (block) busy.value = false
  }
}
function hide() {
  dialog.value?.close()
  pane.value = undefined
  destination.value = undefined
  incoming.value = []
}
function setPane(type: Pane) {
  pane.value = type
  if (!dialog.value?.open) dialog.value?.showModal()
  if (dialog.value) dialog.value.scrollTop = 0
}
async function readStorage() {
  free.value = undefined
  lastBackup.value = undefined
  if (desktop) {
    folder.value = undefined
    folder.value = await musicLocation()
    if (!folder.value.available) return
  }
  free.value = await musicFree()
}
async function retryStorage() {
  await readStorage()
  if (!ready.value && (!desktop || folder.value?.available)) await initialize()
}
async function folderAction(action: 'change' | 'reset' | 'reveal' | 'apply') {
  if (!folder.value?.available || (action !== 'reveal' && !canRelocate.value)) return
  try {
    if (action === 'reveal') return await musicFolderReveal()
    if (action === 'apply') {
      if (!destination.value || !(await flush()) || !canRelocate.value) return
      const result = await musicFolderApply(destination.value.token)
      folder.value = result
      lastBackup.value = result.backup
      destination.value = undefined
      setPane('storage')
      free.value = await musicFree()
    } else {
      const choice = await musicFolderPick(action === 'reset')
      if (choice) {
        destination.value = choice
        setPane('relocate')
      }
    }
  } catch (e) {
    // A failed apply can consume its token. Recheck the original volume, too.
    destination.value = undefined
    setPane('storage')
    await readStorage()
    if (folder.value?.available) throw e
  }
}
function show(type: Pane, s?: Song, group?: Song[]) {
  player.value?.pause()
  problem.value = ''
  message.value = ''
  if (s) {
    actionId.value = s.id
    title.value = s.title
    artist.value = s.artist
    tags.value = s.tags.join(', ')
  }
  if (s || group) targets.value = (group ?? [s!]).map((item) => item.id)
  if (type === 'links') {
    link.value = ''
    sheets.value = []
    void run(async () => {
      sheets.value = await list<Sheet>('sheet')
    })
  }
  if (type === 'storage') {
    destination.value = undefined
    void run(readStorage, true)
  }
  if (type === 'add') void musicFree().then((v) => (free.value = v))
  if (type === 'analyze' || type === 'add') {
    const v = s && activeVersion(s)
    mode.value = v?.mode ?? 'mix'
    method.value = v?.method ?? 'auto'
  }
  setPane(type)
}
function choose(files: FileList | null) {
  if (!ready.value || !files?.length || busy.value) return
  incoming.value = [...files]
  if (fileInput.value) fileInput.value.value = ''
  show('add')
}
async function submit(analyze: boolean) {
  const options = { mode: mode.value, method: method.value, a4: props.a4 }
  const errors: string[] = []
  const adding = pane.value === 'add'
  const batch = adding ? incoming.value : targetList.value
  let listenOnly = false
  let duplicate: Song | undefined,
    count = 0
  for (const entry of batch) {
    try {
      const item = entry instanceof File ? await addMusic(entry) : { song: entry, duplicate: false }
      count++
      const s = item.song
      if (item.duplicate) duplicate = s
      if (analyze && !supported(s)) listenOnly = true
      if (analyze && supported(s) && !(item.duplicate && s.current))
        await enqueueMusic(s.id, options, !!s.current)
    } catch (e) {
      errors.push((entry instanceof File ? entry.name : entry.title) + ' · ' + coerceError(e))
    }
  }
  if (adding) clearFilters()
  checked.value = []
  incoming.value = []
  hide()
  if (adding && count) message.value = duplicate ? t('existing') : t('addedCount', count)
  if (duplicate && count === 1) {
    pick(duplicate)
    if (duplicate.current) await openSong(duplicate)
  }
  if (listenOnly) message.value = t('readyOnly')
  if (errors.length) problem.value = errors.join(' · ')
}
async function install() {
  try {
    const c = await invoke<Capabilities | null>('vocal_install_models')
    if (c) caps.value = await vocalCapabilities()
  } catch (e) {
    throw Error(nativeMessage(e, tr('vocalNative.couldnTCheckLocalModels')))
  }
}
function favorite(s: Song) {
  void run(() =>
    changeSong(s.id, (x) => {
      x.favorite = !x.favorite
    }),
  )
}
async function rename() {
  await changeSong(actionId.value, (s) => {
    s.title = title.value.trim()
    s.artist = artist.value.trim()
    s.tags = [
      ...new Set(
        tags.value
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ]
  })
  hide()
}
async function remove() {
  const clear = pane.value === 'clear',
    purge = pane.value === 'purge'
  const items = clear ? all.value.filter((s) => cacheBytes(s) && !s.job) : targetList.value
  for (const s of items) {
    if (s.id === selected.value) {
      stop()
      selected.value = ''
    }
    if (clear) await clearVoices(s.id)
    else if (purge) await purgeSong(s.id)
    else await trashSong(s.id)
  }
  checked.value = []
  hide()
}
async function associate(sheetId: string, s: Song) {
  const v = s.versions.find((v) => v.id === editor.value?.version) ?? activeVersion(s)
  await changeSong(s.id, (x) => {
    if (!x.links.some((l) => l.id === sheetId))
      x.links.push({ id: sheetId, version: v?.id ?? '', original: v?.original ?? false })
  })
}
async function save(sheet: Sheet) {
  if (!(await flush())) return
  const s = working.value!
  await put(sheet)
  await associate(sheet.id, songById(s.id)!)
  emit('sheet', sheet, props.fromVocal)
}
const includeVoices = ref(false)
const backupBytes = (song: Song) => cacheBytes(song) + stemBytes(song)
function retry(song: Song) {
  if (!song.job || song.job.separation) return
  const { mode, method, a4 } = song.job
  return enqueueMusic(song.id, { mode, method, a4 }, true)
}
async function backup(ids: string[]) {
  if (!(await flush())) return
  const { exportMusic } = await import('../learning/musicBackup')
  if (await exportMusic(ids, includeVoices.value)) {
    hide()
    message.value = t('exported')
  }
}
async function restoreBackup() {
  const { importMusic } = await import('../learning/musicBackup')
  const stats = await importMusic()
  if (stats) {
    hide()
    clearFilters()
    message.value = t('restored', stats.added, stats.skipped)
  }
}
async function compare(s: Song, v: Version) {
  if (!(await flush())) return
  const current = songById(s.id)!
  const candidate = current.versions.find((x) => x.id === v.id)!
  diff.value = await compareVersions(current, activeVersion(current)!, candidate)
  selectedVersion.value = candidate
  show('compare', current)
}
async function useVersion(s: Song, v: Version) {
  if (!(await flush())) return
  const adopted = await changeSong(s.id, (x) => {
    x.current = v.id
  })
  await openSong(adopted)
}
function openRequest() {
  if (!ready.value || !props.request) return
  const { id, version, original } = props.request
  const s = songById(id)
  if (s && !s.removed) {
    clearFilters()
    pick(s)
    if (s.current) void run(() => openSong(s, version || s.current, original))
    else
      void run(async () => {
        await closeSong()
        await nextTick()
        scroller.value?.querySelector('.music-row.picked')?.scrollIntoView({ block: 'nearest' })
      })
  }
}
async function initialize() {
  loadError.value = ''
  try {
    await loadMusic()
    await recover()
    ready.value = true
    openRequest()
  } catch (e) {
    loadError.value = coerceError(e)
    if (desktop && !pane.value) await readStorage()
  }
}
onMounted(() => {
  void vocalCapabilities().then((value) => (caps.value = value))
  void run(initialize)
})
watch(() => props.request?.seq, openRequest)
watch(
  () => props.visible,
  (visible) => {
    if (!visible) {
      player.value?.pause()
      dropped.value = false
      if (!busy.value) hide()
      void flush()
    }
  },
)
onUnmounted(() => {
  opening++
  clearInterval(interval)
  stop()
  void flush()
})
</script>
<template>
  <section
    class="music-library"
    :class="{ dropping: dropped }"
    @dragover.prevent="dropped = ready && !editor && !pane"
    @dragleave.self="dropped = false"
    @drop.prevent="
      dropped = false;
      if (!editor && !pane) choose($event.dataTransfer?.files ?? null)
    "
  >
    <Teleport to="#music-actions">
      <div class="music-actions">
        <button v-if="fromVocal" @click="emit('return')"><ArrowLeft />{{ t('vocal') }}</button>
        <button @click="show('queue')" :title="t('queue')" :aria-label="t('queue')">
          <ListMusic /><span>{{ t('queue') }}</span><b v-if="jobs.length">{{ jobs.length }}</b>
        </button>
        <template v-if="!editor">
          <button
            :disabled="busy || (!ready && !loadError)"
            :title="t('storage')"
            :aria-label="t('storage')"
            @click="show('storage')"
          >
            <HardDrive />
          </button>
          <button
            v-if="musicIndex.length"
            class="primary"
            :disabled="!ready"
            @click="fileInput?.click()"
          >
            <Plus />{{ t('add') }}
          </button>
        </template>
      </div>
    </Teleport>
    <input
      ref="fileInput"
      type="file"
      multiple
      hidden
      accept="audio/*,.flac,.wav,.m4a,.mp3,.aiff"
      :aria-label="t('files')"
      @change="choose(fileInput?.files ?? null)"
    />
    <audio
      ref="player"
      @play="playing = true"
      @pause="playing = false"
      @timeupdate="media && (cursor = player?.currentTime ?? 0)"
      @ended="seek(0)"
    />
    <div v-if="failure" class="feedback error" role="alert">
      {{ t('notSaved') }} · {{ failure }}<button @click="flush">{{ t('retry') }}</button
      ><button @click="rescue">{{ t('temporary') }}</button>
    </div>
    <div
      v-if="!pane && (problem || message || libraryFailure)"
      class="feedback"
      :class="{ error: problem || libraryFailure }"
      role="status"
    >
      {{ problem || libraryFailure || message
      }}<button :aria-label="t('close')" @click="message = problem = libraryFailure = ''"><X /></button>
    </div>
    <div v-if="editor && working && version" class="music-work">
      <div class="work-head">
        <button :title="t('back')" :aria-label="t('back')" @click="closeSong">
          <ArrowLeft />{{ tr('musicNav.library') }}
        </button>
        <strong>{{ working.title }}</strong>
        <small v-if="!failure" role="status"
          ><Check v-if="!saving" />{{ t(saving ? 'writing' : 'saved') }}</small
        >
        <button @click="show('links', working)">
          <FileMusic />{{ t('links') }} {{ working.links.length }}
        </button>
        <button @click="show('versions', working)">
          <History />{{ t('versions') }} {{ working.versions.length }}
        </button>
        <button :disabled="!!working.job" @click="show('analyze', working)">{{ t('again') }}</button>
      </div>
      <div class="feedback" v-if="working.current !== version.id">
        {{ t('preview')
        }}<button @click="run(() => useVersion(working!, version!), true)">{{ t('adopt') }}</button>
      </div>
      <div class="feedback" v-else-if="version.warning">{{ version.warning }}</div>
      <VocalImport
        ref="editorRef"
        :key="editor.token"
        :a4="version.a4"
        :session="editor.session"
        :source="source"
        :lead="lead"
        :title="working.title"
        :duration="version.duration"
        :visible="visible && !pane"
        @change="editor.update"
        @save="run(() => save($event), true)"
      />
    </div>
    <template v-else>
      <div class="music-scroll" ref="scroller">
        <div class="hint" v-if="caps && !ok">
          <AudioLines /><span>{{ caps.preview ? t('browser') : caps.reason || t('offlineLite') }}</span>
          <button v-if="!caps.preview" :disabled="busy || !!musicActivity" @click="run(install, true)">
            {{ t('models') }}
          </button>
        </div>
        <div v-if="loadError" class="empty" role="alert">
          <b>{{ folder && !folder.available ? t('folderUnavailable') : loadError }}</b>
          <span v-if="folder" class="folder-path">{{ folder.path }}</span>
          <button class="primary" :disabled="busy" @click="run(retryStorage, true)">
            {{ t('retry') }}
          </button>
        </div>
        <div v-else-if="!ready" class="empty">{{ t('reading') }}</div>
        <div v-else-if="!musicIndex.length" class="empty start">
          <div class="record">
            <div><Music2 :size="32" /></div>
          </div>
          <h2>{{ t('drop') }}</h2>
          <button class="primary" @click="fileInput?.click()"><FolderOpen />{{ t('select') }}</button>
          <small>MP3 · FLAC · WAV · M4A</small>
          <button class="text" @click="run(restoreBackup, true)"><Archive />{{ t('import') }}</button>
        </div>
        <template v-else>
          <div v-if="recent && last && filter !== 'deleted' && !search" class="resume">
            <MusicCover :song="recent" large />
            <div class="identity">
              <small><Clock3 />{{ t('last') }} · {{ time(last.position) }}</small
              ><strong>{{ recent.title }}</strong>
              <span>{{
                [
                  recent.artist,
                  t(last.original ? 'detail' : 'main'),
                  last.pending ? t('count', last.pending) : t('done'),
                ]
                  .filter(Boolean)
                  .join(' · ')
              }}</span>
            </div>
            <button class="primary" @click="run(() => openSong(recent!, last!.id))">
              {{ t(last.pending ? 'continue' : 'result') }}<ChevronRight />
            </button>
          </div>
          <div class="filters">
            <div class="group">
              <button
                v-for="f in ['all', 'pending', 'favorites']"
                :key="f"
                :aria-pressed="filter === f"
                @click="filter = f"
              >
                {{ t(f) }} {{ f === 'all' ? all.length : '' }}
              </button>
            </div>
            <label class="compact"
              ><SlidersHorizontal /><select :aria-label="t('filters')" v-model="filter">
                <option
                  v-for="f in [
                    'all',
                    'pending',
                    'favorites',
                    'new',
                    'analyzing',
                    'failed',
                    'linked',
                    'deleted',
                  ]"
                  :key="f"
                  :value="f"
                >
                  {{ t(f) }}
                </option>
              </select></label
            >
            <label class="query"
              ><Search /><input
                type="search"
                :aria-label="t('search')"
                v-model="search"
                :placeholder="t('search')"
            /></label>
            <select :aria-label="t('sort')" v-model="order">
              <option v-for="f in ['latest', 'added', 'name', 'remaining']" :key="f" :value="f">
                {{ t(f) }}
              </option>
            </select>
          </div>
          <div class="music-table" v-if="rows.length">
            <div class="list-head">
              <input
                type="checkbox"
                :aria-label="t('selectAll')"
                :checked="chosen.length === rows.length"
                @change="checked = chosen.length === rows.length ? [] : rows.map((s) => s.id)"
              />
              <template v-if="chosen.length">
                <b>{{ t('chosen', chosen.length) }}</b>
                <template v-if="filter !== 'deleted'">
                  <button
                    :disabled="!chosen.some((s) => !s.job && supported(s))"
                    @click="
                      show(
                        'analyze',
                        undefined,
                        chosen.filter((s) => !s.job && supported(s)),
                      )
                    "
                  >
                    {{ t('batch') }}
                  </button>
                  <button @click="run(() => backup(chosen.map((s) => s.id)), true)">
                    {{ t('export') }}
                  </button>
                  <button
                    class="danger"
                    :disabled="chosen.some((s) => s.job?.state === 'running')"
                    @click="show('trash', undefined, chosen)"
                  >
                    {{ t('trash') }}
                  </button>
                </template>
                <template v-else
                  ><button
                    @click="
                      run(async () => {
                        for (const s of chosen) await trashSong(s.id, true)
                        checked = []
                      }, true)
                    "
                  >
                    {{ t('restore') }}</button
                  ><button class="danger" @click="show('purge', undefined, chosen)">
                    {{ t('purge') }}
                  </button></template
                >
              </template>
              <template v-else
                ><span>{{ t(filter === 'deleted' ? 'deleted' : 'song') }}</span
                ><span>{{ t('duration') }}</span><span>{{ t('analysis') }}</span
                ><span>{{ t('links') }}</span><span></span
              ></template>
            </div>
            <div
              v-for="s in rows"
              :key="s.id"
              class="music-row"
              :class="{ picked: selected === s.id }"
              tabindex="0"
              @click="pick(s)"
              @keydown.enter.self="!s.removed && run(() => openSong(s))"
              @dblclick="!s.removed && run(() => openSong(s))"
              @contextmenu.prevent="!s.removed && show('more', s)"
            >
              <input
                type="checkbox"
                :value="s.id"
                :aria-label="t('choose', s.title)"
                v-model="checked"
                @click.stop
                @dblclick.stop
              />
              <div class="song-name">
                <button
                  class="cover-btn"
                  :disabled="!!s.removed"
                  :aria-label="t(playing && selected === s.id ? 'pause' : 'play', s.title)"
                  @click.stop="listen(s)"
                  @dblclick.stop
                >
                  <MusicCover :song="s" /><span :class="{ lit: selected === s.id }"
                    ><Pause v-if="playing && selected === s.id" /><Play v-else
                  /></span>
                </button>
                <div class="identity">
                  <b :title="s.filename">{{ s.title }}</b
                  ><small
                    >{{ s.artist || s.filename }}
                    {{ s.tags.length ? ' · ' + s.tags.join(' / ') : '' }}</small
                  >
                </div>
              </div>
              <div>{{ time(s.duration) }}<small>{{ format(s) }}</small></div>
              <template v-if="!s.removed">
                <div>
                  <button
                    class="status"
                    :title="s.job?.error || activeVersion(s)?.warning || status(s)"
                    @click.stop="run(() => (s.job ? show('queue', s) : openSong(s)))"
                    @dblclick.stop
                  >
                    {{ status(s) }}
                  </button>
                  <button
                    v-if="s.current && s.current !== s.versions[0].id && !s.job"
                    class="new-result"
                    @click.stop="show('versions', s)"
                    @dblclick.stop
                  >
                    {{ t('candidate') }} <ChevronRight />
                  </button>
                  <small v-else-if="s.current"
                    >{{ t(activeVersion(s)!.engine) }} ·
                    {{ t(activeVersion(s)!.original ? 'detail' : 'main') }}</small
                  >
                </div>
                <button
                  class="plain"
                  :aria-label="t('links')"
                  @click.stop="show('links', s)"
                  @dblclick.stop
                >
                  <FileMusic />{{ s.links.length }}
                </button>
                <div class="more-actions">
                  <button
                    class="plain"
                    :aria-label="t('star')"
                    :aria-pressed="s.favorite"
                    @click.stop="favorite(s)"
                    @dblclick.stop
                  >
                    <Star :fill="s.favorite ? 'currentColor' : 'none'" />
                  </button>
                  <button
                    class="plain"
                    :aria-label="t('more')"
                    @click.stop="show('more', s)"
                    @dblclick.stop
                  >
                    <Ellipsis />
                  </button>
                </div>
              </template>
              <template v-else
                ><small>{{ size(cacheStats(s)) }}</small>
                <button @click.stop="run(() => trashSong(s.id, true), true)">
                  <RotateCcw />{{ t('restore') }}
                </button>
                <button class="danger" @click.stop="show('purge', s)"><Trash2 /></button>
              </template>
            </div>
          </div>
          <div v-else class="empty">
            <Disc3 :size="38" />
            <p>{{ t('noResults') }}</p>
            <button @click="clearFilters">{{ t('reset') }}</button>
          </div>
        </template>
      </div>
      <div class="listen-bar" v-if="playable">
        <button
          class="primary"
          :aria-label="t(playing ? 'pause' : 'play', playable.title)"
          @click="listen(playable)"
        >
          <Pause v-if="playing" /><Play v-else />
        </button>
        <b>{{ playable.title }}</b><small>{{ time(cursor) }}</small
        ><input
          type="range"
          :aria-label="t('position')"
          min="0"
          :max="playable.duration"
          step="0.01"
          :value="cursor"
          @input="seek(+($event.target as HTMLInputElement).value)"
        /><small>{{ time(playable.duration) }}</small>
        <Volume2 /><input
          type="range"
          :aria-label="t('volume')"
          min="0"
          max="1"
          step=".01"
          v-model.number="volume"
        />
        <button :disabled="!supported(playable)" @click="run(() => openSong(playable!))">
          {{ t(playable.current ? 'result' : 'analyze') }}
        </button>
      </div>
    </template>
    <dialog
      ref="dialog"
      class="music-dialog"
      :class="{ 'storage-dialog': desktop && (pane === 'storage' || pane === 'relocate') }"
      :aria-label="currentModal"
      @cancel.prevent="!busy && hide()"
      @keydown.stop
    >
      <div class="dialog-head">
        <h2>{{ currentModal }}</h2>
        <button class="plain" :disabled="busy" :aria-label="t('close')" @click="hide"><X /></button>
      </div>
      <div v-if="problem" role="alert" class="feedback error">{{ problem }}</div>
      <fieldset :disabled="busy">
        <template v-if="pane === 'add' || pane === 'analyze'">
          <template v-if="pane === 'add'">
            <b
              >{{ t('chosen', incoming.length) }} · {{ size(bytes) }}
              <small v-if="free != null">/ {{ t('available', size(free)) }}</small></b
            >
            <div class="files">
              <div v-for="(f, i) in incoming" :key="i">{{ f.name }} · {{ size(f.size) }}</div>
            </div>
            <p>{{ t('copy') }}</p>
            <small>{{ t('listenOnly') }}</small>
          </template>
          <template v-else
            ><b>{{ targetList.map((s) => s.title).join(' · ') }}</b
            ><small v-if="targetList.some((s) => s.current)">{{ t('keep') }}</small></template
          >
          <label
            >{{ t('input')
            }}<select v-model="mode">
              <option value="mix">{{ t('mix') }}</option>
              <option value="dry">{{ t('dry') }}</option>
            </select></label
          >
          <label
            >{{ t('method')
            }}<select v-model="method">
              <option value="auto">{{ t('auto') }}</option>
              <option value="lite">{{ t('lite') }}</option>
            </select></label
          >
          <small>{{ t('offline') }} · A4 = {{ a4 }} Hz</small>
          <div class="end">
            <button v-if="pane === 'add'" @click="run(() => submit(false), true)">
              {{ t('only') }}
            </button>
            <button class="primary" @click="run(() => submit(true), true)">
              {{
                t(pane === 'add' ? 'submit' : targetList.some((s) => s.current) ? 'again' : 'analyze')
              }}
            </button>
          </div>
        </template>
        <template v-else-if="pane === 'more' && target">
          <div class="song-name">
            <MusicCover :song="target" />
            <div class="identity">
              <strong>{{ target.title }}</strong
              ><small>{{ target.filename }} · {{ size(cacheStats(target)) }}</small>
            </div>
          </div>
          <div class="menu">
            <button @click="show('edit', target)">{{ t('edit') }}</button
            ><button
              @click="
                favorite(target);
                hide()
              "
            >
              {{ t(target.favorite ? 'unstar' : 'star') }}
            </button>
            <button :disabled="!!target.job || !supported(target)" @click="show('analyze', target)">
              {{ t(target.current ? 'again' : 'analyze') }}
            </button>
            <button :disabled="!target.current" @click="show('versions', target)">
              {{ t('versions') }}
            </button>
            <button @click="show('links', target)">{{ t('links') }}</button>
            <button v-if="desktop" @click="run(() => musicReveal(target!.id, target!.original))">
              {{ t('reveal') }}
            </button>
            <button @click="run(() => backup([target!.id]), true)">{{ t('export') }}</button>
            <button
              class="danger"
              :disabled="target.job?.state === 'running'"
              @click="show('trash', target)"
            >
              {{ t('trash') }}
            </button>
          </div>
          <section v-if="target.stems" class="entry">
            <b>FLAC · {{ size(stemBytes(target)) }}</b>
            <div class="menu">
              <button @click="run(() => exportStem(target!, 'vocals'), true)">
                {{ t(target.stems.engine === 'trio' ? 'stemExportLead' : 'stemExportVocals') }}
              </button>
              <button
                v-if="target.stems.engine === 'trio'"
                @click="run(() => exportStem(target!, 'harmony'), true)"
              >
                {{ t('stemExportHarmony') }}
              </button>
              <button @click="run(() => exportStem(target!, 'instrumental'), true)">
                {{ t('stemExportBacking') }}
              </button>
            </div>
          </section>
        </template>
        <template v-else-if="pane === 'edit'">
          <label>{{ t('name') }}<input v-model="title" maxlength="100" /></label
          ><label>{{ t('artist') }}<input v-model="artist" maxlength="100" /></label>
          <label
            >{{ t('tags')
            }}<input
              v-model="tags"
              maxlength="200"
              :placeholder="t('tagHint')"
              @keydown.enter="title.trim() && run(rename, true)"
          /></label>
          <div class="end">
            <button class="primary" :disabled="!title.trim()" @click="run(rename, true)">
              {{ t('save') }}
            </button>
          </div>
        </template>
        <template v-else-if="pane === 'queue'">
          <p>{{ t(jobs.length ? 'queueInfo' : 'emptyQueue') }}</p>
          <div class="entry" v-for="s in jobs" :key="s.id">
            <b>{{ s.title }}</b>
            <small v-if="s.job?.separation">{{ t('stemJobUnavailable') }}</small>
            <small v-else
              >{{ status(s) }} {{ s.id === musicActivity?.id ? elapsed : s.job?.error }}</small
            >
            <progress v-if="s.id === musicActivity?.id" :value="musicActivity.progress"></progress>
            <div class="end">
              <button v-if="s.job?.state === 'queued'" @click="run(() => prioritize(s.id))">
                <ArrowUp />{{ t('first') }}
              </button>
              <button
                v-if="
                  !s.job?.separation && (s.job?.state === 'failed' || s.job?.state === 'interrupted')
                "
                @click="run(() => retry(s))"
              >
                {{ t('retry') }}
              </button>
              <button @click="run(() => cancelMusic(s.id))">{{ t('cancel') }}</button>
            </div>
          </div>
          <button
            v-if="jobs.length && (queuePaused || jobs.some((s) => !s.job?.separation))"
            @click="queuePaused ? resumeQueue() : (queuePaused = true)"
          >
            {{ t(queuePaused ? 'resume' : 'hold') }}
          </button>
        </template>
        <template v-else-if="pane === 'relocate' && destination && folder">
          <section class="entry music-folder">
            <b>{{ t('folderCurrent') }}</b>
            <span class="folder-path">{{ folder.path }}</span>
            <b>{{ t('folderNew') }}</b>
            <span class="folder-path">{{ destination.path }}</span>
          </section>
          <p>{{ t('folderExplain') }}</p>
          <small>{{ t('folderKeep') }}</small>
          <small v-if="!canRelocate" role="alert">{{ t('folderBusy') }}</small>
          <div class="end">
            <button @click="show('storage')">{{ t('cancel') }}</button>
            <button
              class="primary"
              :disabled="!canRelocate"
              @click="run(() => folderAction('apply'), true)"
            >
              {{ t('folderConfirm') }}
            </button>
          </div>
        </template>
        <template v-else-if="pane === 'storage'">
          <section v-if="desktop" class="entry music-folder">
            <div class="stat">
              <b>{{ t('folderCurrent') }}</b>
              <small v-if="folder">{{ t(folder.isDefault ? 'folderDefault' : 'folderCustom') }}</small>
            </div>
            <span v-if="folder" class="folder-path">{{ folder.path }}</span>
            <template v-if="lastBackup !== undefined">
              <b class="folder-success" role="status"><Check />{{ t('folderDone') }}</b>
              <small v-if="lastBackup">{{ t('folderBackup') }}</small>
              <span v-if="lastBackup" class="folder-path">{{ lastBackup }}</span>
            </template>
            <small v-if="folder && !folder.available" role="alert">{{ t('folderUnavailable') }}</small>
            <small v-else-if="loadError" role="alert">{{ loadError }}</small>
            <small v-else-if="storageReady && !canRelocate">{{ t('folderBusy') }}</small>
            <small v-else-if="storageReady && lastBackup === undefined">{{ t('folderHint') }}</small>
            <div class="end">
              <button :disabled="!folder?.available" @click="run(() => folderAction('reveal'), true)">
                <FolderOpen />{{ t('folderReveal') }}
              </button>
              <button
                v-if="folder && !folder.isDefault"
                :disabled="!canRelocate"
                @click="run(() => folderAction('reset'), true)"
              >
                {{ t('folderReset') }}
              </button>
              <button
                :disabled="!canRelocate"
                class="primary"
                @click="run(() => folderAction('change'), true)"
              >
                {{ t('folderChange') }}
              </button>
              <button v-if="!storageReady && !busy" @click="run(retryStorage, true)">
                {{ t('retry') }}
              </button>
            </div>
          </section>
          <template v-if="storageReady">
            <div class="entry">
              <b>{{ t('local') }} · {{ size(summed(musicIndex, cacheStats)) }}</b>
              <div
                v-for="stat in [
                  { name: 'audio', n: summed(all, (s) => s.bytes) },
                  { name: 'analysis', n: summed(all, resultBytes) },
                  { name: 'cache', n: summed(all, cacheBytes) },
                  ...(all.some((s) => s.stems)
                    ? [{ name: 'stemFiles', n: summed(all, stemBytes) }]
                    : []),
                  { name: 'deleted', n: summed(trash, cacheStats) },
                ]"
                :key="stat.name"
                class="stat"
              >
                <span>{{ t(stat.name) }}</span><b>{{ size(stat.n) }}</b>
              </div>
              <small v-if="free != null">{{ t('available', size(free)) }}</small>
              <div class="end">
                <button
                  @click="
                    clearFilters();
                    filter = 'deleted';
                    hide()
                  "
                >
                  {{ t('deleted') }} {{ trash.length }}
                </button>
                <button :disabled="!all.some((s) => cacheBytes(s) && !s.job)" @click="show('clear')">
                  {{ t('clear') }}
                </button>
              </div>
            </div>
            <b>{{ t('backup') }}</b><small>{{ t('scope') }} {{ t('storageInfo') }}</small>
            <label v-if="all.some((s) => backupBytes(s))"
              >{{ t('voiceBackup') }} · {{ size(summed(all, backupBytes))
              }}<input type="checkbox" v-model="includeVoices"
            /></label>
            <div class="end">
              <button :disabled="!all.length" @click="run(() => backup(all.map((s) => s.id)), true)">
                {{ t('export') }}</button
              ><button @click="run(restoreBackup, true)">{{ t('import') }}</button>
            </div>
          </template>
          <div v-if="desktop" class="stat">
            <small>{{ ok ? t('ready') : t('offlineLite') }}</small
            ><button :disabled="!!musicActivity" @click="run(install, true)">{{ t('models') }}</button>
          </div>
        </template>
        <template v-else-if="pane === 'links' && target">
          <strong>{{ target.title }}</strong><small>{{ t('separate') }}</small>
          <div class="stat" v-for="s in linked" :key="s.id">
            <button
              class="text"
              @click="
                hide();
                emit('sheet', s, fromVocal)
              "
            >
              <FileMusic />{{ s.name }}<ChevronRight />
            </button>
            <button
              @click="
                run(() =>
                  changeSong(target!.id, (x) => (x.links = x.links.filter((l) => l.id !== s.id))),
                )
              "
            >
              {{ t('detach') }}
            </button>
          </div>
          <label
            >{{ t('attach')
            }}<select v-model="link" :aria-label="t('attach')">
              <option value="">{{ t('chooseSheet') }}</option>
              <option v-for="s in available" :key="s.id" :value="s.id">{{ s.name }}</option>
            </select></label
          >
          <button
            :disabled="!link"
            @click="
              run(async () => {
                await associate(link, target!)
                link = ''
              }, true)
            "
          >
            {{ t('link') }}
          </button>
        </template>
        <template v-else-if="pane === 'versions' && target">
          <b>{{ target.title }}</b>
          <div class="entry" v-for="v in target.versions" :key="v.id">
            <b
              >{{ v.id === target.current ? t('current') : t('alternative') }} · {{ t(v.engine) }} ·
              {{ t(v.mode) }} · {{ t(v.original ? 'detail' : 'main') }}</b
            >
            <small
              >{{ new Date(v.created).toLocaleString() }} · {{ (v.elapsed / 1000).toFixed(1) }} s ·
              {{ size(v.resultBytes + v.leadBytes) }}</small
            >
            <span
              >{{ t('notes', v.notes) }} · {{ t('count', v.pending) }} · {{ Math.round(v.bpm) }} BPM ·
              {{ v.a4 }} Hz</span
            >
            <small v-if="v.warning">{{ v.warning }}</small>
            <div class="end">
              <button @click="run(() => openSong(target!, v.id))">{{ t('result') }}</button>
              <template v-if="v.id !== target.current">
                <button @click="run(() => compare(target!, v), true)">{{ t('compare') }}</button>
                <button class="primary" @click="run(() => useVersion(target!, v), true)">
                  {{ t('adopt') }}
                </button>
                <button
                  class="danger"
                  :aria-label="t('removeVersion')"
                  :disabled="editor?.version === v.id || target.links.some((l) => l.version === v.id)"
                  @click="
                    selectedVersion = v;
                    show('removeVersion', target)
                  "
                >
                  <Trash2 />
                </button>
              </template>
            </div>
          </div>
        </template>
        <template v-else-if="pane === 'compare' && target && selectedVersion && diff">
          <b>{{ target.title }} · {{ t('current') }} → {{ t('alternative') }}</b>
          <span
            >{{ t('notes', activeVersion(target)!.notes) }} → {{ t('notes', selectedVersion.notes) }} ·
            {{ t('count', activeVersion(target)!.pending) }} →
            {{ t('count', selectedVersion.pending) }}</span
          >
          <template v-for="(parts, i) in [diff.diff, diff.detail]" :key="i">
            <details v-if="parts">
              <summary>{{ t(i ? 'detail' : 'main') }} · {{ t('differences', parts.length) }}</summary>
              <div class="files">
                <button
                  class="text"
                  v-for="p in parts"
                  :key="p.start"
                  @click="run(() => openSong(target!, selectedVersion!.id, !!i, p.start))"
                >
                  {{ time(p.start) }} · {{ t('notes', p.before) }} → {{ t('notes', p.after) }}
                </button>
              </div>
            </details>
          </template>
          <small>{{ t('migrateInfo', diff.copied, diff.skipped) }}</small>
          <div class="end">
            <button @click="show('versions', target)">{{ t('versions') }}</button>
            <button
              class="primary"
              :disabled="!diff.copied"
              @click="run(async () => openSong(await diff!.apply()), true)"
            >
              {{ t('migrate') }}
            </button>
          </div>
        </template>
        <template v-else-if="pane === 'removeVersion'">
          <p>{{ t('irreversible') }}</p>
          <button
            class="danger"
            @click="
              run(async () => {
                await removeVersion(actionId, selectedVersion!.id)
                hide()
              }, true)
            "
          >
            {{ t('removeVersion') }}
          </button>
        </template>
        <template v-else-if="pane === 'trash' || pane === 'purge' || pane === 'clear'">
          <p v-if="pane === 'clear'">{{ t('cleanInfo') }}</p>
          <template v-else
            ><b>{{ t('chosen', targetList.length) }} · {{ size(summed(targetList, cacheStats)) }}</b>
            <p>{{ t(pane === 'trash' ? 'trashInfo' : 'irreversible') }}</p></template
          >
          <div class="end">
            <button @click="hide">{{ t('cancel') }}</button
            ><button class="danger" @click="run(remove, true)">{{ currentModal }}</button>
          </div>
        </template>
      </fieldset>
      <small role="status" v-if="busy">{{ t(pane === 'relocate' ? 'folderMoving' : 'busy') }}</small>
    </dialog>
  </section>
</template>
<style scoped src="./musicLibrary.css"></style>
