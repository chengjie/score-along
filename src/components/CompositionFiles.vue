<script setup lang="ts">
import { computed, ref, shallowRef, nextTick } from 'vue'
import { Plus, Trash2, X } from '@lucide/vue'
import { CompositionConflict, type Composition } from '../learning/composition'
import { ReviewWarning, type useComposition } from '../learning/useComposition'
import type { Sheet } from '../learning/scoreFiles'
import type { ScoreInstrument } from '../learning/scoreGuide'
import { playable } from '../learning/compositionInstruments'
import { harmonicaOffset } from '../learning/notation'
import { customIntroduction, defaultIntroduction } from '../learning/scoreIntroduction'
import IntroductionField from './IntroductionField.vue'

const props = defineProps<{
  editor: ReturnType<typeof useComposition>
  topD: boolean
  fromPractice?: boolean
}>()
const emit = defineEmits<{
  practice: [sheet: Sheet, instrument: ScoreInstrument]
  saved: [sheet: Sheet]
  return: []
  opened: []
  locate: [index: number]
  recover: [run: () => void]
  focus: []
}>()
const { draft, saving, failed, canSave } = props.editor
const dialog = ref<HTMLDialogElement>()
const title = ref<HTMLInputElement>()
const mode = ref<'drafts' | 'save' | 'delete' | 'introduction'>('drafts')
const introductionField = ref<InstanceType<typeof IntroductionField>>()
const introduction = ref('')
const fallback = ref('')
const drafts = shallowRef<Composition[]>([])
const removing = shallowRef<Composition>()
const name = ref(''),
  category = ref(''),
  error = ref('')
const practice = ref(false),
  copy = ref(false)
const instrument = ref<ScoreInstrument>('piano')
const harmonicaShift = computed(() => harmonicaOffset(instrument.value, props.editor.tonicOctave.value))
const warning = ref<'conflict' | 'review' | ''>('')
const outside = computed(() =>
  instrument.value === 'harmonica'
    ? draft.value.music.notes.findIndex(
        (n) =>
          n.midi !== null &&
          !playable(n.midi + harmonicaShift.value, 'harmonica', undefined, props.topD),
      )
    : -1,
)

async function prepareIntroduction() {
  await props.editor.refreshIntroduction()
  const d = draft.value
  fallback.value = defaultIntroduction({
    id: copy.value ? '' : (d.sheetId ?? d.id),
    steps: props.editor.plan.value.steps,
  })
  introduction.value = d.introduction || fallback.value
}
async function introduce() {
  if (saving.value) return
  copy.value = false
  warning.value = ''
  error.value = ''
  await prepareIntroduction()
  mode.value = 'introduction'
  await nextTick()
  dialog.value?.showModal()
  introductionField.value?.select()
}
function applyIntroduction() {
  if (!props.editor.setIntroduction(customIntroduction(introduction.value, fallback.value))) return
  dialog.value?.close()
  emit('focus')
}
function browse() {
  if (saving.value) return
  drafts.value = props.editor.listDrafts()
  mode.value = 'drafts'
  error.value = ''
  dialog.value?.showModal()
}
function open(d?: Composition) {
  if (saving.value) return
  dialog.value?.close()
  const run = () => {
    if (d?.id !== draft.value.id) props.editor.open(d)
    emit('opened')
  }
  if (failed.value) emit('recover', run)
  else run()
}
function remove() {
  if (!removing.value) return
  props.editor.remove(removing.value.id)
  browse()
  if (drafts.value.some((d) => d.id === removing.value?.id)) error.value = '未能删除草稿。'
}
function fork() {
  const previous = fallback.value
  copy.value = true
  fallback.value = defaultIntroduction({ id: '', steps: props.editor.plan.value.steps })
  if (introduction.value === previous) introduction.value = fallback.value
  warning.value = ''
  error.value = ''
  void nextTick(() => title.value?.select())
}
async function submit(quick = false) {
  if (saving.value || warning.value === 'conflict') return
  const text = customIntroduction(introduction.value, fallback.value)
  if (!quick && !copy.value && !props.editor.setIntroduction(text)) return
  const reviewed = warning.value === 'review'
  warning.value = ''
  error.value = ''
  try {
    const result = await props.editor.save(
      name.value,
      category.value,
      copy.value,
      practice.value ? instrument.value : undefined,
      reviewed,
      copy.value ? text : undefined,
    )
    if (!result) return
    dialog.value?.close()
    emit('focus')
    emit('saved', result)
    if (failed.value) return
    if (props.fromPractice) {
      if (practice.value || copy.value) emit('return')
    } else if (practice.value) emit('practice', result, instrument.value)
  } catch (e) {
    if (e instanceof CompositionConflict) warning.value = 'conflict'
    else if (e instanceof ReviewWarning) warning.value = 'review'
    error.value =
      warning.value && e instanceof Error
        ? e.message
        : '未能存入曲库，草稿仍在。请检查本机存储空间后重试。'
  }
}
async function save(openPractice: boolean, asCopy: boolean, choose = false) {
  if (saving.value || !canSave.value) return
  warning.value = ''
  practice.value = openPractice
  copy.value = asCopy
  instrument.value = draft.value.practice ?? draft.value.instrument ?? 'piano'
  name.value = asCopy ? (draft.value.name + ' · 副本').slice(0, 90) : draft.value.name
  category.value = draft.value.category
  mode.value = 'save'
  error.value = ''
  if (
    (props.fromPractice || draft.value.savedAt) &&
    !asCopy &&
    (props.fromPractice || !openPractice || (!choose && draft.value.practice && outside.value < 0))
  ) {
    await submit(true)
    if (!error.value) return
  }
  await prepareIntroduction()
  dialog.value?.showModal()
  await nextTick()
  if (!warning.value) title.value?.select()
}
defineExpose({ browse, save, introduce })
</script>

