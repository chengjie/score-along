<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, ref, shallowRef, watch } from 'vue'
import {
  ArrowRight,
  AudioLines,
  BookOpen,
  Bookmark,
  Check,
  ChevronDown,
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
import LibraryActions from './LibraryActions.vue'
import LibraryDrafts from './LibraryDrafts.vue'
import { compositionDrafts, type Composition } from '../learning/composition'
import { importEditorDraft } from '../learning/compositionLegacy'
import Repertoire from './Repertoire.vue'
import RepertoireCard from './RepertoireCard.vue'
import ScoreGrade from './ScoreGrade.vue'
import ScoreQuickLook from './ScoreQuickLook.vue'
import { stages } from '../learning/repertoire'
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
  sheets: Sheet[]
  featured: {
    title: string
    label: string
    detail: string
    action: string
    markCount?: number
    star?: boolean
  }
  saveSheets: (changes: Sheet[], previous?: Sheet) => Promise<void>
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
const quick = shallowRef<{ entry: LibraryEntry; trigger: HTMLElement }>()
function peek(entry: LibraryEntry, event: Event) {
  if (event.currentTarget instanceof HTMLElement) quick.value = { entry, trigger: event.currentTarget }
}
function finishPeek(action?: 'open' | 'edit' | 'compose') {
  const target = quick.value
  if (!target) return
  quick.value = undefined
  if (action === 'open') emit('open', target.entry.sheet)
  else if (action === 'edit') emit('edit', target.entry.sheet)
  else if (action === 'compose') emit('compose', target.entry.sheet)
  else void nextTick(() => target.trigger.focus({ preventScroll: true }))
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
    batchStatus.value = '无法读取本机草稿，请检查存储权限。'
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
  batchStatus.value = '正在导入 ' + files.length + ' 份曲谱…'
  if (files.length > 50) {
    batchStatus.value = '每批最多 50 份'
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
      '已入库 ' + add.length + ' 份' + (fail.length ? ' · 未识别 ' + fail.join('、') : '')
  } catch {
    batchStatus.value = '未能写入曲谱库'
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
const categories = computed(() => {
  const choices = new Set(graded.value ? stages : [])
  for (const s of graded.value ? props.sheets : favorites.value) choices.add(s.category || '未分类')
  return [...choices]
})
const results = computed(() => {
  const visible = filterEntries(entries.value, filters.value, graded.value)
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
    batchStatus.value = '请从「导入曲谱」选择「识别五线谱图片或 PDF」。数字简谱请选「输入简谱」。'
  } else if (file.type.startsWith('audio/') && !/\.midi?$/i.test(file.name)) {
    batchStatus.value = '请从「导入曲谱」选择「从音频提取旋律」。'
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
    audioError.value = '未能保存旋律，请检查本机可用空间后重试。'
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
    batchStatus.value = '收藏状态未能保存，请重试。'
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
    batchStatus.value = '标签已更新 · ' + changes.length + ' 份'
    endSelection()
  } catch {
    batchStatus.value = '标签保存失败'
  } finally {
    batchBusy.value = false
  }
}
function title(name: string) {
  return name.replace(/\.(musicxml|xml|mxl|midi?)$/i, '') || name
}
function source(s: Sheet) {
  if (s.id.startsWith('edition-')) return '内置谱例'
  const ext = s.name.match(/\.(musicxml|xml|mxl|midi?)$/i)?.[1].toLowerCase()
  if (!ext) return '本地曲谱'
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
          <FileUp :size="16" />导入曲谱<ChevronDown :size="15" />
        </button>
        <div class="file-menu" v-if="menu" role="group" aria-label="选择导入方式">
          <strong>你手里有什么材料？</strong>
          <button @click="chooseFiles(false)">
            <FileUp :size="18" /><span
              >打开曲谱文件<small>MusicXML、MXL 或 MIDI，先预览再保存</small></span
            >
          </button>
          <button @click="emit('create', 'scan')">
            <ScanLine :size="18" /><span
              >识别五线谱图片或 PDF<small>单声部印刷谱，支持 PNG、JPG，PDF 仅限 Mac 版</small></span
            >
          </button>
          <button @click="emit('create', 'numbers')">
            <PencilLine :size="18" /><span
              >输入简谱<small>手动输入或粘贴数字简谱，不支持简谱照片</small></span
            >
          </button>
          <button @click="openAudio">
            <AudioLines :size="18" /><span
              >从音频提取旋律<small>从歌曲或清唱录音中提取主唱单声部，核对后保存</small></span
            >
          </button>
          <div class="batch">
            <button @click="chooseFiles(true)">
              <Files :size="18" /><span
                >批量导入曲谱文件<small>MusicXML、MXL 或 MIDI，最多 50 份，直接入库</small></span
              >
            </button>
          </div>
          <small>请只导入有权使用的材料。</small>
        </div>
      </div>
      <button class="new-score" :disabled="batchBusy" @click="emit('compose')">
        <Plus :size="16" />新建曲谱
      </button>
      <input
        hidden
        ref="single"
        type="file"
        accept=".musicxml,.xml,.mxl,.mid,.midi"
        aria-label="选择 MusicXML"
        @change="openFile"
      />
      <input
        hidden
        ref="multi"
        type="file"
        accept=".musicxml,.xml,.mxl,.mid,.midi"
        multiple
        aria-label="批量选择曲谱"
        @change="importGroup"
      />
    </div>
  </Teleport>
  <dialog ref="audioDialog" class="audio-import" aria-label="本地歌曲分析" @cancel.prevent="closeAudio">
    <p v-if="audioError" role="alert">{{ audioError }}</p>
    <VocalImport v-if="analyzing" :a4="a4" :inert="batchBusy" @close="closeAudio" @save="saveMelody" />
  </dialog>
  <ScoreQuickLook
    v-if="quick"
    :sheet="quick.entry.sheet"
    :local="quick.entry.local"
    @close="finishPeek()"
    @open="finishPeek('open')"
    @edit="finishPeek('edit')"
    @compose="finishPeek('compose')"
  />
  <div class="score-library">
    <LibraryActions
      ref="actions"
      :save-sheets="saveSheets"
      :delete-sheet="deleteSheet"
      @copy="emit('compose', $event)"
      @message="batchStatus = $event"
    />
    <div class="collections" role="group" aria-label="曲谱来源">
      <button :aria-pressed="!showingDrafts && graded" @click="switchCollection('all')">
        全部曲谱 <span aria-hidden="true">{{ entries.length }}</span>
      </button>
      <button
        class="my-scores"
        :aria-pressed="!showingDrafts && !graded"
        @click="switchCollection('favorites')"
      >
        我的收藏 <span aria-hidden="true">{{ favorites.length }}</span>
      </button>
      <button :aria-pressed="showingDrafts" @click="switchCollection('drafts')">
        草稿 <span aria-hidden="true">{{ drafts.length }}</span>
      </button>
      <small v-if="!showingDrafts && !managing && results.length">方向键选曲 · 空格预览</small>
    </div>
    <div v-if="batchStatus" class="message" role="status">
      <span>{{ batchStatus }}</span>
      <button aria-label="关闭曲库提示" @click="batchStatus = ''"><X :size="15" /></button>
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
        aria-label="最近使用"
        v-if="!managing && !filters.query.trim() && (graded || featured.star || recent)"
        class="recent"
        :class="{ paired: recent && (graded || featured.star) }"
      >
        <div v-if="graded || featured.star" class="launch">
          <div class="art" aria-hidden="true" v-once>
            <svg viewBox="0 0 600 124" preserveAspectRatio="none">
              <path
                v-for="i in 26"
                :key="i"
                :d="
                  'M0 ' +
                  (62 + i * 1.7) +
                  ' C165 ' +
                  (168 - i * 6) +
                  ',190 ' +
                  (-130 + i * 6) +
                  ',335 ' +
                  (53 + i * 2.2) +
                  ' S500 ' +
                  (164 - i * 4) +
                  ',620 ' +
                  (14 - i * 3)
                "
              />
            </svg>
            <div class="vinyl"></div>
          </div>
          <div class="last">
            <span :title="featured.label">{{ featured.label }}</span>
            <h2 :title="featured.title">{{ title(featured.title) }}</h2>
            <span>{{ featured.detail }}</span>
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
              <BookOpen :size="16" />打开全曲
            </button>
          </div>
        </div>
        <div class="recent-edit" v-if="recent">
          <div class="last">
            <span>最近编辑</span>
            <h2 :title="draftTitle(recent)">{{ draftTitle(recent) }}</h2>
            <span>{{ draftTime(recent.modified) }} · {{ recent.music.notes.length }} 个音符</span>
          </div>
          <button :disabled="batchBusy" @click="emit('resumeDraft', recent.id)">
            <PencilLine :size="15" />继续编辑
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
          <div v-if="!graded" class="view-mode" role="group" aria-label="收藏展示方式">
            <button :aria-pressed="!grid" aria-label="紧凑列表" title="紧凑列表" @click="grid = false">
              <List :size="17" />
            </button>
            <button :aria-pressed="grid" aria-label="网格视图" title="网格视图" @click="grid = true">
              <LayoutGrid :size="16" />
            </button>
          </div>
          <button
            v-if="sheets.length"
            class="manage"
            :aria-pressed="managing"
            @click="managing ? endSelection() : (managing = true)"
          >
            <ListChecks :size="17" />{{ managing ? '完成' : '批量管理' }}
          </button>
        </Repertoire>
        <div v-if="managing" class="tag-tools" @keydown.esc="endSelection">
          <button
            :disabled="!results.length"
            @click="selected = new Set(allSelected ? [] : results.map((e) => e.sheet.id))"
          >
            {{ allSelected ? '取消全选' : '全选筛选结果' }}
          </button>
          <span>已选 {{ checked.length }} 份</span>
          <input
            v-model="tags"
            aria-label="批量标签"
            placeholder="标签用逗号隔开"
            maxlength="100"
            @keydown.enter.prevent="!$event.isComposing && tagGroup()"
          />
          <button :disabled="!checked.length || !labels.length || batchBusy" @click="tagGroup()">
            添加标签
          </button>
          <button :disabled="!checked.length || !labels.length || batchBusy" @click="tagGroup(true)">
            移除标签
          </button>
        </div>
        <ul
          v-if="results.length"
          class="score-list"
          data-score-collection
          :class="{ grid: showGrid }"
          :aria-label="graded ? '全部曲谱列表' : '收藏的曲谱'"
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
              :title="entry.sheet.name"
              :aria-description="managing ? undefined : '打开曲谱，开始练习'"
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
                :title="title(entry.sheet.name)"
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
                    ><span v-if="activeDrafts.has(entry.sheet.id)" class="draft-label">有草稿</span
                    >{{ title(entry.sheet.name) }}</b
                  >
                  <span :title="entry.sheet.tags?.join(' · ')">
                    {{
                      [
                        source(entry.sheet),
                        meter(entry.sheet),
                        entry.work && entry.sheet.category !== entry.work.grade && entry.sheet.category,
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
                  :title="'恢复「' + title(entry.sheet.name) + '」的选段、速度和循环设置'"
                  :aria-label="
                    '恢复练习 · ' +
                    title(entry.sheet.name) +
                    ' · ' +
                    entry.sheet.marks.length +
                    ' 个书签'
                  "
                  @click="emit('bookmarks', entry.sheet)"
                >
                  <Bookmark :size="14" />{{ entry.sheet.marks.length }} 个书签
                </button>
              </div>
              <button
                class="edit"
                :aria-label="'编辑曲谱 · ' + title(entry.sheet.name)"
                :title="entry.local ? '编辑曲谱' : '编辑曲谱副本'"
                :disabled="batchBusy"
                @click="entry.local ? emit('edit', entry.sheet) : emit('compose', entry.sheet)"
              >
                <PencilLine :size="16" aria-hidden="true" />
              </button>
              <button
                class="quick-look"
                aria-haspopup="dialog"
                :aria-label="'快速预览 · ' + title(entry.sheet.name)"
                title="快速预览（空格）"
                :disabled="batchBusy"
                @click="peek(entry, $event)"
              >
                <Eye :size="17" aria-hidden="true" />
              </button>
              <button
                class="star"
                :disabled="batchBusy"
                :aria-label="(entry.sheet.star ? '取消收藏 ' : '收藏 ') + entry.sheet.name"
                :title="entry.sheet.star ? '取消收藏' : '收藏'"
                :aria-pressed="entry.sheet.star"
                @click="favorite(entry.sheet)"
              >
                <Star :size="17" :fill="entry.sheet.star ? 'currentColor' : 'none'" />
              </button>
              <button
                class="more"
                :disabled="batchBusy"
                :aria-label="'更多操作 · ' + title(entry.sheet.name)"
                title="更多操作"
                aria-haspopup="dialog"
                @click="actions?.show(entry, activeDrafts.has(entry.sheet.id))"
              >
                <Ellipsis :size="17" />
              </button>
            </template>
          </li>
        </ul>
        <div v-else class="empty" role="status">
          <Search :size="22" /><b>{{ (graded && rangeError(filters)) || '没有匹配的曲谱' }}</b>
          <button @click="resetFilters">清除筛选</button>
        </div>
        <p v-if="graded" class="catalog-note">
          {{
            managing
              ? '批量管理只显示已入库的曲谱。'
              : '点击曲名开始练习。点铅笔编辑曲谱，点星标加入「我的收藏」。'
          }}
        </p>
      </template>
      <div v-else class="empty">
        <Star :size="24" /><b>还没有收藏的曲谱</b>
        <span>在全部曲谱点星标，即可在这里快速找到常练的曲子。</span>
        <button @click="graded = true">浏览全部曲谱 <ArrowRight :size="14" /></button>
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
  height: 36px;
  border-radius: 9px;
  padding: 0 13px;
}
.import-options > button {
  height: 34px;
}
.import-options,
.score-library .tag-tools input {
  color: var(--ink);
  background: var(--panel);
  border: var(--rim);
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
  border-radius: 9px;
}
.new-score {
  background: var(--green);
  color: var(--panel);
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
  border-radius: 14px;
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
  padding: 3px 10px 5px;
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
  border-radius: 18px;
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
  margin-bottom: 16px;
  gap: 26px;
}
.collections button {
  padding: 0 2px 14px;
  font-size: 15px;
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
.collections button[aria-pressed='true'] span {
  background: var(--sea);
}
.collections button[aria-pressed='true']:after {
  content: '';
  position: absolute;
  height: 3px;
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
  border-radius: 16px;
  padding: 14px 20px;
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
  height: 36px;
  border-radius: 10px;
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
  width: 180px;
  right: 34px;
  top: 12px;
}
.paired .art {
  opacity: 0.68;
}
.launch {
  min-width: 0;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  border-radius: 16px;
  justify-content: space-between;
  padding: 14px 21px;
  color: #fff;
  background:
    radial-gradient(ellipse at 66% 120%, #7056ad, transparent 56%),
    linear-gradient(113deg, #27213f 5%, #3b315d 52%, #30264e);
  box-shadow: inset 0 0 0 1px #e4deff16;
}
.art {
  position: absolute;
  inset: 0 0 0 auto;
  width: min(76%, 780px);
  z-index: -1;
  mask-image: linear-gradient(to right, transparent, #000 38%);
}
.art svg {
  width: 100%;
  height: 100%;
  fill: none;
  stroke: #c9b1ff;
  stroke-width: 0.7;
  opacity: 0.32;
}
.vinyl {
  position: absolute;
  top: calc(50% - 78px);
  right: clamp(156px, 19cqw, 240px);
  width: 222px;
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    repeating-radial-gradient(circle, transparent 0 2px, #d1cfff1c 2px 2.8px, transparent 3.1px 4px),
    conic-gradient(
      from 45deg,
      #131125,
      #403964 13%,
      #17132e 25%,
      #1d1a37 43%,
      #100d20 52%,
      #51446b 66%,
      #211937 78%,
      #131125
    );
  box-shadow:
    inset 0 0 0 2px #14101f,
    inset 0 0 0 3px #d2bffc33,
    0 8px 30px #0b071c66;
  transform: rotate(15deg);
}
.vinyl:before,
.vinyl:after {
  content: '';
  position: absolute;
  inset: 32%;
  border-radius: 50%;
  background: linear-gradient(135deg, #edcbff, #b699f7 40%, #816ada);
  box-shadow:
    0 0 0 6px #110e20,
    0 0 0 7px #d2bffc36,
    inset 0 0 0 3px #eedcff2e;
}
.vinyl:after {
  inset: 48%;
  background: #25203b;
  box-shadow:
    0 0 0 2px #fff3,
    0 0 0 13px #cebaff46,
    0 0 0 14px #e4ddff66;
}
.last {
  display: grid;
  min-width: 0;
  gap: 5px;
  width: 52%;
}
.last span {
  overflow-wrap: anywhere;
  color: #ded7f6;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.last span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #d4c1ff;
  font-weight: 600;
  letter-spacing: 0.05em;
}
.last h2 {
  font-size: 20px;
  line-height: 1.45;
  font-weight: 650;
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
  background: #efe9ff;
  color: #312452;
  border-radius: 10px;
  padding: 0 16px;
  height: 36px;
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
  padding-bottom: 12px;
  color: var(--muted);
  font-size: 12px;
}
.view-mode {
  display: flex;
  background: var(--panel);
  border: var(--rim);
  border-radius: 9px;
  padding: 2px;
  margin-left: auto;
}
.view-mode button {
  height: 30px;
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
  margin: 14px 0 0;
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
  border-radius: 14px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.score-list li {
  --grade-ink: var(--grade-day, var(--muted));
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 12px;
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
  border-radius: 12px;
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
  height: 36px;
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
  gap: 12px;
  border: 0;
  background: none;
}
.grid li {
  background: var(--panel);
  border: var(--rim);
  padding: 0;
  align-items: stretch;
}
.grid li[data-grade]:not(.chosen, :hover) {
  background-image: linear-gradient(
    120deg,
    color-mix(in srgb, var(--grade-ink) 8%, transparent),
    transparent 65%
  );
  border-color: color-mix(in srgb, var(--grade-ink) 20%, var(--line));
}
.grid li:hover {
  border-color: var(--accent);
}
.score-list .tile {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  padding: 11px 16px 14px;
  align-content: start;
}
.grid .more {
  position: absolute;
  right: 8px;
  bottom: 6px;
}
.grid :is(.mark-slot, .star, .quick-look, .edit, .check) {
  position: absolute;
}
.grid :is(.star, .quick-look, .edit) {
  top: 7px;
  right: 8px;
}
.grid .quick-look {
  right: 41px;
}
.grid .edit {
  right: 74px;
}
.grid .mark-slot {
  right: 10px;
  top: 63px;
  justify-content: flex-end;
}
.grid .check {
  top: 15px;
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
  color: var(--panel);
  background: var(--green);
  border-color: var(--green);
}
.empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 35px;
  color: var(--muted);
  border: 1px dashed var(--line);
  border-radius: 14px;
}
.empty b {
  color: var(--ink);
  font-size: 15px;
}
.empty button {
  color: var(--green);
  padding: 4px 8px;
}
@container library (max-width:790px) {
  .launch,
  .recent-edit {
    padding: 12px 14px;
  }
  .recent {
    margin-bottom: 14px;
  }
  .paired .launch button,
  .paired .recent-edit button {
    padding: 0 10px;
  }
  .paired .vinyl {
    right: 10px;
  }
  .mark-slot:empty {
    width: 0;
  }
  .score-list:not(.grid) .tempo {
    display: none;
  }
  .vinyl {
    right: 136px;
    width: 178px;
    top: calc(50% - 68px);
  }
  .last {
    width: 49%;
  }
  .manage,
  .new-score {
    padding-inline: 10px;
  }
}
@container library (max-width:600px) {
  .recent.paired {
    grid-template-columns: minmax(0, 1fr);
  }
  .art {
    opacity: 0.45;
  }
  .last {
    width: 60%;
  }
  .score-list.grid {
    grid-template-columns: 1fr;
  }
}
</style>
