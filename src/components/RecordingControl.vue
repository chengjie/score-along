<script setup lang="ts">
import { tr } from '../i18n'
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
const label = computed(() =>
  props.idle
    ? (props.label ?? tr('recordingControl.recordThisSession'))
    : tr('recordingControl.recordOnResume'),
)
const action = computed(() => {
  if (props.recording.joining) return tr('app.cancelConnection')
  if (!props.recording.active) return tr('recordingControl.startRecording')
  return props.recording.paused
    ? tr('recordingControl.resumeRecording')
    : tr('recordingControl.pauseRecording')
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
  if (props.recording.capped) return tr('recordingControl.label10MinuteLimitReached')
  if (props.judging && !props.recording.active)
    return props.armed ? tr('recordingControl.connectingMic') : tr('recordingControl.scoringOnly')
  if (props.recording.pending || props.recording.joining) return tr('recordingControl.connectingMic')
  if (!props.recording.active) return tr('recordingControl.notRecorded')
  if (props.recording.paused || !(props.playing || props.judging))
    return tr('recordingControl.recordingPaused')
  return props.countingIn ? tr('recordingControl.countInExcluded') : tr('recorder.recording')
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
  if (props.disabled) return tr('recordingControl.recordingUnavailable')
  if (!props.idle) return label.value + ' · ' + status.value
  if (props.scoring) return tr('recordingControl.recordWhileScoringThenClickNotes')
  return checked.value
    ? tr('recordingControl.recordWhilePracticingHeadphonesRecommendedSave')
    : tr('recordingControl.selectToRecordFromTheStart')
})
</script>

<template>
  <div
    class="recording-control"
    role="group"
    :aria-label="tr('recordingControl.practiceRecording')"
    :class="{ live, timed }"
  >
    <label v-if="canArm" class="record-arm" :class="{ selected: checked }" :title="title">
      <input
        type="checkbox"
        :aria-label="label"
        :disabled="disabled"
        :checked="checked"
        @change="$emit('toggle')"
      />
      <span class="dot"></span
      >{{
        idle
          ? checked
            ? tr('recordingControl.armed')
            : tr('scoreTransport.record')
          : checked
            ? tr('recordingControl.resume')
            : tr('recordingControl.off')
      }}
    </label>
    <button
      v-else-if="!judging && !recording.pending"
      type="button"
      class="input-toggle"
      :aria-label="action"
      aria-keyshortcuts="R"
      :disabled="disabled"
      :title="action + tr('recordingControl.rPracticeContinues') + status"
      @click="$emit('toggle')"
    >
      <template v-if="recording.joining"><Square :size="13" />{{ tr('common.cancel') }}</template>
      <template v-else-if="recording.capped">{{ tr('recordingControl.limitReached') }}</template>
      <template v-else-if="recording.active && !recording.paused">
        <Pause :size="12" fill="currentColor" />{{
          countingIn ? tr('countInSpotlight.ready') : tr('recorder.recording')
        }}
      </template>
      <template v-else-if="recording.active"
        ><Play :size="12" />{{ tr('recordingControl.resume') }}</template
      >
      <template v-else><span class="dot"></span>{{ tr('scoreTransport.record') }}</template>
    </button>
    <span v-else class="input-status" :title="status">
      {{
        recording.capped
          ? tr('recordingControl.limitReached')
          : live
            ? tr('recorder.recording')
            : timed
              ? tr('countInSpotlight.ready')
              : recording.pending || armed
                ? tr('recorder.connecting')
                : tr('recordingControl.scoringOnly')
      }}
    </span>
    <span v-if="!idle || judging" class="readout" role="status">{{ status }}</span>
    <span v-if="timed" class="timer" role="timer" :aria-label="tr('recordingControl.recordedTime')">{{
      timer
    }}</span>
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
@container stand (max-width: 905px) {
  .recording-control {
    width: 62px;
  }
}
</style>
