<script setup lang="ts">
import { tr } from '../i18n'
import { TriangleAlert } from '@lucide/vue'
import { onMounted, onBeforeUnmount, ref } from 'vue'
defineProps<{ warning: string; discardLabel?: string; title?: string; alternative?: string }>()
defineEmits<{ stay: []; discard: []; alternative: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <Teleport to="body">
    <dialog
      ref="dialog"
      class="panel leave"
      aria-labelledby="leave-title"
      aria-describedby="leave-info"
      @cancel.prevent="$emit('stay')"
    >
      <h2 id="leave-title">
        <TriangleAlert :size="19" />{{ title || tr('leaveDialog.unsavedChanges') }}
      </h2>
      <p id="leave-info">{{ warning }}</p>
      <div class="leave-actions">
        <button class="primary" autofocus @click="$emit('stay')">
          {{ title ? tr('common.cancel') : tr('leaveDialog.stayHere') }}
        </button>
        <button v-if="alternative" @click="$emit('alternative')">{{ alternative }}</button>
        <button @click="$emit('discard')">
          {{ discardLabel || tr('leaveDialog.discardAndLeave') }}
        </button>
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
dialog.leave {
  width: min(410px, 90vw);
  margin: auto;
  padding: 22px;
  color: var(--ink);
  background: var(--panel);
  box-shadow: 0 22px 72px #07051c40;
}
.leave::backdrop {
  background: #0b082566;
  backdrop-filter: blur(5px);
}
.leave h2 svg,
.leave-actions button:last-child {
  color: var(--danger);
}
.leave p {
  line-height: 1.65;
  margin: 12px 0 20px;
  color: var(--muted);
  overflow-wrap: anywhere;
}
.leave-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  flex-wrap: wrap;
}
.leave-actions button:not(.primary) {
  height: var(--control-height);
  padding: 0 12px;
  font-size: 13px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.leave-actions button:not(.primary):hover {
  background: var(--hover);
}
.leave-actions button:last-child:hover {
  border-color: var(--danger);
  background: color-mix(in srgb, var(--danger) 8%, var(--panel));
}
</style>
