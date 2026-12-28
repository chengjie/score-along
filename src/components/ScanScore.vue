<script setup lang="ts">
import { ref } from 'vue'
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
let file: File | undefined
const fileInput = ref<HTMLInputElement>()
function focusFile() {
  fileInput.value?.focus()
}
defineExpose({ focusFile })
async function scan(e?: Event) {
  if (e) file = (e.target as HTMLInputElement).files?.[0]
  if (!file || busy.value) return
  busy.value = true
  heads.value = []
  try {
    if (file.size > 16 * 1024 * 1024) throw Error('限 16 MB')
    const pdf = file.name.toLowerCase().endsWith('.pdf')
    if (pdf && !isTauri()) throw Error('请在 Mac 版打开 PDF')
    const source = pdf
      ? new Blob(
          [
            await invoke<ArrayBuffer>(
              'scan_page',
              new Uint8Array(await new Blob([new Uint8Array([page.value]), file]).arrayBuffer()),
            ),
          ],
          { type: 'image/png' },
        )
      : file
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
    <p>
      仅处理有权使用的清晰水平单声部印刷谱。按自然音与实心符头估算，调号、空心符头、休止、连线、附点请人工校对。每次一页。
    </p>
    <div class="tools">
      <label>页码<input aria-label="扫描页码" type="number" min="1" max="64" v-model="page" /></label
      ><label><input type="checkbox" v-model="bass" />低音谱号</label>
      <input
        ref="fileInput"
        aria-label="扫描谱面"
        type="file"
        accept="image/png,image/jpeg,.pdf"
        :disabled="busy"
        @change="scan"
      />
      <button :disabled="busy" @click="scan()">重新识别</button>
    </div>
    <p>{{ busy ? '识别中…' : status }}</p>
    <canvas ref="canvas" width="1" height="1" style="max-width: 100%; max-height: 420px"></canvas>
    <div style="max-height: 240px; overflow: auto">
      <label v-for="(s, i) in heads" :key="i"
        >第 {{ i + 1 }} 音
        <select v-model="s.midi">
          <option :value="null">忽略</option>
          <option v-for="n in 128" :value="n - 1" :key="n">{{ label(n - 1) }}</option>
        </select>
        <select v-model="s.length">
          <option v-for="d in [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]" :key="d" :value="d">
            {{ d }} 拍
          </option>
        </select></label
      >
    </div>
    <button v-if="heads.length" class="primary" @click="append">追加校对结果</button>
  </section>
</template>
<style scoped>
.scan p {
  font-size: 13px;
  line-height: 1.6;
  margin: 14px 0;
  color: var(--muted);
}
.tools,
.scan label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.tools input[type='number'] {
  width: 60px;
}
.scan input,
.scan select,
.tools button {
  color: inherit;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 6px;
  background: var(--surface);
  max-width: 100%;
}
.scan label {
  display: inline-flex;
  margin: 4px 8px 4px 0;
}
.scan .primary {
  margin-top: 12px;
}
</style>