<template>
  <dialog
    ref="dialog"
    class="composition-files"
    aria-labelledby="composition-files-title"
    @cancel.prevent="!saving && dialog?.close()"
  >
    <div class="row">
      <h2 v-if="mode === 'introduction'" id="composition-files-title">编辑介绍</h2>
      <h2 v-else id="composition-files-title">
        {{
          mode === 'drafts'
            ? '我的草稿'
            : mode === 'delete'
              ? '删除草稿'
              : copy
                ? '另存副本'
                : practice
                  ? fromPractice
                    ? '保存并返回练习'
                    : '练习'
                  : '保存曲谱'
        }}
      </h2>
      <button aria-label="关闭" :disabled="saving" @click="dialog?.close()"><X :size="17" /></button>
    </div>
    <template v-if="mode === 'drafts'">
      <p>草稿仅保存在本机。需要随曲库备份，请先存入曲库。</p>
      <p v-if="editor.legacyWarning.value" role="alert">{{ editor.legacyWarning.value }}</p>
      <div class="row">
        <button class="primary" @click="open()"><Plus :size="16" />新建曲谱</button>
        <button :disabled="!canSave || failed" @click="save(false, true)">另存副本</button>
      </div>
      <button v-if="canSave" class="practice-choice" @click="save(true, false, true)">
        选择练习对象并保存
      </button>
      <ul>
        <li v-for="d in drafts" :key="d.id">
          <button class="draft" @click="open(d)">
            <b>{{ d.name || '未命名' }}</b>
            <small
              >{{ d.id === draft.id ? '当前 · ' : '' }}{{ d.legacy ? '旧版编辑草稿 · ' : ''
              }}{{ d.savedAt ? '已关联曲库 · ' : '' }}{{ d.raw ? '有待插入简谱 · ' : ''
              }}{{ d.music.notes.length }} 个音符 · {{ new Date(d.modified).toLocaleString() }}</small
            >
          </button>
          <button
            class="trash"
            :aria-label="'删除草稿 ' + d.name"
            :disabled="failed"
            @click="
              removing = d;
              mode = 'delete'
            "
          >
            <Trash2 :size="16" />
          </button>
        </li>
      </ul>
      <p v-if="!drafts.length">写下第一个音后，草稿将自动保存在这里。</p>
      <p v-if="failed" role="alert">草稿未保存，内容仍在。切换前可以重试或导出。</p>
    </template>
    <template v-else-if="mode === 'delete'">
      <p>确定删除「{{ removing?.name || '未命名' }}」的本机草稿？已存入曲库的作品会保留。</p>
      <div class="buttons">
        <button @click="browse">取消</button><button class="primary" @click="remove">删除草稿</button>
      </div>
    </template>
    <form v-else-if="mode === 'introduction'" @submit.prevent="applyIntroduction">
      <IntroductionField ref="introductionField" v-model="introduction" :fallback="fallback" />
      <p>点「完成」写入草稿，保存曲谱后同步到「我的曲谱」。</p>
      <div class="buttons">
        <button type="button" @click="dialog?.close()">取消</button>
        <button class="primary">完成</button>
      </div>
    </form>
    <form v-else @submit.prevent="!warning && submit()">
      <p v-if="draft.savedAt && !copy && !warning">将更新原谱。想保留两个版本，可选择「另存副本」。</p>
      <label
        >曲名<input
          ref="title"
          v-model="name"
          :disabled="saving || warning === 'conflict'"
          maxlength="90"
          placeholder="我的练习谱"
      /></label>
      <label
        >分类<input
          v-model="category"
          :disabled="saving || warning === 'conflict'"
          maxlength="40"
          placeholder="原创"
      /></label>
      <IntroductionField
        v-model="introduction"
        :fallback="fallback"
        :disabled="saving || warning === 'conflict'"
        compact
      />
      <template v-if="practice && !fromPractice">
        <label
          >练习对象<select
            v-model="instrument"
            :disabled="saving || warning === 'conflict'"
            aria-label="创作练习对象"
          >
            <option value="piano">钢琴单音</option>
            <option value="guitar">吉他单音</option>
            <option value="harmonica">口琴</option>
            <option value="voice">人声</option>
          </select></label
        >
        <p v-if="outside >= 0 && warning !== 'conflict'">
          第 {{ outside + 1 }} 个音超出口琴音域。可以换乐器，或
          <button
            type="button"
            :disabled="saving"
            class="link"
            @click="
              dialog?.close();
              emit('locate', outside)
            "
          >
            查看位置</button
          >。
        </p>
        <p v-else>保留有效选段，进入练习时保持暂停。</p>
      </template>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="warning === 'conflict'" class="buttons">
        <button type="button" @click="dialog?.close()">回到草稿</button>
        <button type="button" class="primary" @click="fork">另存副本</button>
      </div>
      <div class="buttons" v-else>
        <button type="button" :disabled="saving" @click="dialog?.close()">取消</button>
        <template v-if="warning === 'review'">
          <button type="button" @click="fork">另存副本</button>
          <button type="button" class="primary" @click="submit()">确认更新原谱</button>
        </template>
        <button v-else class="primary" :disabled="saving">
          {{
            saving
              ? '正在保存…'
              : practice && !copy
                ? fromPractice
                  ? '保存并返回练习'
                  : outside >= 0
                    ? '仍然练习'
                    : '练习'
                : '保存'
          }}
        </button>
      </div>
    </form>
    <p v-if="mode !== 'save' && error" role="alert">{{ error }}</p>
  </dialog>
