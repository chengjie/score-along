<script setup lang="ts">
import { AudioLines, Check, Play, Square } from '@lucide/vue'
import { computed } from 'vue'
import type { PracticeRecordingState } from '../learning/usePracticeRecording'

const props = defineProps<{
  recording: PracticeRecordingState
  disabled: boolean
  report?: boolean
  noteReplay?: boolean
}>()
const playing = computed(
  () => props.recording.replaying && (!props.report || props.recording.replayIndex === null),
)
const description = computed(() => {
  const take = props.recording
  const status = take.saved ? '已保存到录音库' : take.previousScore ? '未保存' : '临时录音'
  return (
    (take.previousScore ? '上次录音 · ' : '') +
    status +
    (take.partial && take.scored ? '（片段）' : '') +
    ' · ' +
    take.range +
    ' · ' +
    take.seconds.toFixed(1) +
    ' 秒'
  )
})
defineEmits<{ replay: []; save: []; dismiss: [] }>()
</script>
<template>
  <div class="take-controls" :class="{ report }">
    <div class="take-info">
      <AudioLines class="take-icon" :size="18" aria-hidden="true" />
      <span role="status" :title="description">{{ description }}</span>
      <strong v-if="noteReplay" class="note-replay" role="status">
        {{
          recording.replayIndex === null
            ? '点音符回听原声'
            : '正在回听第 ' + (recording.replayIndex + 1) + ' 音'
        }}
      </strong>
    </div>
    <button class="replay-audio" :disabled="disabled || recording.active" @click="$emit('replay')">
      <Square v-if="playing" :size="14" /><Play v-else :size="15" />{{
        playing ? '停止回放' : '回放录音'
      }}
    </button>
    <button
      class="save-audio"
      :class="{ saved: recording.saved }"
      :disabled="recording.saving || recording.saved"
      @click="$emit('save')"
    >
      <Check v-if="recording.saved" :size="15" aria-hidden="true" />
      {{ recording.saved ? '已保存' : recording.saving ? '正在保存…' : '保存到录音库' }}
    </button>
    <button v-if="!report" class="link" :disabled="recording.saving" @click="$emit('dismiss')">
      {{ recording.saved ? '收起录音' : '放弃录音' }}
    </button>
  </div>
</template>
<style scoped>
.take-controls {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 82px;
  gap: 8px;
  min-width: 0;
  color: var(--ink);
  font-size: 13px;
  white-space: nowrap;
}
.take-info {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 8px;
}
.take-controls span {
  margin-right: auto;
  min-width: 0;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
}
.take-controls button {
  gap: 5px;
  height: 34px;
  padding: 0 4px;
  border-radius: 8px;
  font-size: 13px;
}
.take-controls .replay-audio {
  background: var(--sea);
  color: var(--green);
  font-weight: 650;
}
.take-controls .save-audio {
  background: var(--surface);
  color: var(--ink);
  font-weight: 610;
}
.take-controls .saved {
  color: var(--green);
  opacity: 1;
}
.take-controls .link {
  color: var(--muted);
}
.take-controls button:enabled:hover {
  box-shadow: inset 0 0 0 1px currentColor;
}
.take-icon {
  color: var(--green);
}
.note-replay {
  flex: none;
  color: var(--green);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.take-controls.report {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
}
</style>
