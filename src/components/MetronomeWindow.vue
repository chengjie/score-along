<script setup lang="ts">
import { nextTick, onMounted, onBeforeUnmount, shallowRef } from 'vue'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { stripInput, type StripState } from '../learning/metronomeWindow'
import MetronomeStrip from './MetronomeStrip.vue'

const state = shallowRef<StripState>()
let stop: UnlistenFn | undefined

function contextMenu(event: MouseEvent) {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

function fitsWindow() {
  const root = document.documentElement
  const strip = document.querySelector('.metro-strip.pinned')
  if (!strip || root.scrollWidth > innerWidth || root.scrollHeight > innerHeight) return false
  if (strip.scrollWidth > strip.clientWidth || strip.scrollHeight > strip.clientHeight) return false
  const controls = strip.querySelectorAll('button, input, [data-tauri-drag-region]')
  return (
    controls.length > 0 &&
    Array.from(controls).every((control) => {
      const box = control.getBoundingClientRect()
      return (
        box.width > 0 &&
        box.height > 0 &&
        box.left >= 0 &&
        box.top >= 0 &&
        box.right <= innerWidth &&
        box.bottom <= innerHeight
      )
    })
  )
}

onMounted(async () => {
  stop = await listen<StripState>(
    'metronome-state',
    async ({ payload }) => {
      const first = !state.value
      state.value = payload
      document.documentElement.dataset.theme = payload.night ? 'night' : 'light'
      if (first) {
        await nextTick()
        await stripInput(fitsWindow() ? 'rendered' : 'overflow')
      }
    },
    { target: { kind: 'WebviewWindow', label: 'metronome' } },
  )
  await stripInput('ready')
})
onBeforeUnmount(() => stop?.())
</script>

<template>
  <div class="mini-window" @contextmenu="contextMenu">
    <MetronomeStrip v-if="state" :state="state" pinned @action="stripInput" />
  </div>
</template>

<style scoped>
.mini-window {
  display: grid;
  align-items: center;
  height: 100vh;
  background: var(--panel);
}
</style>
