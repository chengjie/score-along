<script setup lang="ts">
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
  Guitar,
  Headphones,
  ListMusic,
  PencilLine,
} from '@lucide/vue'
import { Harmonica, Metronome, PianoKeys } from './musicIcons'
import { catalog, edition } from '../learning/repertoire'
import type { Sheet } from '../learning/scoreFiles'
import { list } from '../learning/shelf'
const props = defineProps<{
  mode: 'help' | 'search'
  entries: readonly { id: string; name: string; icon: Component }[]
}>()
const emit = defineEmits<{
  close: []
  go: [id: string]
  sheet: [s: Sheet]
}>()
const help = [
  [
    'library',
    '我的曲谱',
    '导入和保存的曲谱与内置谱例都在「全部曲谱」。点铅笔编辑曲谱，在「草稿」里继续未完成的修改。点星标加入「我的收藏」，可切换紧凑列表和网格。按方向键选曲，空格预览开头，再按空格或 Esc 关闭，回车打开。批量管理时空格用于勾选。',
  ],
  [
    'score',
    '演奏练习',
    '点音符定位，双击选一小节，拖动选段。底栏上排点「练法」，选「分句慢练」或「练这一处」。下排左侧控制播放和试听，中间调速、节拍和循环。「跟谱练习」可分别开关示范音和伴奏。点右侧「评分」，再点「开始评分」开麦。要回听演奏，开始前请另开「录音」。结束后点分数查看点评，点旁边的箭头回放或保存录音。点「保存本次评分」后可在「工具 → 回顾」比较两遍、查看长期弱点。顶栏「存书签」保存选段、速度和循环，点顶栏铅笔可编辑当前音符。按 F 专注看谱，空格控制跟奏。',
  ],
  [
    'vocal',
    '歌唱练习',
    '听示范后逐句跟唱，按舒适音区选择低八度或移调。可导入歌词、分析自己的本地音频。',
  ],
  [
    'play',
    '虚拟乐器',
    '选择口琴、钢琴或吉他，点按试听，按住延音。开启电脑键盘后，按键位标记演奏。打开麦克风后可对照目标音查看音准。',
  ],
  ['learn', '乐理百科', '查看音名、唱名、五线谱和乐器位置，搜索节奏、调式、和弦与演奏技巧。'],
  [
    'ear',
    '练耳',
    '听高低、听唱名和辨音程。点选项试音，播放题目后听音选择，答错可对比听。每日练耳根据本机历史安排听辨，薄弱专项单独统计。全程无需麦克风。',
  ],
  [
    'compose',
    '新建曲谱',
    '用钢琴、吉他或口琴试弹，按回车写入一个音。双击选中整小节，拖选乐句后可重复、移调和循环试听。打开「和弦」，点音符或休止符上方的「＋和弦」试配。「高级编辑」可修改歌词、和弦附加音和声部。点「练习」保存并打开曲谱。',
  ],
  [
    'metronome',
    '节拍器',
    '空格启停，连续按 T 定速。点拍点切换强弱与静音。打开进阶练习可逐拍细分、渐进提速、间歇静音或定时结束。切到迷你条后可以继续读谱，开始跟奏或评分时独立节拍器会停止。',
  ],
  [
    'record',
    '录音回放',
    '在「演奏练习 → 工具」的「专项」或「伴奏」里点「录音回放」。可以录制、回听、剪辑、比较不同演奏。只有主动保存的录音才会保留。',
  ],
  ['settings', '偏好设置', '调整标准音 A4、音准容差和口琴末孔，选择音色或备份本机数据。'],
  [
    'capture',
    '音色采集',
    '在偏好设置中打开。先安静校准，再按提示吹奏。可按孔位、力度录制，也能批量导入。',
  ],
]
const sub = [
  [
    'compose',
    '新建曲谱',
    '创作 作曲 曲谱编辑 简谱与五线谱编辑 编辑器 制谱 扫描 乐谱 写旋律 写谱 钢琴 吉他 口琴 草稿 选段移调 重复乐句 配和弦 和声试听',
  ],
  [
    'metronome',
    '节拍器',
    '独立节拍器 BPM metronome 拍号 打拍 摆针 节奏 逐拍细分 渐进提速 间歇静音 练习计时',
  ],
  ['catalog', '全部曲谱', '经典 内置谱例 曲谱库 分级曲库'],
  ['record', '录音回放', '录音库 录音复盘 回听 校准 延迟'],
  ['harmonica', '半音阶口琴', '12孔 吹吸 推键'],
  ['piano', '钢琴与 MIDI', '键盘 视奏'],
  ['guitar', '吉他与六线谱', '指板 和弦 调弦'],
  ['capture', '音色采集', '采样 自录口琴'],
]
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
const result = computed(() => {
  const s = normalize(q.value.trim())
  const words = s.split(/\s+/)
  const items = [
    ...sheets.value.map((b) => ({
      group: '曲谱',
      icon: FileMusic,
      title: b.name,
      extra: [b.category, ...(b.tags ?? []), b.introduction].join(' '),
      run: () => emit('sheet', b),
    })),
    ...props.entries.map((m) => ({
      group: '工作区',
      icon: m.icon,
      title: m.name,
      extra: help.find((r) => r[0] === m.id)?.[2] ?? '',
      run: () => emit('go', m.id),
    })),
    ...sub.map(([id, title, extra]) => ({
      group: '工具',
      icon: iconFor(id),
      title,
      extra,
      run: () => emit('go', id),
    })),
  ]
  if (!s) return items.slice(0, 80)
  const rank = (v: (typeof items)[number]) => {
    const title = normalize(v.title)
    if (title === s) return 4
    if (title.startsWith(s)) return 3
    if (title.includes(s)) return 2
    return v.group === '工具' ? 1 : 0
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
    :aria-label="mode === 'search' ? '搜索曲谱与工具' : '使用指南'"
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
          aria-label="全局搜索"
          placeholder="搜索曲名、介绍、标签、乐器或工具"
          v-model="q"
          @input="
            idx = 0;
            dialog?.scrollTo(0, 0)
          "
          @keydown="key"
        />
        <h2 v-else>使用指南</h2>
        <button aria-label="关闭面板" @click="emit('close')"><X :size="17" /></button>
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
            <span>{{ r.title }}</span>
            <small>{{ r.group }}</small>
            <ArrowUpRight :size="16" />
          </button>
          <p v-if="!result.length" role="status">没有匹配项，试试乐器名称或技巧。</p>
        </div>
        <footer><kbd>↑ ↓</kbd>选择<kbd>回车</kbd>打开<kbd>Esc</kbd>关闭</footer>
      </template>
      <div v-else class="guide">
        <p>从「我的曲谱」选一首曲子。先听一遍，选中想练的乐句，然后调慢速度或打开循环。</p>
        <div class="guide-actions">
          <button class="primary" @click="emit('go', 'library')">打开我的曲谱</button>
          <button class="link" @click="emit('go', 'catalog')">
            浏览全部曲谱<ArrowRight :size="15" />
          </button>
        </div>
        <details v-for="[id, title, body] in help" :key="id">
          <summary>
            <component :is="iconFor(id)" :size="17" />{{ title }}
            <ChevronDown :size="15" />
          </summary>
          <p>{{ body }}</p>
          <button class="link" @click="emit('go', id)">
            前往{{ title }}<ArrowUpRight :size="15" />
          </button>
        </details>
        <div class="shortcuts">
          <span><kbd>⌘K</kbd>搜索</span>
          <span><kbd>⌘1–5</kbd>切换页面</span>
          <span><kbd>⌘6</kbd>偏好设置</span>
          <span><kbd>⌘7</kbd>练耳</span>
          <span><kbd>⌘⇧F</kbd>沉浸练习</span>
          <span><kbd>Esc</kbd>停止或退出</span>
          <span><kbd>?</kbd>帮助</span>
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
