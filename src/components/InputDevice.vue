<script setup lang="ts">
import InputScope from './InputScope.vue'
import type { Reading } from '../detector'
defineProps<{
  mic: boolean
  devices: MediaDeviceInfo[]
  device: string
  activeDevice: string
  reading: Reading | null
  preflight?: boolean
  locked?: boolean
}>()
const emit = defineEmits<{ switch: [id: string] }>()
</script>
<template>
  <div v-if="preflight || mic || devices.length" class="device-row" :class="{ preflight }">
    <label
      >{{ preflight ? '麦克风' : '检查输入' }}　<select
        aria-label="选择麦克风"
        :value="device"
        :disabled="locked"
        @change="emit('switch', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">系统默认</option>
        <option v-for="(d, i) in devices" :value="d.deviceId" :key="d.deviceId">
          {{ d.label || '输入 ' + (i + 1) }}
        </option>
      </select></label
    >
    <template v-if="mic || preflight"
      ><meter
        min="-80"
        max="0"
        :value="Math.max(-80, reading?.db ?? -80)"
        aria-label="输入电平"
      ></meter>
      <span v-if="!mic">开启后可检查电平</span>
      <template v-else>
        <span v-if="!preflight || !device" class="source" :title="activeDevice">{{
          activeDevice
        }}</span>
        <span class="level">{{ reading?.db ?? '—' }} dBFS</span>
        <span>
          {{
            !reading
              ? '等待输入'
              : reading.db > -2
                ? '电平过高'
                : reading.signal === 'quiet'
                  ? preflight
                    ? '输入太轻，请靠近麦克风'
                    : '声音太轻'
                  : reading.signal === 'voiced'
                    ? '单音清晰'
                    : reading.signal === 'reference'
                      ? '忽略试听'
                      : '等待稳定单音'
          }}</span
        >
      </template>
    </template>
    <InputScope v-if="mic && !locked" />
  </div>
</template>
<style scoped>
.device-row.preflight {
  gap: 6px 12px;
  margin: 2px 0;
  color: inherit;
}
.device-row.preflight label {
  border: 0;
  margin: 0;
  min-height: 32px;
}
.device-row.preflight select {
  max-width: 155px;
  padding: 4px 8px;
}
.device-row.preflight meter {
  width: 104px;
  height: 18px;
}
.device-row.preflight .source {
  max-width: 145px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.device-row.preflight .level {
  min-width: 68px;
}
.device-row:has(details[open]) {
  flex-wrap: wrap;
  height: auto;
  padding-bottom: 14px;
}
</style>
