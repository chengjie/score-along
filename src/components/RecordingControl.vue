<script setup lang="ts">
import { computed } from 'vue'
import { Pause, Play, Square } from '@lucide/vue'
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
const canArm = computed(() => !props.judging && (props.idle || !props.playing))
const timed = computed(
  () => props.recording.active && !props.recording.pending && !props.recording.joining,
)
const title = computed(() => {
  if (props.disabled) return '此时无法录音'
  if (!props.idle) return label.value + ' · ' + status.value
  if (props.scoring)
    return '评分时同步录音，结束后点音符回听原声。只有点「保存到录音库」才会入库。此开关仅影响当前曲谱的后续评分。'
  return checked.value
    ? '跟练时录音，建议戴耳机，结束后可手动保存'
    : '勾选后从跟练开始录音，也可以在跟练中按 R 开始录音'
})
</script>

<template>
  <div class="recording-control" role="group" aria-label="练习录音" :class="{ live, timed }">
    <label v-if="canArm" class="record-arm" :class="{ selected: checked }" :title="title">
      <input
        type="checkbox"
        :aria-label="label"
        :disabled="disabled"
        :checked="checked"
        @change="$emit('toggle')"
      />
      <span class="dot"></span>{{ idle ? (checked ? '待录音' : '录音') : checked ? '续录' : '不录' }}
    </label>
    <button
      v-else-if="!judging && !recording.pending"
      type="button"
      class="input-toggle"
      :aria-label="action"
      aria-keyshortcuts="R"
      :disabled="disabled"
      :title="action + '（R），跟练继续 · ' + status"
      @click="$emit('toggle')"
    >
      <template v-if="recording.joining"><Square :size="13" />取消</template>
      <template v-else-if="recording.capped">已录满</template>
      <template v-else-if="recording.active && !recording.paused">
        <Pause :size="12" fill="currentColor" />{{ countingIn ? '预备' : '录音中' }}
      </template>
      <template v-else-if="recording.active"><Play :size="12" />续录</template>
      <template v-else><span class="dot"></span>录音</template>
    </button>
    <span v-else class="input-status" :title="status">
      {{
        recording.capped
          ? '已录满'
          : live
            ? '录音中'
            : timed
              ? '预备'
              : recording.pending || armed
                ? '连接中'
                : '仅评分'
      }}
    </span>
    <span v-if="!idle || judging" class="readout" role="status">{{ status }}</span>
    <span v-if="timed" class="timer" role="timer" aria-label="已录时长">{{ timer }}</span>
  </div>
</template>
<style scoped>
.recording-control {
  --record: #b02b41;
  position: relative;
  width: 74px;
  height: var(--control-size);
  white-space: nowrap;
}
:root[data-theme='night'] .recording-control {
  --record: #ff91a0;
}
.recording-control .record-arm,
.input-toggle,
.input-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 9px;
  color: var(--ink);
  background: var(--surface);
  font-size: 13px;
  font-weight: 590;
}
.record-arm input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  margin: 0;
  cursor: pointer;
}
.record-arm input:disabled {
  cursor: default;
}
.record-arm:has(input:focus-visible) {
  outline: 2px solid var(--green);
  outline-offset: 2px;
}
.record-arm:has(input:disabled) {
  opacity: 0.52;
}
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid currentColor;
}
.selected .dot {
  background: currentColor;
}
.live,
.record-arm.selected,
.live .input-status,
.live .input-toggle {
  color: var(--record);
}
.record-arm.selected,
.live .input-toggle,
.live .input-status {
  background: color-mix(in srgb, var(--record) 10%, var(--panel));
  border-color: color-mix(in srgb, var(--record) 28%, var(--panel));
}
.input-toggle:enabled:hover,
.record-arm:hover:has(input:enabled) {
  color: var(--record);
  border-color: currentColor;
}
.timed :is(.record-arm, .input-toggle, .input-status) {
  font-size: 12px;
  gap: 4px;
  padding-bottom: 15px;
}
.timer {
  pointer-events: none;
  position: absolute;
  inset: auto 0 4px;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.readout {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
@container stand (max-width: 850px) {
  .recording-control {
    width: 62px;
  }
}
</style>
