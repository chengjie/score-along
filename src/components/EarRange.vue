<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { X } from '@lucide/vue'
import { label } from '../music'
import { earConfig, earKeys, earLabel, validEarConfig, type EarConfig } from '../learning/earTraining'
const props = defineProps<{ config: EarConfig }>()
const emit = defineEmits<{ apply: [config: EarConfig]; close: [] }>()
const defaultRange = earConfig(props.config.mode, props.config.level)
const draft = ref({
  ...props.config,
  octave: props.config.octave ?? 4,
  choices: [...props.config.choices],
})
const dialog = ref<HTMLDialogElement>()
onMounted(() => dialog.value?.showModal())
function toggle(value: number) {
  const choices = draft.value.choices
  draft.value.choices = choices.includes(value)
    ? choices.filter((v) => v !== value)
    : [...choices, value].sort((a, b) => a - b)
}
</script>
<template>
  <dialog
    ref="dialog"
    class="panel"
    aria-label="练耳范围"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <section>
      <div class="row">
        <h2>练耳范围</h2>
        <button aria-label="关闭练耳范围" @click="emit('close')"><X :size="17" /></button>
      </div>
      <div class="fields">
        <label v-if="config.mode === 'degree' && config.level < 5"
          >主音
          <select v-model.number="draft.tonic">
            <option v-for="v in earKeys" :key="v" :value="v">1 = {{ label(60 + v, false) }}</option>
          </select>
        </label>
        <label
          >基础音区
          <select v-model.number="draft.octave">
            <option v-for="oct in [3, 4, 5]" :key="oct" :value="oct">
              {{ ['低音', '中音', '高音'][oct - 3] }} · C{{ oct }}
            </option>
          </select>
        </label>
      </div>
      <div class="row">
        <h3>练习选项</h3>
        <button class="link" @click="draft.choices = [...defaultRange.choices]">全选</button>
      </div>
      <div class="pool">
        <button
          v-for="v in defaultRange.choices"
          :key="v"
          :aria-pressed="draft.choices.includes(v)"
          @click="toggle(v)"
        >
          {{ earLabel(config, v) }}
        </button>
      </div>
      <div class="row">
        <small>{{ draft.choices.length < 2 ? '至少选择两项' : '已答题目保留在历史中。' }}</small>
        <button class="primary" :disabled="!validEarConfig(draft)" @click="emit('apply', draft)">
          应用并开始新一轮
        </button>
      </div>
    </section>
  </dialog>
</template>
<style scoped>
dialog {
  color: var(--ink);
  width: min(440px, 95vw);
  padding: 0;
  margin: auto;
}
dialog::backdrop {
  background: #0b082566;
}
section {
  padding: 22px;
  display: grid;
  gap: 16px;
}
h3 {
  font-size: 14px;
}
.fields,
.pool,
label {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.fields {
  gap: 22px;
}
label {
  font-size: 13px;
  color: var(--muted);
}
select,
.pool button {
  background: var(--field);
  color: var(--ink);
  height: var(--control-height);
  min-width: 48px;
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
  padding: 0 10px;
}
.pool [aria-pressed='true'] {
  border-color: var(--green);
  background: var(--sea);
  color: var(--green);
  font-weight: 650;
}
</style>
