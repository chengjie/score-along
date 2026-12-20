<script lang="ts">
export type EditorSource = 'scan' | 'numbers'
</script>
<script setup lang="ts">
import { watch, computed, ref, defineAsyncComponent, nextTick } from 'vue'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { label } from '../music'
import { keyFor, pitchName } from '../learning/notation'
import { paperRows } from '../learning/paperRows'
import { layout, readNumbers, flatten, pdfNumbers, type Draft } from '../learning/editor'
import ScanScore from './ScanScore.vue'
import { partsXML } from '../learning/parts'
import type { Part, Sheet } from '../learning/scoreFiles'
import { put } from '../learning/shelf'
import { clamp } from '../learning/studio'
const Staff = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{ sheet?: Sheet; source?: EditorSource }>()
const emit = defineEmits<{ open: [s: Sheet] }>()
const other = ref<Part[]>([]),
  chord = ref(''),
  lyric = ref(''),
  expression = ref(''),
  dyn = ref(''),
  ornament = ref(''),
  grace = ref<string | number>(''),
  speed = ref<string | number>('')
const notes = ref<Draft[]>([]),
  past = ref<Draft[][]>([]),
  index = ref(0),
  midi = ref(60),
  duration = ref(1),
  rest = ref(false),
  shift = ref(0),
  width = ref(4),
  tempo = ref(80),
  title = ref('我的练习谱'),
  root = ref(60),
  raw = ref(''),
  msg = ref(''),
  show = defineModel<boolean>('open', { required: true })
