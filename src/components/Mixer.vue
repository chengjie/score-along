<script setup lang="ts">
import { ref, computed, onBeforeUnmount } from 'vue'
import { samples, rate, type Tape } from '../learning/tape'
import { clamp } from '../learning/studio'
const props = defineProps<{ tapes: Tape[]; busy: string; draft: boolean }>()
defineEmits<{ record: []; pause: [] }>()
const channels = ref<Record<string, { vol: number; delay: number }>>({})
const tracks = computed(() => props.tapes.filter((t) => channels.value[t.id]))
let context: AudioContext | undefined
const live = ref(false),
  gains = new Map<string, GainNode>()
function stop() {
  void context?.close()
  context = undefined
  gains.clear()
  live.value = false
}
function toggle(id: string) {
  stop()
  if (channels.value[id]) delete channels.value[id]
  else if (tracks.value.length < 8) channels.value[id] = { vol: 0.45, delay: 0 }
}
function start(c: AudioContext, when: number) {
  let end = when
  for (const t of tracks.value) {
    const { vol, delay } = channels.value[t.id]
    const offset = clamp(delay, -5000, 5000) / 1000
    const data = samples(t.audio)
    if (data.length / rate + offset <= 0) continue
    const source = c.createBufferSource()
    source.buffer = c.createBuffer(1, data.length, rate)
    source.buffer.copyToChannel(
      Float32Array.from(data, (x) => x / 32768),
      0,
    )
    const g = c.createGain()
    g.gain.value = vol
    gains.set(t.id, g)
    source.connect(g).connect(c.destination)
    source.start(when + Math.max(0, offset), Math.max(0, -offset))
    end = Math.max(end, when + offset + source.buffer.duration)
  }
  return end
}
function adjust(id: string) {
  const g = gains.get(id)
  if (g) g.gain.value = channels.value[id].vol
}
const error = ref('')
async function listen() {
  const c = (context = new AudioContext())
  try {
    await c.resume()
    if (context !== c) return
    live.value = true
    const end = start(c, c.currentTime + 0.15)
    setTimeout(
      () => {
        if (context === c) stop()
      },
      Math.max(0, end - c.currentTime) * 1000 + 50,
    )
  } catch {
    stop()
    error.value = '回听失败，请检查输出设备。'
  }
}
onBeforeUnmount(stop)
defineExpose({ start, stop })
</script>
<template>
  <details class="lab">
    <summary>多轨录音台 · {{ tracks.length }} / 8 轨</summary>
    <p>
      选择已有录音，独立调节音量与起点。戴耳机跟录时只收麦克风，新轨单独保存。负偏移跳过开头。导出 WAV
      只导出主轨。
    </p>
    <div v-for="t in tapes" :key="t.id" class="tools">
      <label
        ><input
          type="checkbox"
          :checked="!!channels[t.id]"
          :disabled="!!busy"
          @change="toggle(t.id)"
        />{{ t.title }}</label
      >
      <template v-if="channels[t.id]"
        ><input
          type="range"
          min="0"
          max="1"
          step=".01"
          :aria-label="'音量 ' + t.title"
          v-model="channels[t.id].vol"
          @input="adjust(t.id)" />
        <label
          >偏移 ms<input
            type="number"
            v-model="channels[t.id].delay"
            min="-5000"
            max="5000"
            :disabled="live || !!busy" /></label
      ></template>
    </div>
    <div class="tools">
      <button :disabled="!!busy || !tracks.length" @click="live ? stop() : ($emit('pause'), listen())">
        {{ live ? '停止多轨' : '同步回听' }}
      </button>
      <button :disabled="!!busy || draft || !tracks.length" @click="$emit('record')">跟录新轨</button>
    </div>
    <small>{{ error }}</small>
  </details>
</template>
