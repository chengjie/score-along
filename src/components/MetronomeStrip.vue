<script setup lang="ts">
import { isTauri } from '@tauri-apps/api/core'
import { GripVertical, Maximize2, Pin, PinOff, Play, Square, Volume2, VolumeX, X } from '@lucide/vue'
import type { StripState, StripAction } from '../learning/metronomeWindow'
import MetronomeTempo from './MetronomeTempo.vue'
import MetronomeBeats from './MetronomeBeats.vue'

defineProps<{ state: StripState; pinned?: boolean }>()
const emit = defineEmits<{ action: [value: StripAction] }>()
const desktop = isTauri()
</script>

<template>
  <section class="metro-strip" :class="{ pinned }" aria-label="迷你节拍器" @keydown.stop>
    <div v-if="pinned" class="grip" data-tauri-drag-region="deep" title="拖动迷你条">
      <GripVertical :size="18" />
    </div>
    <button
      class="toggle"
      :disabled="state.blocked"
      :aria-label="state.running ? '停止' : '开始'"
      :title="state.notice || (state.running ? '停止' : '开始')"
      @click="emit('action', 'toggle')"
    >
      <component :is="state.running ? Square : Play" :size="16" fill="currentColor" />
    </button>
    <MetronomeTempo compact :bpm="state.bpm" @change="emit('action', { bpm: $event })" />
    <MetronomeBeats
      compact
      :accents="state.accents"
      :beat="state.beat"
      @cycle="emit('action', { accent: $event })"
    />
    <div class="time" :title="state.notice || state.clock">
      <span>{{ state.clock }}</span>
      <small v-if="state.notice || state.silent">{{ state.notice || '静默' }}</small>
    </div>
    <button
      :aria-label="state.volume ? '静音' : '恢复声音'"
      :title="state.volume ? '静音' : '恢复声音'"
      @click="emit('action', 'mute')"
    >
      <component :is="state.volume ? Volume2 : VolumeX" :size="17" />
    </button>
    <button
      v-if="desktop"
      :aria-label="pinned ? '取消置顶' : '置顶迷你条'"
      :title="pinned ? '取消置顶' : '置顶迷你条'"
      @click="emit('action', 'pin')"
    >
      <component :is="pinned ? PinOff : Pin" :size="16" />
    </button>
    <button aria-label="展开节拍器" title="展开节拍器" @click="emit('action', 'expand')">
      <Maximize2 :size="16" />
    </button>
    <button aria-label="关闭节拍器" title="关闭节拍器" @click="emit('action', 'close')">
      <X :size="17" />
    </button>
  </section>
</template>

<style scoped>
.metro-strip {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 10px;
  background: var(--panel);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 12px;
  height: 58px;
  width: min(100%, 570px);
  font-variant-numeric: tabular-nums;
}
.pinned {
  height: 64px;
  width: 100%;
  padding-inline: 5px;
  gap: 4px;
  border: none;
  border-radius: 0;
}
.grip {
  display: grid;
  place-items: center;
  cursor: grab;
  height: 100%;
  color: var(--muted);
}
.grip svg {
  pointer-events: none;
}
.metro-strip button {
  width: 30px;
  height: 34px;
  border-radius: 8px;
  color: var(--muted);
}
.metro-strip button:enabled:hover {
  background: var(--surface);
  color: var(--green);
}
.metro-strip .toggle,
.metro-strip .toggle:enabled:hover {
  background: var(--green);
  color: var(--metro-on);
  width: 36px;
  height: 36px;
}
.time {
  width: 51px;
  text-align: center;
  display: grid;
  font-size: 12px;
  font-weight: 560;
}
.time small {
  font-size: 11px;
  color: var(--green);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
