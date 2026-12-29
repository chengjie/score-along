<script setup lang="ts">
import { tr } from '../i18n'
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { BookOpen, Copy, Eye, PenLine, X } from '@lucide/vue'
import type { Sheet } from '../learning/scoreFiles'
import { scoreTitle } from '../learning/repertoire'
import { defaultIntroduction } from '../learning/scoreIntroduction'
import { describeFigure, figuresFor, writtenLength } from '../learning/notation'
import { paperRows } from '../learning/paperRows'
import { barAt } from '../learning/scoreSession'

const StaffView = defineAsyncComponent(() => import('./StaffView.vue'))
const props = defineProps<{ sheet: Sheet; local: boolean }>()
const emit = defineEmits<{ close: []; open: []; edit: []; compose: []; introduce: [] }>()
const introduction = computed(() => props.sheet.introduction || defaultIntroduction(props.sheet))
const title = computed(() => scoreTitle(props.sheet))
const dialog = ref<HTMLDialogElement>()
const paper = ref<HTMLElement>()
const width = ref(0)
const lines = [true, true] as const

const excerpt = computed(() => {
  const steps = props.sheet.steps
  // Count actual measures, including pickups and repeated printed numbers.
  // Skip an oversized final measure unless the very first measure needs clipping.
  const limit = 96
  let end = 0
  for (let n = 0; n < 4 && end < steps.length; n++) {
    const bar = barAt(steps, end)
    if (!bar || bar.right >= limit) break
    end = bar.right + 1
  }
  let clip = limit
  if (!end && steps[limit]?.tuplet === 3) {
    let start = limit
    while (start && steps[start - 1].tuplet === 3) start--
    clip -= (limit - start) % 3
  }
  const part = steps.slice(0, end || clip)
  const first = part[0]?.bar
  const last = part.at(-1)?.bar
  const range =
    first === last
      ? tr('recorder.bar', { v0: first })
      : tr('scoreQuickLook.barRange', { v0: first, v1: last })
  const figures = figuresFor(part, 0, part.length, props.sheet.tonicOctave)
  const notes = part.map((step, i) => {
    const note = tr('scoreQuickLook.note', {
      v0: step.midi === null ? tr('common.rest') : describeFigure(figures[i]),
      v1: writtenLength(step.length),
    })
    return step.offset === 0 ? tr('scoreQuickLook.barOpening', { v0: step.bar, v1: note }) : note
  })
  return { part, notes, label: range + (end ? '' : tr('scoreQuickLook.excerpt')) }
})
const rows = computed(() => {
  if (!width.value) return []
  const { part } = excerpt.value
  return paperRows(part, width.value, lines).map(({ start, end }) => ({
    start,
    steps: part.slice(start, end + 1),
    label: excerpt.value.notes
      .slice(start, end + 1)
      .reduce((v0, v1) => tr('scoreQuickLook.noteSequence', { v0, v1 })),
  }))
})

const observer = new ResizeObserver(([entry]) => {
  width.value = Math.floor(entry.contentRect.width)
})
onMounted(() => {
  dialog.value!.showModal()
  paper.value!.focus({ preventScroll: true })
  observer.observe(paper.value!)
})
onBeforeUnmount(() => {
  observer.disconnect()
  dialog.value?.close()
})

