<script setup lang="ts">
import { tr } from '../i18n'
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
      >{{ preflight ? tr('inputDevice.microphone') : tr('inputDevice.checkInput') }}　<select
        :aria-label="tr('inputDevice.chooseMicrophone')"
        :value="device"
        :disabled="locked"
        @change="emit('switch', ($event.target as HTMLSelectElement).value)"
      >
        <option value="">{{ tr('inputDevice.systemDefault') }}</option>
        <option v-for="(d, i) in devices" :value="d.deviceId" :key="d.deviceId">
          {{ d.label || tr('inputDevice.input') + (i + 1) }}
        </option>
      </select></label
    >
    <template v-if="mic || preflight"
      ><meter
        min="-80"
        max="0"
        :value="Math.max(-80, reading?.db ?? -80)"
        :aria-label="tr('inputDevice.inputLevel')"
      ></meter>
      <span v-if="!mic">{{ tr('inputDevice.enableToCheckLevels') }}</span>
      <template v-else>
        <span v-if="!preflight || !device" class="source" :title="activeDevice">{{
          activeDevice
        }}</span>
        <span class="level">{{ reading?.db ?? '—' }} dBFS</span>
        <span>
          {{
            !reading
              ? tr('inputDevice.waitingForInput')
              : reading.db > -2
                ? tr('inputDevice.levelTooHigh')
                : reading.signal === 'quiet'
                  ? preflight
                    ? tr('inputDevice.tooQuietMoveCloserToThe')
                    : tr('inputDevice.tooQuiet')
                  : reading.signal === 'voiced'
                    ? tr('inputDevice.clearSingleNote')
                    : reading.signal === 'reference'
                      ? tr('inputDevice.ignorePreview')
                      : tr('inputDevice.waitingForASteadyNote')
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
