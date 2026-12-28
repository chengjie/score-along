<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Copy, X } from '@lucide/vue'
import type { Composition } from '../learning/composition'
import { copyComposition } from '../learning/compositionSource'
import type { ScoreSpan } from '../learning/useScoreSelection'
import { signature } from '../learning/notation'
import type { Sheet } from '../learning/scoreFiles'

const props = defineProps<{
  sheet: Sheet
  selection?: ScoreSpan
  practice: boolean
  editError?: string
}>()
const emit = defineEmits<{
  close: []
  edit: []
  create: [fresh: boolean, draft?: Composition]
}>()
const dialog = ref<HTMLDialogElement>()
const { steps } = props.sheet
const selection = props.selection
let plan: ReturnType<typeof copyComposition> | undefined
let error = props.editError
if (!error) {
  try {
    plan = copyComposition(props.sheet, selection)
  } catch (e) {
    error = e instanceof Error ? e.message : '这段曲谱暂时无法复制。'
  }
}
const name = ref(plan?.draft.name ?? '')
function create() {
  if (!plan) return
  emit('create', true, { ...plan.draft, name: name.value.trim() || plan.draft.name })
}
function bars({ left, right }: ScoreSpan) {
  const from = steps[left].bar
  const to = steps[right].bar
  return '第 ' + from + (from === to ? '' : '–' + to) + ' 小节'
}
const expanded = plan && selection && (plan.left !== selection.left || plan.right !== selection.right)
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog
    class="compose-source"
    ref="dialog"
    aria-labelledby="source-title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <form @submit.prevent="create">
      <div class="row">
        <h2 id="source-title">
          {{ editError ? '暂时无法编辑这份曲谱' : selection ? '用选段创作' : '用副本创作' }}
        </h2>
        <button type="button" aria-label="关闭" @click="emit('close')"><X :size="18" /></button>
      </div>
      <div class="copy-range">
        <strong>{{ sheet.name }}</strong>
        <template v-if="plan">
          <span
            >{{ bars(plan) }} · 主旋律 · 1={{ signature[(steps[plan.left].fifths ?? 0) + 7] }} ·
            {{ steps[plan.left].beats ?? 4 }}/{{ 4 / steps[plan.left].unit }} ·
            {{ sheet.bpm }} BPM</span
          >
          <template v-if="expanded && selection">
            <div class="extent" aria-label="复制范围">
              <span v-if="plan.left < selection.left"
                >补入前 {{ selection.left - plan.left }} 个音</span
              >
              <b>已选 {{ selection.right - selection.left + 1 }} 个音</b>
              <span v-if="plan.right > selection.right"
                >补入后 {{ plan.right - selection.right }} 个音</span
              >
            </div>
            <span>为保留完整小节和连音，将扩展至{{ bars(plan) }}。原选段保持不变。</span>
          </template>
        </template>
        <p v-if="error" role="alert">{{ error }}</p>
      </div>
      <template v-if="plan">
        <label>副本曲名<input v-model="name" maxlength="90" :placeholder="plan.draft.name" /></label>
        <p v-if="selection">复制选段主旋律和谱面标记。其他声部、伴奏、书签、评分和录音保留在原曲。</p>
        <p v-else>复制整首主旋律、谱面标记和附加声部。书签、评分和录音保留在原曲。</p>
      </template>
      <div class="row actions">
        <button type="button" class="link" @click="emit('create', true)">新建空白谱</button>
        <button v-if="practice" type="button" class="link" @click="emit('create', false)">
          继续最近草稿
        </button>
        <button type="button" class="cancel" @click="emit('close')">取消</button>
        <button v-if="plan" class="primary" type="submit"><Copy :size="15" />新建副本</button>
        <button v-else class="primary" type="button" @click="emit('edit')">返回原谱</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped>
.compose-source {
  margin: auto;
  width: min(492px, 92vw);
  max-height: 86vh;
  padding: 0;
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 16px;
  box-shadow: 0 18px 48px #07061555;
  font-size: 14px;
}
.compose-source::backdrop {
  background: rgb(6 7 15 / 0.6);
}
form {
  padding: 22px;
  display: grid;
  gap: 16px;
}
.row,
label {
  display: flex;
  gap: 12px;
  align-items: center;
}
h2 {
  margin-right: auto;
  font-size: 18px;
}
.copy-range {
  display: grid;
  gap: 6px;
  background: var(--surface);
  border-radius: 10px;
  padding: 14px;
  overflow-wrap: anywhere;
}
.copy-range span,
p {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--muted);
}
.extent {
  margin-block: 5px;
  display: flex;
  gap: 2px;
  text-align: center;
  font-size: 13px;
  border-radius: 6px;
  overflow: hidden;
}
.extent > * {
  flex: 1;
  padding: 6px 2px;
  background: var(--sea);
  line-height: 1.6;
}
.extent b {
  background: var(--accent);
  color: var(--on-primary);
}
.compose-source form label {
  margin: 0;
  min-height: 0;
  border: 0;
  padding: 0;
}
label input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  color: inherit;
  font: inherit;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--line);
}
.cancel {
  margin-left: auto;
}
.actions button {
  font-size: 13px;
  white-space: nowrap;
}
</style>
