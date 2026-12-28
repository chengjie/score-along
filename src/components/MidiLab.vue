<script setup lang="ts">
import { PianoKeys } from './musicIcons'
import { RefreshCw } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PlayAlong from './PlayAlong.vue'
import Hands from './Hands.vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { compareKeys, pianoTasks, type KeyLights } from '../learning/instruments'
import { label } from '../music'
const emit = defineEmits<{ lights: [state: KeyLights | null] }>()
const selected = ref(0),
  sources = ref<[number, string][]>([]),
  index = ref(0),
  message = ref('')
const idle = () => ({
  down: [] as number[],
  held: [] as number[],
  pedal: false,
  device: 0,
  velocity: {} as Record<number, number>,
})
const keys = ref(idle())
const result = computed(() => compareKeys(pianoTasks[index.value], keys.value.down, keys.value.held))
watch([keys, index, selected], () => {
  emit(
    'lights',
    selected.value
      ? { down: keys.value.down, held: result.value.sustained, expected: pianoTasks[index.value] }
      : null,
  )
})
const display = (list: number[]) => list.map((m) => label(m)).join('、') || '无'
let timer = 0,
  lastCheck = 0,
  closed = false,
  token = 0
async function connect(id: number) {
  const request = ++token
  selected.value = 0
  keys.value = idle()
  if (!isTauri()) return
  try {
    await invoke('midi_connect', { id })
    if (request === token && !closed) {
      // Publish the device before the first state poll so it cannot cancel a new exercise.
      keys.value = { ...idle(), device: id }
      selected.value = id
    }
  } catch {
    message.value = '连接失败，请检查 MIDI 设备'
  }
}
async function refresh() {
  if (!isTauri()) {
    message.value = '在 Mac 桌面版中连接 MIDI 键盘'
    return
  }
  try {
    sources.value = await invoke('midi_sources')
    message.value = sources.value.length ? '' : '未发现设备，可连接后重试'
    if (selected.value && !sources.value.some(([id]) => id === selected.value)) {
      await connect(0)
      message.value = 'MIDI 已断开，按键状态已清空'
    }
  } catch {
    await connect(0)
    message.value = '读取 MIDI 设备失败'
  }
}
let wall = Date.now()
async function poll() {
  if (closed) return
  if (Date.now() - wall > 2200 && selected.value) {
    await connect(0)
    message.value = '设备已暂停，请重新选择键盘'
  }
  wall = Date.now()
  if (closed) return
  if (performance.now() - lastCheck > 1000) {
    lastCheck = performance.now()
    await refresh()
  }
  if (selected.value && !closed) {
    try {
      const s = await invoke<ReturnType<typeof idle>>('midi_state')
      if (!closed && selected.value && selected.value === s.device) {
        const changed =
          s.down.join() !== keys.value.down.join() || s.held.join() !== keys.value.held.join()
        if (
          changed ||
          JSON.stringify(s.velocity) !== JSON.stringify(keys.value.velocity) ||
          s.device !== keys.value.device ||
          s.pedal !== keys.value.pedal
        )
          keys.value = s
      }
    } catch {
      await connect(0)
      message.value = '设备通信中断'
    }
  }
  if (!closed) timer = window.setTimeout(poll, selected.value ? 35 : 600)
}
function hide() {
  if (document.hidden) void connect(0)
}
onMounted(() => {
  document.addEventListener('visibilitychange', hide)
  void poll()
})
onBeforeUnmount(() => {
  emit('lights', null)
  closed = true
  clearTimeout(timer)
  document.removeEventListener('visibilitychange', hide)
  void connect(0)
})
</script>
<template>
  <section class="panel lesson" id="special">
    <div class="row">
      <h2><PianoKeys />MIDI 同时按键</h2>
      <select
        :value="selected"
        aria-label="MIDI 输入设备"
        @change="connect(Number(($event.target as HTMLSelectElement).value))"
      >
        <option :value="0">未连接</option>
        <option v-for="[id, name] in sources" :value="id" :key="id">{{ name || '设备 ' + id }}</option>
      </select>
      <button class="link" @click="refresh"><RefreshCw :size="15" />刷新设备</button>
    </div>
    <p v-if="message">{{ message }}</p>
    <div class="sources">
      <button v-for="(notes, i) in pianoTasks" :key="i" :aria-pressed="i === index" @click="index = i">
        {{ display(notes) }}
      </button>
    </div>
    <p role="status">
      按下 {{ display(keys.down) }}　·　踏板{{ keys.pedal ? '踩下' : '松开' }}　·　延音
      {{ display(result.sustained) }}
    </p>
    <div v-if="selected && keys.down.length" class="row">
      <b>{{
        result.passed
          ? '全部按准'
          : '漏按 ' +
            display(result.missing) +
            ' · 多按 ' +
            display(result.extra) +
            (result.sustained.length ? ' · 请清除延音' : '')
      }}</b>
    </div>
  </section>
  <Hands :keys="keys" />
  <PlayAlong :keys="keys" />
</template>