</template>

<style scoped>
.composition-files {
  white-space: normal;
  width: min(420px, 90vw);
  color: var(--ink);
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 16px;
  padding: 22px;
  box-shadow: 0 16px 55px #09061638;
  font-size: 14px;
}
.practice-choice {
  margin-top: 12px;
  color: var(--green);
}
select {
  margin-left: auto;
  font: inherit;
  color: inherit;
  background: var(--surface);
  border: 1px solid var(--line);
  padding: 7px;
  border-radius: 8px;
}
.composition-files::backdrop {
  background: #0807139c;
  backdrop-filter: blur(5px);
}
h2 {
  font-size: 18px;
}
.row button {
  min-height: 30px;
}
.buttons {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 20px;
  margin-top: 22px;
}
p {
  margin: 16px 0;
  color: var(--muted);
  line-height: 1.6;
  font-size: 13px;
  overflow-wrap: anywhere;
}
[role='alert'] {
  color: var(--green);
  font-weight: 600;
}
label {
  display: flex;
  gap: 18px;
  align-items: center;
  margin-top: 16px;
}
input {
  font: inherit;
  color: var(--ink);
  border: 1px solid var(--line);
  background: var(--surface);
  padding: 8px 12px;
  border-radius: 8px;
  flex: 1;
}
ul {
  list-style: none;
  padding: 0;
  margin: 12px 0 0;
  max-height: 42vh;
  overflow-y: auto;
}
li {
  display: flex;
  align-items: center;
  border-top: 1px solid var(--line);
}
.draft {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: 1fr;
  gap: 5px;
  text-align: left;
  padding: 12px 4px;
}
.draft b {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.trash {
  width: 36px;
  height: 36px;
  color: var(--muted);
}
button:not(.primary):hover {
  color: var(--green);
}
</style>
