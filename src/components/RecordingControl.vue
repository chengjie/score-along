<script setup lang="ts">
import { computed } from 'vue'
import { Mic, Pause, Square } from '@lucide/vue'
import type { PracticeRecordingState } from '../learning/usePracticeRecording'

const props = defineProps<{
  recording: PracticeRecordingState
  playing: boolean
  countingIn: boolean
  scoring?: boolean
  judging?: boolean
  idle?: boolean
  armed?: boolean
  disabled?: boolean
  label?: string
}>()
defineEmits<{ toggle: [] }>()

const checked = computed(() =>
  props.idle ? props.armed : props.recording.active ? !props.recording.paused : props.recording.enabled,
)
const label = computed(() => (props.idle ? (props.label ?? '录下本次练习') : '继续时录音'))
const armHint = computed(() => {
  if (props.disabled) return '示范不录音'
  if (props.scoring) return checked.value ? '临时录音 · 手动入库' : '仅评分 · 不录音'
  return checked.value ? '建议佩戴耳机' : '中途按 R 录音'
})
const action = computed(() => {
  if (props.recording.joining) return '取消连接'
  if (!props.recording.active) return '开始录音'
  return props.recording.paused ? '继续录音' : '暂停录音'
})
const live = computed(
  () =>
    (props.playing || props.judging) &&
    props.recording.active &&
    !props.recording.capped &&
    !props.recording.paused &&
    !props.recording.pending &&
    !props.recording.joining &&
    !props.countingIn,
)
const status = computed(() => {
  if (props.recording.capped) return '已录满 10 分钟'
  if (props.judging && !props.recording.active) return props.armed ? '连接麦克风…' : '仅评分'
  if (props.recording.pending || props.recording.joining) return '连接麦克风…'
  if (!props.recording.active) return '未录音'
  if (props.recording.paused || !(props.playing || props.judging)) return '录音已暂停'
  return props.countingIn ? '预备拍不录入' : '录音中'
})
const timer = computed(() => {
  const t = Math.round(props.recording.elapsed * 10)
  const pad = (n: number) => String(n).padStart(2, '0')
  return pad(Math.floor(t / 600)) + ':' + pad(Math.floor(t / 10) % 60) + '.' + (t % 10)
})
</script>

<template>
  <div class="recording-control" role="group" aria-label="练习录音" :class="{ live, idle }">
    <div v-if="!idle || judging" class="readout">
      <span role="status">{{ status }}</span>
      <strong v-if="!judging || recording.active" role="timer" aria-label="已录时长">{{
        timer
      }}</strong>
    </div>
    <label
      v-if="!judging && (idle || !playing)"
      class="record-arm"
      :class="{ selected: checked }"
      :title="
        scoring
          ? '评分时同步录音，结束后点音符回听原声。只有点「保存到录音库」才会入库。此开关仅影响当前曲谱的后续评分。'
          : checked
            ? '跟练时录音，建议戴耳机，结束后可手动保存'
            : '勾选后从跟练开始录音，也可以在跟练中按 R 开始录音'
      "
    >
      <Mic v-if="idle" :size="16" />
      <span class="arm-copy"
        >{{ label }}
        <small v-if="idle">{{ armHint }}</small>
      </span>
      <input
        type="checkbox"
        :aria-label="label"
        :disabled="disabled"
        :checked="checked"
        @change="$emit('toggle')"
      />
    </label>
    <button
      v-else-if="!judging && !recording.pending"
      type="button"
      class="input-toggle"
      :aria-label="action"
      aria-keyshortcuts="R"
      :title="action + '（R），跟练继续'"
      @click="$emit('toggle')"
    >
      <Square v-if="recording.joining" :size="14" />
      <Pause v-else-if="recording.active && !recording.paused" :size="15" fill="currentColor" />
      <Mic v-else :size="16" />
      {{ action }}<kbd aria-hidden="true">R</kbd>
    </button>
  </div>
</template>