function shortcut(event: KeyboardEvent) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if ((event.target as HTMLElement).closest('button')) return
  if (event.code === 'Space' || event.key === ' ') {
    event.preventDefault()
    if (!event.repeat) emit('close')
  } else if (event.key === 'Enter') {
    event.preventDefault()
    if (!event.repeat) emit('open')
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    class="score-quick-look"
    aria-labelledby="quick-look-label quick-look-title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
    @keydown.stop="shortcut"
  >
    <div class="preview-body">
      <div class="preview-title">
        <div>
          <small id="quick-look-label"><Eye :size="16" />{{ tr('scoreQuickLook.quickLook') }}</small>
          <h2 id="quick-look-title" :title="title">{{ title }}</h2>
        </div>
        <button
          class="close-preview"
          :aria-label="tr('scoreQuickLook.closeQuickLook')"
          @click="emit('close')"
        >
          <X :size="18" aria-hidden="true" />
        </button>
      </div>
      <div class="preview-intro">
        <div>
          <h3>{{ tr('introductionField.scoreDescription') }}</h3>
          <button aria-haspopup="dialog" @click="emit('introduce')">
            <PenLine :size="14" />{{ tr('composer.editDescription') }}
          </button>
        </div>
        <p class="score-introduction">{{ introduction }}</p>
      </div>
      <div
        ref="paper"
        class="quick-look-paper"
        role="region"
        :aria-label="excerpt.label + tr('scoreQuickLook.staffAndNumberedNotation')"
        tabindex="0"
        autofocus
      >
        <div v-for="row in rows" :key="row.start" class="system" role="img" :aria-label="row.label">
          <StaffView
            row-mode
            inert
            :row-lines="lines"
            :tonic-octave="sheet.tonicOctave"
            :row-width="width"
            :row-start="row.start"
            :staff-steps="excerpt.part"
            :steps="row.steps"
            :current="-1"
            :left="0"
            :right="row.steps.length - 1"
          />
        </div>
      </div>
      <div class="preview-actions">
        <span>{{ excerpt.label }} · {{ sheet.bpm }} BPM</span>
        <small
          ><kbd>{{ tr('metronomeTool.space') }}</kbd>{{ tr('common.close') }}
          <kbd>{{ tr('commandCenter.enter') }}</kbd>{{ tr('commandCenter.open') }}</small
        >
        <button v-if="local" class="link" @click="emit('edit')">
          <PenLine :size="16" />{{ tr('scoreLibrary.editScore2') }}
        </button>
        <button class="link" aria-haspopup="dialog" @click="emit('compose')">
          <Copy :size="16" />{{ tr('composer.saveACopy') }}
        </button>
        <button class="primary" @click="emit('open')">
          <BookOpen :size="16" aria-hidden="true" />{{ tr('common.openScore') }}
        </button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.score-quick-look {
  width: min(860px, 92vw);
  max-height: 88vh;
  margin: auto;
  padding: 0;
  background: var(--panel);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  box-shadow: 0 22px 72px #07061555;
}
.score-quick-look::backdrop {
  background: rgb(6 7 15 / 0.6);
  backdrop-filter: blur(5px);
}
.preview-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
  max-height: calc(88vh - 2px);
  padding: 22px;
}
.preview-title,
.preview-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}
.preview-title {
  justify-content: space-between;
  align-items: flex-start;
}
.preview-title small {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--green);
  font-weight: 600;
}
.preview-title h2 {
  margin-top: 5px;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  line-height: 1.4;
}
.close-preview {
  flex: none;
  width: var(--control-height);
  height: var(--control-height);
  background: var(--surface);
  color: var(--muted);
  border-radius: var(--control-radius);
}
.close-preview:hover {
  background: var(--sea);
  color: var(--green);
}
.preview-intro > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 4px;
}
.preview-intro h3 {
  margin: 0;
  font-size: 14px;
}
.preview-intro button {
  color: var(--green);
  font-size: 13px;
  min-height: 26px;
  gap: 5px;
  border-radius: var(--control-radius);
}
.preview-intro button:hover {
  background: var(--sea);
}
.score-introduction {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
  color: var(--muted);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  overflow-y: auto;
  max-height: 6.6em; /* Four complete lines before scrolling. */
}
.quick-look-paper {
  min-height: 144px;
  padding: 8px 16px;
  background: #fbfaf5;
  border-radius: 12px;
  border: 1px solid var(--line);
  overflow: auto;
  overscroll-behavior: contain;
  color-scheme: light;
}
.quick-look-paper:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.system {
  padding-block: 8px;
}
.system + .system {
  border-top: 1px solid #29213b19;
}
.preview-actions {
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
}
.preview-actions small {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}
.preview-actions kbd {
  margin-left: 5px;
  background: var(--field);
  border-color: var(--line);
  box-shadow: var(--shadow-sm);
}
.preview-actions .primary {
  border-radius: var(--control-radius);
}
</style>
