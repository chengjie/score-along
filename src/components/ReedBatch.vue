<script setup lang="ts">
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'
import { reviewBatch, readReed, parseSlot, type PendingReed } from '../capture/batch'
import type { Bank, Entry } from '../capture/bank'
import { readEntry } from '../capture/library'
const props = defineProps<{
  locked: boolean
  topD: boolean
  a4: number
  bank?: Bank
  commit: (entries: Entry[]) => Promise<boolean>
}>()
const chooser = ref<HTMLInputElement>()
const pending = shallowRef<PendingReed[]>([]),
  counts = shallowRef(new Map<number, number>()),
  excluded = ref(new Set<number>()),
  status = ref(''),
  fail = ref<string[]>([]),
  working = ref(false)
const review = computed(() => reviewBatch(pending.value, counts.value, excluded.value))
const warning = computed(() =>
  working.value
    ? '正在核对批量录音。'
    : pending.value.length
      ? '有 ' + pending.value.length + ' 条批量录音尚未确认导入。'
      : '',
)
defineExpose({ warning })
let token = 0
function clear() {
  token++
  pending.value = []
  fail.value = []
  status.value = ''
  counts.value = new Map()
  excluded.value = new Set()
  working.value = false
}
onBeforeUnmount(clear)
async function load(e: Event) {
  const el = e.target as HTMLInputElement,
    files = Array.from(el.files ?? []).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
  el.value = ''
  if (!files.length || props.locked || warning.value) return
  clear()
  const run = token
  if (files.length > 576) {
    status.value = '一次最多 576 条'
    return
  }
  const accepted: PendingReed[] = []
  const slots = new Map<number, number>()
  working.value = true
  try {
    const ctx = new OfflineAudioContext(1, 1, 44100)
    for (const [i, f] of files.entries()) {
      if (token !== run) return
      status.value = '正在核对 ' + (i + 1) + ' / ' + files.length
      try {
        parseSlot(f.name)
        if (f.size > 8 * 1024 * 1024) throw Error('文件超过 8 MB')
        const a = await ctx.decodeAudioData(await f.arrayBuffer())
        if (token !== run) return
        const entry = await readReed(f.name, a.getChannelData(0), a.sampleRate, props.topD, props.a4)
        accepted.push({ name: f.name, entry })
      } catch (e) {
        if (token === run) fail.value.push(f.name + ' · ' + (e as Error).message)
      }
    }
    if (token !== run) return
    const bank = props.bank
    if (bank) {
      const keys = new Set(accepted.map((f) => f.entry.key))
      for (const key of keys) {
        if (!bank.slots.includes(key)) continue
        if (token !== run) return
        const saved = await readEntry(bank.id, key)
        if (saved) slots.set(key, 1 + (saved.variations?.length ?? 0))
      }
    }
    if (token !== run) return
    counts.value = slots
    pending.value = accepted
    status.value = ''
  } catch {
    if (token === run) status.value = '未能读取音频或音色库，请重新选择。'
  } finally {
    if (token === run) working.value = false
  }
}
async function save() {
  if (props.locked || !review.value.entries.length) return
  const done = await props.commit(review.value.entries)
  if (done) clear()
  else status.value = '写入未完成，已保留本次选择，可重试。'
}
</script>
<template>
  <details class="panel lesson batch">
    <summary>批量补录 · 逐孔音频</summary>
    <p>
      选择有权使用的独立单音录音，按「孔号-吹吸-推键-力度-序号」命名。例如 05-吸-按-自然-1.wav 或
      05-draw-in-normal-2.wav。松键用「松」或 out。可选自然、轻柔、重音。每格最多四条，超限整批不写入。
    </p>
    <p>请核对同音指法。每条保持稳定音至少 1.5 秒，最长 12 秒，取左声道。文件按已裁去准备段处理。</p>
    <button v-if="!warning" class="pick" :disabled="locked" @click="chooser?.click()">
      选择逐孔音频
    </button>
    <input
      ref="chooser"
      hidden
      type="file"
      multiple
      accept="audio/*"
      aria-label="批量选择口琴录音"
      :disabled="!!warning || locked"
      @change="load"
    />
    <p role="status" v-if="status">{{ status }}</p>
    <p v-if="review.conflicts.length" role="status">
      已选 {{ pending.length - excluded.size }} 条 · 跳过 {{ fail.length + excluded.size }} 条 ·
      暂未写入
    </p>
    <p v-else-if="pending.length || fail.length" role="status">
      可导入 {{ review.total }} 条 · {{ review.entries.length }} 个位置 · 跳过
      {{ fail.length + excluded.size }} 条
    </p>
    <ul v-if="fail.length" class="file-list">
      <li v-for="(s, i) in fail" :key="i">{{ s }}</li>
    </ul>
    <p v-if="review.conflicts.length" role="alert">
      有 {{ review.conflicts.length }} 条超过四条上限，请取消勾选超限文件或同格其他录音。
      <button class="link" @click="review.conflicts.forEach((i) => excluded.add(i))">
        排除超限文件
      </button>
    </p>
    <div class="file-list" v-if="pending.length">
      <label v-for="(file, i) in pending" :key="i">
        <input
          type="checkbox"
          :aria-label="'导入 ' + file.name"
          :disabled="locked"
          :checked="!excluded.has(i)"
          @change="excluded.has(i) ? excluded.delete(i) : excluded.add(i)"
        />
        <span>{{ file.name }}</span>
        <small>已有 {{ counts.get(file.entry.key) ?? 0 }} / 4</small>
        <b v-if="review.conflicts.includes(i)">超限</b>
      </label>
    </div>
    <div class="actions" v-if="warning">
      <button
        v-if="pending.length"
        class="primary"
        :disabled="locked || !review.entries.length"
        @click="save"
      >
        确认追加到音色库
      </button>
      <button class="link" :disabled="locked" @click="clear">取消批量导入</button>
    </div>
  </details>
</template>
<style scoped>
.batch {
  margin: 10px 0;
  overflow-wrap: anywhere;
}
.pick {
  background: var(--sea);
  color: var(--green);
  border-radius: 9px;
  padding: 9px 14px;
}
.file-list {
  max-height: 210px;
  overflow: auto;
  margin: 10px 0;
}
.file-list label {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-start;
  min-height: 38px;
  padding: 5px 2px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
}
.file-list input {
  accent-color: var(--green);
}
.file-list small {
  white-space: nowrap;
  margin-left: auto;
  color: var(--muted);
}
.file-list b {
  white-space: nowrap;
  color: var(--green);
}
.actions {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 12px;
}
</style>
