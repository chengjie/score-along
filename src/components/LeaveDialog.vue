<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
defineProps<{ warning: string; discardLabel?: string; title?: string; alternative?: string }>()
defineEmits<{ stay: []; discard: []; alternative: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <dialog
    ref="dialog"
    class="panel leave"
    aria-labelledby="leave-title"
    aria-describedby="leave-info"
    @cancel.prevent="$emit('stay')"
  >
    <h2 id="leave-title">{{ title || '有未保存的内容' }}</h2>
    <p id="leave-info">{{ warning }}</p>
    <div class="tools">
      <button class="primary" autofocus @click="$emit('stay')">
        {{ title ? '取消' : '留在此页' }}
      </button>
      <button v-if="alternative" @click="$emit('alternative')">{{ alternative }}</button>
      <button @click="$emit('discard')">{{ discardLabel || '放弃并离开' }}</button>
    </div>
  </dialog>
</template>
<style scoped>
dialog.leave {
  width: min(400px, 90vw);
  margin: auto;
  padding: 25px;
  color: inherit;
  background: var(--panel, Canvas);
}
.leave::backdrop {
  background: rgb(6 7 15 / 0.65);
  backdrop-filter: blur(5px);
}
.leave .tools {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
}
.leave .tools button:last-child {
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-radius: 20px;
}
.leave p {
  line-height: 1.65;
  margin: 12px 0 20px;
}
</style>
