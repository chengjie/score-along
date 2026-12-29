<script setup lang="ts">
import { tr } from '../i18n'
import { AudioLines, CircleCheck, Lightbulb, ScanLine } from '@lucide/vue'
import type { Commentary } from '../learning/critique'
defineProps<{ commentary: Commentary }>()
</script>

<template>
  <div class="commentary" role="group" :aria-label="tr('performanceComment.performanceFeedback')">
    <div class="focus-line">
      <component :is="commentary.check ? ScanLine : AudioLines" :size="18" aria-hidden="true" />
      <b>{{ commentary.title }}</b>
    </div>
    <p>{{ commentary.observation }}</p>
    <p v-if="commentary.strength" class="strength">
      <CircleCheck :size="16" aria-hidden="true" />{{ commentary.strength }}
    </p>
    <p class="suggestion"><Lightbulb :size="16" aria-hidden="true" />{{ commentary.suggestion }}</p>
    <slot />
  </div>
</template>

<style scoped>
.commentary {
  display: grid;
  min-width: 0;
  gap: 8px;
  border: 1px solid var(--line);
  background: linear-gradient(115deg, var(--sea), var(--surface));
  border-radius: 12px;
  padding: 14px 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--ink);
}
.focus-line,
.commentary .strength,
.commentary .suggestion {
  display: flex;
  align-items: flex-start;
  gap: 7px;
}
.focus-line {
  font-size: 15px;
  line-height: 1.45;
  color: var(--green);
}
.commentary svg {
  flex: none;
  margin-top: 2px;
}
.commentary p {
  font-size: 14px;
  line-height: 1.55;
  margin: 0;
  color: inherit;
}
.commentary .strength {
  color: #1b6b56;
}
:root[data-theme='night'] .commentary .strength {
  color: #97e7cd;
}
.commentary .suggestion svg {
  color: var(--green);
}
</style>
