<script setup lang="ts">
import { tr } from '../i18n'
import { ref, computed, nextTick, defineAsyncComponent } from 'vue'
import { FileOutput, Printer } from '@lucide/vue'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { exportScore } from '../learning/exportScore'
import { paperRows } from '../learning/paperRows'
import type { Part } from '../learning/scoreFiles'
import type { Step } from '../learning/score'
const Staff = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{
  steps: Step[]
  bpm: number
  title: string
  tonicOctave: 4 | 5
  parts?: Part[]
  disabled?: boolean
  preview?: boolean
}>()
const emit = defineEmits<{ message: [text: string] }>()
async function download() {
  try {
    emit('message', await exportScore(props))
  } catch {
    emit('message', tr('scoreOutput.exportFailed'))
  }
}
const printLines = [true, true] as const
const pages = computed(() => paperRows(props.steps, 800, printLines))
const printing = ref(false)
const line = ref(0)
const row = computed(() => pages.value[line.value])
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
    emit('message', tr('scoreOutput.couldnTPrepareToPrint'))
  } finally {
    printing.value = false
  }
}
</script>
<template>
  <div v-if="preview && row" class="output-preview">
    <div inert>
      <Staff
        print-harmony
        row-mode
        :row-width="800"
        :row-lines="printLines"
        :row-start="row.start"
        :tonic-octave="tonicOctave"
        :staff-steps="steps"
        :steps="steps.slice(row.start, row.end + 1)"
        :current="-1"
        :left="0"
        :right="row.end - row.start"
      />
    </div>
    <div v-if="pages.length > 1" class="output-lines">
      <button :disabled="!line" @click="line--">{{ tr('scoreOutput.previousLine') }}</button>
      <span>{{ line + 1 }} / {{ pages.length }}</span>
      <button :disabled="line >= pages.length - 1" @click="line++">
        {{ tr('scoreOutput.nextLine') }}
      </button>
    </div>
  </div>
  <button :disabled="disabled || !steps.length" @click="download">
    <FileOutput :size="16" />{{ tr('libraryActions.exportMusicxml') }}
  </button>
  <button :disabled="disabled || !steps.length || printing || pages.length > 100" @click="print">
    <Printer :size="16" />{{ tr('scoreOutput.printScore') }}
  </button>
  <p v-if="pages.length > 100">{{ tr('scoreOutput.splitTheScoreIntoSectionsOf') }}</p>
  <Teleport to="body"
    ><div v-if="printing" class="paperPrint">
      <h2>{{ title }}</h2>
      <Staff
        v-for="(part, i) in pages"
        print-harmony
        :key="i"
        row-mode
        :row-width="800"
        :row-lines="printLines"
        :row-start="part.start"
        :tonic-octave="tonicOctave"
        :staff-steps="steps"
        :steps="steps.slice(part.start, part.end + 1)"
        :current="-1"
        :left="0"
        :right="part.end - part.start"
      /></div
  ></Teleport>
</template>
<style>
.output-preview {
  grid-column: 1/-1;
  overflow: auto;
  max-height: 40vh;
}
.output-preview [inert] {
  width: 800px;
  zoom: 0.8;
  background: #faf9f4;
  border-radius: 10px;
}
.output-lines {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin: 8px 0;
}
.paperPrint {
  width: 800px;
  position: absolute;
  left: -9999px;
  top: 0;
}
@media print {
  #app,
  dialog[open] {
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
