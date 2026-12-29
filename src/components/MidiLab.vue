<script setup lang="ts">
import { tr } from '../i18n'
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
const display = (list: number[]) => list.map((m) => label(m)).join('、') || tr('common.none')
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
    message.value = tr('midiLab.connectionFailedCheckYourMidiDevice')
  }
}
async function refresh() {
  if (!isTauri()) {
    message.value = tr('midiLab.connectAMidiKeyboardInThe')
    return
  }
  try {
    sources.value = await invoke('midi_sources')
    message.value = sources.value.length ? '' : tr('midiLab.noDevicesFoundConnectOneAnd')
    if (selected.value && !sources.value.some(([id]) => id === selected.value)) {
      await connect(0)
      message.value = tr('midiLab.midiDisconnectedKeyStatesCleared')
    }
  } catch {
    await connect(0)
    message.value = tr('midiLab.couldNotReadMidiDevices')
  }
}
let wall = Date.now()
async function poll() {
  if (closed) return
  if (Date.now() - wall > 2200 && selected.value) {
    await connect(0)
    message.value = tr('midiLab.devicePausedSelectTheKeyboardAgain')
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
      message.value = tr('midiLab.deviceConnectionLost')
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
      <h2><PianoKeys />{{ tr('midiLab.simultaneousMidiNotes') }}</h2>
      <select
        :value="selected"
        :aria-label="tr('midiLab.midiInputDevice')"
        @change="connect(Number(($event.target as HTMLSelectElement).value))"
      >
        <option :value="0">{{ tr('midiLab.disconnected') }}</option>
        <option v-for="[id, name] in sources" :value="id" :key="id">
          {{ name || tr('midiLab.device') + id }}
        </option>
      </select>
      <button class="link" @click="refresh">
        <RefreshCw :size="15" />{{ tr('midiLab.refreshDevices') }}
      </button>
    </div>
    <p v-if="message">{{ message }}</p>
    <div class="sources">
      <button v-for="(notes, i) in pianoTasks" :key="i" :aria-pressed="i === index" @click="index = i">
        {{ display(notes) }}
      </button>
    </div>
    <p role="status">
      {{
        tr('midiLab.heldPedalSustained', {
          v0: display(keys.down),
          v1: keys.pedal ? tr('midiLab.down') : tr('compositionHarmonica.release'),
          v2: display(result.sustained),
        })
      }}
    </p>
    <div v-if="selected && keys.down.length" class="row">
      <b>{{
        result.passed
          ? tr('midiLab.allNotesCorrect')
          : tr('midiLab.missed') +
            display(result.missing) +
            tr('midiLab.extra') +
            display(result.extra) +
            (result.sustained.length ? tr('midiLab.clearSustainedNotes') : '')
      }}</b>
    </div>
  </section>
  <Hands :keys="keys" />
  <PlayAlong :keys="keys" />
</template>
