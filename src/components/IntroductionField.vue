<script setup lang="ts">
import { tr } from '../i18n'
import { ref } from 'vue'
import { RotateCcw } from '@lucide/vue'
import { introductionLimit } from '../learning/scoreFiles'
import { customIntroduction } from '../learning/scoreIntroduction'

defineProps<{ fallback: string; disabled?: boolean; compact?: boolean }>()
const text = defineModel<string>({ required: true })
const input = ref<HTMLTextAreaElement>()
defineExpose({ select: () => input.value?.select() })
</script>

<template>
  <div class="introduction-field">
    <div>
      <b>{{ tr('introductionField.scoreDescription') }}</b>
      <button type="button" :disabled="disabled || text === fallback" @click="text = fallback">
        <RotateCcw :size="13" />{{ tr('introductionField.restoreDefault') }}
      </button>
    </div>
    <textarea
      ref="input"
      v-model="text"
      :aria-label="tr('introductionField.scoreDescription')"
      :rows="compact ? 3 : 6"
      :disabled="disabled"
      :maxlength="introductionLimit"
      :placeholder="tr('introductionField.addBackgroundPlayingTipsOrPractice')"
    ></textarea>
    <div class="note">
      <span>{{
        customIntroduction(text, fallback)
          ? tr('introductionField.customDescription')
          : text
            ? tr('introductionField.defaultDescription')
            : tr('introductionField.leaveBlankForTheDefaultDescription')
      }}</span>
      <span>{{ text.length }} / {{ introductionLimit }}</span>
    </div>
  </div>
</template>

<style scoped>
.introduction-field {
  display: grid;
  gap: 6px;
  margin-top: 14px;
  text-align: left;
}
.introduction-field > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
b {
  font-size: 14px;
  font-weight: 550;
}
button {
  color: var(--green);
  gap: 4px;
  font-size: 12px;
  min-height: 24px;
  border-radius: 5px;
}
button:enabled:hover {
  text-decoration: underline;
}
textarea {
  width: 100%;
  min-width: 0;
  font: inherit;
  font-size: 14px;
  line-height: 1.65;
  padding: 10px 12px;
  resize: vertical;
  min-height: 80px;
  max-height: 36vh;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
.note {
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
</style>