const draftKey = 'studio.editor.draft'
const draftState = ref('')
const draftFailed = ref(false)
const nameInput = ref<HTMLInputElement>()
const numberInput = ref<HTMLTextAreaElement>()
const scanner = ref<InstanceType<typeof ScanScore>>()
function focusInput() {
  if (props.source === 'scan') scanner.value?.focusFile()
  else if (props.source === 'numbers') numberInput.value?.focus()
  else nameInput.value?.focus({ preventScroll: true })
}
defineExpose({ draftFailed, focusInput })
try {
  const d = JSON.parse(localStorage.getItem(draftKey) || 'null')
  if (
    d &&
    Array.isArray(d.notes) &&
    d.notes.length <= 5000 &&
    d.notes.every(
      (n: Draft) => n.length > 0 && n.length <= 64 && (n.midi === null || Number.isInteger(n.midi)),
    ) &&
    typeof d.raw === 'string' &&
    typeof d.title === 'string' &&
    [2, 3, 4, 5, 6].includes(d.width) &&
    d.tempo >= 30 &&
    d.tempo <= 200 &&
    d.root >= 60 &&
    d.root <= 71 &&
    Math.abs(d.shift) <= 24
  ) {
    notes.value = d.notes
    if (
      Array.isArray(d.other) &&
      d.other.length < 16 &&
      d.other.every((p: Part) => typeof p.name === 'string' && Array.isArray(p.steps))
    )
      other.value = d.other
    title.value = d.title
    raw.value = d.raw
    tempo.value = d.tempo
    width.value = d.width
    root.value = d.root
    shift.value = d.shift
    draftState.value = '已恢复本机草稿'
  }
} catch {
  /* 草稿损坏时可以继续编辑 */
}
watch(
  [notes, title, raw, tempo, width, root, shift, other],
  ([notes, title, raw, tempo, width, root, shift, other]) => {
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({ notes, title, raw, tempo, width, root, shift, other }),
      )
      draftFailed.value = false
      draftState.value = '草稿已自动保存'
    } catch {
      draftFailed.value = true
      draftState.value = '自动保存失败，请检查空间'
    }
  },
  { deep: true },
)
const parsed = computed(() => {
  try {
    return {
      steps: layout(notes.value, width.value, shift.value, keyFor(root.value + shift.value)),
      error: '',
    }
  } catch (e) {
    return { steps: [], error: (e as Error).message }
  }
})
const steps = computed(() => parsed.value.steps)
function selected(i: number) {
  const n = notes.value[i]
  if (!n) return
  index.value = i
  rest.value = n.midi === null
  midi.value = n.midi ?? 60
  duration.value = n.length
  chord.value = n.chord?.join(' ') ?? ''
  lyric.value = n.lyric ?? ''
  expression.value = n.expression ?? ''
  dyn.value = n.dynamic ?? ''
  ornament.value = n.ornament ?? ''
  grace.value = n.grace ?? ''
  speed.value = n.tempo ?? ''
}
function change(data: Draft[], i: number) {
  past.value = [...past.value.slice(-19), notes.value]
  notes.value = data
  index.value = Math.max(0, Math.min(data.length - 1, i))
  msg.value = ''
}
function copy() {
  if (!props.sheet) return
  other.value = props.sheet.parts ?? []
  change(flatten(props.sheet.steps), 0)
  shift.value = 0
  title.value = props.sheet.name + ' · 副本'
  tempo.value = props.sheet.bpm
  const s = props.sheet.steps[0]
  width.value = [2, 3, 4, 5, 6].includes(s.beats ?? 0) && s.unit === 1 ? s.beats! : 4
  root.value = 60 + (((s.fifths ?? 0) * 7 + 120) % 12)
  selected(0)
}
function edit(action: string) {
  const data = notes.value.slice()
  const extra =
    rest.value || !chord.value.trim()
      ? []
      : [
          ...new Set(
            chord.value
              .trim()
              .split(/[ ,，]+/)
              .map(Number),
          ),
        ].filter((n) => n !== midi.value)
  if (
    action !== '删' &&
    (extra.length > 11 ||
      [...extra, ...(grace.value === '' ? [] : [+grace.value])].some(
        (x) => !Number.isInteger(x) || x < 0 || x > 127,
      ) ||
      (speed.value !== '' && (+speed.value < 10 || +speed.value > 400)))
  ) {
    msg.value = '请检查附加音和速度范围。'
    return
  }
  const current = notes.value[index.value]
  const sameKey = action === '改' && !rest.value && current?.midi === midi.value
  const note: Draft = {
    clef: current?.clef,
    harmony: action === '改' ? current?.harmony : undefined,
    fingering: sameKey ? current.fingering : undefined,
    tuplet: action === '改' && current?.length === duration.value ? current.tuplet : undefined,
    tieIn: sameKey ? current.tieIn : undefined,
    tieMarks: sameKey ? current.tieMarks : undefined,
    spelling: current?.midi === midi.value ? current.spelling : undefined,
    chordNames: current?.chord?.join() === extra.join() ? current.chordNames : undefined,
    midi: rest.value ? null : midi.value,
    length: duration.value,
    chord: extra,
    lyric: lyric.value,
    dynamic: dyn.value,
    expression: expression.value,
    ornament: ornament.value,
    grace: grace.value === '' ? undefined : +grace.value,
    tempo: speed.value === '' ? undefined : +speed.value,
  }
  let i = index.value
  if (action === '删') data.splice(i, 1)
  else if (action === '改') data[i] = note
  else {
    i = action === '插' ? i : data.length
    data.splice(i, 0, note)
  }
  change(data, i)
}
function append() {
  try {
    const more = readNumbers(raw.value, root.value)
    change(notes.value.concat(more), notes.value.length)
    raw.value = ''
  } catch (e) {
    msg.value = (e as Error).message
  }
}
async function pdf(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  try {
    if (file.size > 4000000) throw Error()
    raw.value = pdfNumbers(
      await invoke<string>('read_pdf', { bytes: Array.from(new Uint8Array(await file.arrayBuffer())) }),
    )
    if (!raw.value) throw Error()
    msg.value = '已提取候选行，请核对数字、八度与时值后追加。'
  } catch {
    msg.value = '未提取到空格分隔的文字简谱。数字简谱照片或扫描件请手动输入。'
  }
}
const saving = ref(false)
async function save() {
  if (!steps.value.length) return
  const data: Sheet = {
    kind: 'sheet',
    id: crypto.randomUUID(),
    time: Date.now(),
    category: '编辑谱',
    name: title.value.trim() || '未命名',
    marks: [],
    star: false,
    steps: steps.value,
    parts: other.value,
    bpm: clamp(Math.round(tempo.value), 30, 200),
  }
  try {
    saving.value = true
    await put(data)
    if (!raw.value.trim()) draftFailed.value = false
    show.value = false
    emit('open', data)
  } catch {
    msg.value = '保存失败，请检查本机空间。'
  } finally {
    saving.value = false
  }
}
async function download() {
  const source = partsXML(steps.value, clamp(Math.round(tempo.value), 30, 200), other.value)
  try {
    if (isTauri()) msg.value = '已导出至下载文件夹 · ' + (await invoke<string>('save_xml', { source }))
    else {
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([source], { type: 'application/xml' }))
      a.download = 'ScoreAlong-Score.musicxml'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }
  } catch {
    msg.value = '导出失败。'
  }
}
const printLines = [true, true] as const
const pages = computed(() => paperRows(steps.value, 800, printLines))
const printing = ref(false)
async function print() {
  printing.value = true
  try {
    await nextTick()
    for (
      let i = 0;
      i < 80 && document.querySelectorAll('.paperPrint svg').length < pages.value.length;
      i++
    )
      await new Promise((r) => setTimeout(r, 50))
    if (document.querySelectorAll('.paperPrint svg').length !== pages.value.length) throw Error()
    if (isTauri()) await invoke('print_sheet')
    else window.print()
  } catch {
    msg.value = '打印准备失败。'
  } finally {
    printing.value = false
  }
}
</script>
<template>
  <div class="lab editor">
    <template v-if="show">
      <small role="status">{{ draftState }}</small>
      <p v-if="source === 'numbers'">
        输入或粘贴数字简谱，点「追加简谱」加入当前草稿，核对后点「另存并练习」。
        <template v-if="isTauri()">有可选中文字的简谱 PDF 时，可先提取文字再校对。</template>
      </p>
      <p v-else-if="source === 'scan'">
        选择单声部五线谱，逐音核对后点「追加校对结果」加入当前草稿，再点「另存并练习」。
      </p>
      <p v-else>
        <template v-if="sheet">只改几个音？点上方「编辑当前曲谱」即可在谱面修改。</template>
        <template v-else>修改已有曲谱时，从曲谱库打开曲谱，点谱面上方的「编辑」。</template>
        这里可录入简谱或编辑草稿，载入副本会按固定拍号重排。请仅编辑有权使用的曲谱。
      </p>
      <div class="tools">
        <input ref="nameInput" aria-label="编辑曲名" maxlength="90" v-model="title" /><button
          v-if="sheet"
          @click="copy"
        >
          载入当前谱副本
        </button>
        <label
          >拍号<select aria-label="编辑拍号" v-model="width">
            <option v-for="v in [2, 3, 4, 5, 6]" :key="v" :value="v">{{ v }}/4</option>
          </select></label
        >
        <label
          >速度<input type="number" aria-label="编辑速度" min="30" max="200" v-model.number="tempo"
        /></label>
      </div>
      <div class="tools">
        <label
          >简谱 1 =
          <select v-model="root">
            <option v-for="i in 12" :value="59 + i" :key="i">
              {{ pitchName(59 + i, keyFor(59 + i)) }}
            </option>
          </select></label
        ><label v-if="isTauri()">文字简谱 PDF<input type="file" accept=".pdf" @change="pdf" /></label>
      </div>
      <ScanScore ref="scanner" @accept="(v) => change(notes.concat(v), notes.length)" />
      <details>
        <summary>和弦、歌词、表情与附加声部</summary>
        <p>
          先点选音符，修改后点「替换」。和弦以主音符为练习音，附加音用 MIDI
          编号，空格分隔。移调和重排只应用于当前声部。
        </p>
        <div class="tools">
          <label>和弦附加音<input v-model="chord" placeholder="MIDI" /></label>
          <label>歌词<input v-model="lyric" maxlength="64" /></label>
          <label>表情<input v-model="expression" maxlength="64" /></label>
          <label
            >力度<select v-model="dyn">
              <option value="">无</option>
              <option v-for="d in ['pp', 'p', 'mp', 'mf', 'f', 'ff', 'sfz']" :key="d">{{ d }}</option>
            </select></label
          >
          <label
            >装饰<select v-model="ornament">
              <option value="">无</option>
              <option value="trill-mark">颤音</option>
              <option value="turn">回音</option>
              <option value="mordent">波音</option>
            </select></label
          >
          <label>倚音 MIDI<input type="number" min="0" max="127" v-model="grace" /></label>
          <label>局部速度<input type="number" min="10" max="400" v-model="speed" /></label>
          <button
            :disabled="!sheet || other.length >= 15"
            @click="sheet && other.push({ name: sheet.name, steps: sheet.steps, bpm: sheet.bpm })"
          >
            将当前曲谱附为声部
          </button>
          <button v-for="(p, i) in other" :key="i" @click="other.splice(i, 1)">
            移除声部 {{ p.name }}
          </button>
        </div>
      </details>
      <textarea
        ref="numberInput"
        aria-label="简谱输入"
        v-model="raw"
        placeholder="空格分隔。1–7 音级，0 休止，前缀 # 或 b，后缀单引号升八度、逗号降八度。冒号后写拍数，默认一拍。"
      />
      <div class="tools">
        <button @click="append">追加简谱</button
        ><select aria-label="编辑音高" v-model="midi">
          <option v-for="i in 128" :key="i" :value="i - 1">{{ label(i - 1) }}</option>
        </select>
        <label
          >拍数<input
            min=".0625"
            max="32"
            step=".0625"
            type="number"
            v-model.number="duration" /></label
        ><label><input type="checkbox" v-model="rest" />休止符</label>
        <button @click="edit('加')">追加单音</button
        ><button :disabled="!notes.length" @click="edit('插')">前插</button
        ><button :disabled="!notes.length" @click="edit('改')">替换</button
        ><button :disabled="!notes.length" @click="edit('删')">删除选中</button>
        <button
          :disabled="!past.length"
          @click="
            notes = past.pop()!;
            index = 0
          "
        >
          撤销编辑
        </button>
      </div>
      <div class="tools clips">
        <button v-for="(s, i) in notes" :key="i" :aria-pressed="index === i" @click="selected(i)">
          {{ s.midi === null ? '休' : (s.spelling ?? pitchName(s.midi, keyFor(root))) }} ·
          {{ s.length }}
        </button>
      </div>
      <div class="tools">
        <label
          >移调半音<input type="number" aria-label="移调半音" min="-24" max="24" v-model.number="shift"
        /></label>
        <button class="primary" :disabled="!steps.length || saving" @click="save">另存并练习</button
        ><button :disabled="!steps.length" @click="download">导出 MusicXML</button
        ><button :disabled="!steps.length || printing || pages.length > 100" @click="print">
          打印谱面
        </button>
      </div>
      <p v-if="pages.length > 100">请先拆分为 100 行以内再打印。</p>
      <p role="status">{{ parsed.error || msg }}</p>
      <Staff
        v-if="steps.length"
        :steps="steps"
        :current="
          Math.max(
            0,
            steps.findIndex((s) => s.start >= notes.slice(0, index).reduce((v, n) => v + n.length, 0)),
          )
        "
        :left="0"
        :right="steps.length - 1"
      />
      <Teleport to="body"
        ><div v-if="printing" class="paperPrint">
          <h2>{{ title }}</h2>
          <Staff
            v-for="(part, i) in pages"
            :key="i"
            row-mode
            :row-width="800"
            :row-lines="printLines"
            :row-start="part.start"
            :staff-steps="steps"
            :steps="steps.slice(part.start, part.end + 1)"
            :current="-1"
            :left="0"
            :right="part.end - part.start"
          /></div
      ></Teleport>
    </template>
  </div>
</template>
<style>
.editor .clips {
  max-height: 130px;
  overflow: auto;
}
.paperPrint {
  width: 800px;
  position: absolute;
  left: -9999px;
  top: 0;
}
@media print {
  #app {
    display: none;
  }
  html,
  body {
    height: auto !important;
    overflow: visible !important;
  }
  .paperPrint {
    position: static;
    width: 100%;
  }
  .paperPrint .sheet-view {
    break-inside: avoid;
    zoom: 0.75;
  }
  .paperPrint .notation {
    display: none;
  }
  .paperPrint .paper {
    overflow: visible;
  }
}
</style>
