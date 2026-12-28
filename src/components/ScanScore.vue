<script setup lang="ts">
import { ref } from 'vue'
import { Plus, RefreshCw } from '@lucide/vue'
import FilePicker from './FilePicker.vue'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { detectStaff, type Head } from '../learning/scan'
import { label } from '../music'
import type { Draft } from '../learning/editor'
const props = defineProps<{ accept: (notes: Draft[]) => boolean }>()
const heads = ref<Head[]>([]),
  canvas = ref<HTMLCanvasElement>(),
  bass = ref(false),
  page = ref(1),
  status = ref(''),
  busy = ref(false)
const file = ref<File>()
const hasPreview = ref(false)
const fileInput = ref<InstanceType<typeof FilePicker>>()
function focusFile() {
  fileInput.value?.focus()
}
defineExpose({ focusFile })
async function scan(e?: Event) {
  if (e) file.value = (e.target as HTMLInputElement).files?.[0]
  const selected = file.value
  if (!selected || busy.value) return
  hasPreview.value = false
  busy.value = true
  heads.value = []
  try {
    if (selected.size > 16 * 1024 * 1024) throw Error('限 16 MB')
    const pdf = selected.name.toLowerCase().endsWith('.pdf')
    if (pdf && !isTauri()) throw Error('请在 Mac 版打开 PDF')
    const source = pdf
      ? new Blob(
          [
            await invoke<ArrayBuffer>(
              'scan_page',
              new Uint8Array(await new Blob([new Uint8Array([page.value]), selected]).arrayBuffer()),
            ),
          ],
          { type: 'image/png' },
        )
      : selected
    const im = await createImageBitmap(source)
    const c = canvas.value
    if (!c) {
      im.close()
      return
    }
    const g = c.getContext('2d')!
    const r = Math.min(1, 2250 / Math.max(im.width, im.height))
    c.width = im.width * r
    c.height = im.height * r
    g.drawImage(im, 0, 0, c.width, c.height)
    im.close()
    hasPreview.value = true
    heads.value = detectStaff(
      g.getImageData(0, 0, c.width, c.height).data,
      c.width,
      c.height,
      bass.value,
    )
    g.fillStyle = '#e64254'
    g.font = 'bold ' + Math.max(13, c.width / 88) + 'px sans-serif'
    heads.value.forEach((v, i) => {
      g.fillText(String(i + 1), v.x, v.y - 10)
    })
    status.value = heads.value.length
      ? '候选 ' + heads.value.length + ' 个。按图上序号核对，删除误判，漏音可在追加后前插。'
      : '未检测到带符干的实心音符，请校正倾斜、提高对比度或裁剪谱表。'
  } catch (e) {
    status.value = '识别失败 · ' + String(e)
  } finally {
    busy.value = false
  }
}
function append() {
  const notes = heads.value
    .filter((s) => s.midi !== null)
    .map(({ midi, length, clef }) => ({ midi, length, clef }))
  if (!notes.length) {
    status.value = '请至少保留一个音符。'
    return
  }
  if (!props.accept(notes)) return
  heads.value = []
  status.value = '已追加到可编辑草稿'
}
</script>
<template>
  <section class="scan">
    <div class="scan-actions">
      <FilePicker
        ref="fileInput"
        label="选择图片或 PDF"
        aria-label="扫描谱面"
        accept="image/png,image/jpeg,.pdf"
        :disabled="busy"
        @change="scan"
      />
      <label>页码<input aria-label="扫描页码" type="number" min="1" max="64" v-model="page" /></label>
      <label><input type="checkbox" v-model="bass" />低音谱号</label>
      <button :disabled="!file || busy" @click="scan()"><RefreshCw :size="14" />重新识别</button>
    </div>
    <p>
      请选择有权使用的单声部印刷谱。每次一页，确保谱线清晰、水平。仅识别自然音和实心符头，调号、空心符头、休止、连线及附点需手动校对。
    </p>
    <p v-if="busy || status" role="status">{{ busy ? '识别中…' : status }}</p>
    <canvas v-show="hasPreview" ref="canvas" width="1" height="1"></canvas>
    <div v-if="heads.length" class="corrections">
      <div v-for="(s, i) in heads" :key="i" class="correction">
        第 {{ i + 1 }} 音
        <select v-model="s.midi" :aria-label="'第 ' + (i + 1) + ' 音的音高'">
          <option :value="null">忽略</option>
          <option v-for="n in 128" :value="n - 1" :key="n">{{ label(n - 1) }}</option>
        </select>
        <select v-model="s.length" :aria-label="'第 ' + (i + 1) + ' 音的拍数'">
          <option v-for="d in [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]" :key="d" :value="d">
            {{ d }} 拍
          </option>
        </select>
      </div>
    </div>
    <button v-if="heads.length" class="primary" @click="append"><Plus :size="16" />追加校对结果</button>
  </section>
</template>
<style scoped>
.scan {
  margin-top: 14px;
  font-size: 13px;
}
.scan-actions,
.corrections,
.correction,
label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
label {
  gap: 6px;
}
.scan-actions button {
  color: var(--green);
  min-height: var(--control-height);
  gap: 5px;
}
.scan-actions button:enabled:hover {
  text-decoration: underline;
}
.scan .primary {
  margin-top: 12px;
}
.scan input[type='number'],
.scan select {
  height: var(--control-height);
  border-radius: var(--control-radius);
  border: 1px solid var(--line);
  background: var(--field);
  padding: 0 6px;
}
.scan input[type='number'] {
  width: 56px;
}
.scan p {
  margin-top: 12px;
  line-height: 1.7;
  color: var(--muted);
}
.scan p[role='status'] {
  color: var(--green);
}
.scan canvas {
  display: block;
  max-width: 100%;
  max-height: 420px;
  margin: 14px auto;
}
.corrections {
  max-height: 240px;
  overflow: auto;
  padding: 4px;
}
</style>
