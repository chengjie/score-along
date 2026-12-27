<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps<{
  label: string
  title?: string
  disabled?: boolean
  below?: boolean
  persistent?: boolean
}>()
const opened = ref(false)
const anchor = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()

function outside(e: Event) {
  if (!anchor.value?.contains(e.target as Node)) opened.value = false
}
function escape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !opened.value) return
  e.preventDefault()
  opened.value = false
  trigger.value?.focus({ preventScroll: true })
}
function cleanup() {
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside, true)
  document.removeEventListener('keydown', escape, true)
}
watch(opened, (open) => {
  if (!open) return cleanup()
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside, true)
  document.addEventListener('keydown', escape, true)
})
watch(
  () => props.disabled,
  () => (opened.value = false),
)
onBeforeUnmount(cleanup)
</script>

<template>
  <div class="anchor" ref="anchor">
    <button
      ref="trigger"
      class="trigger"
      :aria-label="label"
      :aria-expanded="opened"
      :title="title || label"
      :disabled="disabled"
      @click="opened = !opened"
    >
      <slot name="button" />
    </button>
    <div
      class="choices"
      :class="{ below }"
      role="group"
      :aria-label="label"
      v-if="opened"
      @click="!persistent && (opened = false)"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.anchor {
  position: relative;
  min-width: 0;
}
.trigger {
  width: 100%;
  height: 100%;
  gap: 4px;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  padding: 0 5px;
  border-radius: 7px;
  background: transparent;
  white-space: nowrap;
  color: inherit;
}
.trigger[aria-expanded='true'],
.trigger:hover:enabled {
  color: var(--green);
  background: var(--sea);
}
.choices {
  position: absolute;
  z-index: 16;
  bottom: calc(100% + 8px);
  right: 0;
  width: max-content;
  min-width: 154px;
  display: grid;
  gap: 3px;
  padding: 6px;
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 8px 30px #15182f26;
  background: var(--panel);
  color: var(--ink);
  font-size: 13px;
  text-align: left;
}
.choices.below {
  bottom: auto;
  top: calc(100% + 8px);
}
.choices :slotted(button) {
  justify-content: flex-start;
  padding: 8px 10px;
  gap: 8px;
  background: transparent;
  color: var(--ink);
  border-radius: 6px;
  font-size: 13px;
}
.choices :slotted(button:hover:enabled) {
  background: var(--sea);
  color: var(--green);
}
</style>