<style scoped>
.recording-control {
  display: flex;
  align-items: center;
  gap: 10px;
  white-space: nowrap;
  --record: #b02b41;
}
:root[data-theme='night'] .recording-control {
  --record: #ff91a0;
}
.readout {
  display: grid;
  gap: 2px;
  min-width: 78px;
  font-variant-numeric: tabular-nums;
  line-height: 1.2;
}
.readout span {
  display: flex;
  align-items: center;
  gap: 5px;
  color: var(--muted);
  font-size: 12px;
}
.readout span::before {
  content: '';
  height: 7px;
  width: 7px;
  border-radius: 50%;
  background: currentColor;
}
.readout strong {
  color: var(--ink);
  font-size: 15px;
  letter-spacing: 0.04em;
}
.live .readout span {
  color: var(--record);
}
.recording-control .input-toggle,
.recording-control label.record-arm {
  box-sizing: border-box;
  justify-content: center;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  min-height: 38px;
  min-width: 124px;
  margin: 0;
  padding: 0 9px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--surface);
  cursor: pointer;
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
}
.recording-control.live .input-toggle {
  background: color-mix(in srgb, var(--record) 11%, var(--panel));
  border-color: color-mix(in srgb, var(--record) 35%, var(--panel));
  color: var(--record);
}
.input-toggle:hover:enabled {
  box-shadow: inset 0 0 0 1px currentColor;
}
.input-toggle:active {
  transform: translateY(1px);
}
.input-toggle kbd {
  font: 500 11px/16px system-ui;
  border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
  color: inherit;
  background: transparent;
  border-radius: 4px;
  padding: 0 4px;
}

.recording-control {
  padding-left: 14px;
  border-left: 1px solid var(--line);
  justify-content: flex-end;
  min-width: 227px;
}
.recording-control label.record-arm {
  min-width: 0;
  background: none;
  border-color: transparent;
  padding: 0 2px;
  font-weight: 560;
  gap: 8px;
}
.arm-copy {
  display: grid;
  gap: 2px;
  line-height: 1.2;
  text-align: left;
}
.record-arm .arm-copy small {
  font-size: 11px;
  color: var(--muted);
  font-weight: 450;
}
.record-arm input {
  appearance: none;
  -webkit-appearance: none;
  flex: none;
  cursor: pointer;
  height: 20px;
  width: 34px;
  border-radius: 20px;
  background: color-mix(in srgb, var(--muted) 58%, var(--panel));
  margin: 0;
  border: 0;
  padding: 3px;
  transition: background 0.12s;
}
.record-arm input::after {
  display: block;
  content: '';
  height: 14px;
  width: 14px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 1px 3px #13102338;
  transition: transform 0.12s;
}
.record-arm input:checked {
  background: #ce3f55;
}
.record-arm input:checked::after {
  transform: translateX(14px);
}
.recording-control label.record-arm.selected {
  color: var(--record);
}
.recording-control label.record-arm:hover {
  color: var(--green);
}
.recording-control label.record-arm:has(input:disabled) {
  opacity: 0.6;
  cursor: default;
}
@media (prefers-reduced-motion: reduce) {
  .record-arm input,
  .record-arm input::after {
    transition: none;
  }
}
@container stand (max-width: 900px) {
  .recording-control {
    gap: 6px;
    padding-left: 9px;
    min-width: 201px;
  }
  .readout {
    min-width: 74px;
  }
  .recording-control .input-toggle {
    min-width: 104px;
    padding: 0 6px;
    gap: 4px;
  }
  .recording-control label.record-arm {
    gap: 5px;
  }
}
@container stand (max-width: 780px) {
  .recording-control {
    min-width: 165px;
    gap: 4px;
    padding-left: 6px;
  }
  .recording-control .input-toggle {
    min-width: 84px;
  }
  .input-toggle kbd,
  .record-arm svg {
    display: none;
  }
  .recording-control label.record-arm {
    font-size: 12px;
    padding: 0;
    gap: 4px;
  }
  .record-arm input {
    width: 28px;
    height: 16px;
    padding: 2px;
  }
  .record-arm input::after {
    width: 12px;
    height: 12px;
  }
  .record-arm input:checked::after {
    transform: translateX(12px);
  }
  .readout {
    min-width: 64px;
  }
  .recording-control:not(.live) .readout span::before {
    display: none;
  }
  .readout span {
    font-size: 11px;
  }
  .readout strong {
    font-size: 14px;
  }
}
</style>
