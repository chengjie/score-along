<script setup lang="ts">
import { AudioLines, Play, Square } from '@lucide/vue'
import type { PracticeRecordingState } from '../learning/usePracticeRecording'

defineProps<{ recording: PracticeRecordingState; disabled: boolean; report?: boolean }>()
defineEmits<{ replay: []; save: []; dismiss: [] }>()
</script>
<template>
  <div class="take-controls" :class="{ report }">
    <AudioLines class="take-icon" :size="18" /><span role="status"
      >{{
        recording.saved
          ? '已保存到录音库'
          : recording.partial && recording.scored
            ? '临时录音（片段）'
            : '临时录音'
      }}
      · {{ recording.range }} · {{ recording.seconds.toFixed(1) }} 秒</span
    >
    <button class="replay-audio" :disabled="disabled || recording.active" @click="$emit('replay')">
      <Square v-if="recording.replaying" :size="14" /><Play v-else :size="15" />{{
        recording.replaying ? '停止回放' : '回放录音'
      }}
    </button>
    <button
      v-if="!recording.saved"
      class="save-audio"
      :disabled="recording.saving"
      @click="$emit('save')"
    >
      {{ recording.saving ? '正在保存…' : '保存到录音库' }}
    </button>
    <button v-if="!report" class="link" :disabled="recording.saving" @click="$emit('dismiss')">
      {{ recording.saved ? '收起录音' : '放弃录音' }}
    </button>
  </div>
</template>
<style scoped>
.take-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
  font-size: 13px;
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
  padding: 0 10px;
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
.take-controls .link {
  color: var(--muted);
}
.take-controls button:enabled:hover {
  box-shadow: inset 0 0 0 1px currentColor;
}
.take-icon {
  color: var(--green);
}
.take-controls.report {
  flex-wrap: wrap;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
}
.take-controls.report span {
  flex: 1 1 135px;
  white-space: normal;
}
</style>
