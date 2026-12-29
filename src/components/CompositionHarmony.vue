<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Trash2, Volume2, Square } from '@lucide/vue'
import { harmonyCandidate, harmonyKinds, harmonyRoots } from '../learning/compositionHarmony'
import type { Step } from '../learning/score'

const props = defineProps<{
  step: Step
  index: number
  position: string
  tonic: number
  enabled: boolean
  previewing: boolean
  error: string
}>()
const emit = defineEmits<{
  close: []
  confirm: [symbol: string | undefined, enabled: boolean]
  listen: [midis: readonly number[]]
  stop: []
}>()
const dialog = ref<HTMLDialogElement>()
const original = props.step.harmony
const existing = harmonyCandidate(original)
const supported = !original || !!existing
const roots = harmonyRoots(props.step.fifths)
if (existing) roots[existing.midis[0] % 12] = existing.root
const root = ref(existing?.root ?? roots[(props.step.midi ?? props.tonic) % 12])
const suffix = ref(existing?.suffix ?? '')
const chord = computed(() => harmonyCandidate(root.value + suffix.value)!)
const enabled = ref(props.enabled)
watch([root, suffix], () => emit('stop'))

// Place the picker beside its onset, leaving the selected pitch and time visible.
function positionPicker() {
  const el = dialog.value
  if (!el) return
  const control = el.closest('.composer')?.querySelector('[data-harmony="' + props.index + '"]')
  const box = control?.getBoundingClientRect()
  if (!box) return
  const { offsetWidth: w, offsetHeight: h } = el
  const space = 14
  const right = box.right + space
  const left = box.left - w - space
  const nextTo = right + w <= innerWidth - space || left >= space
  const x =
    right + w <= innerWidth - space ? right : left >= space ? left : box.left + (box.width - w) / 2
  const y = nextTo ? box.top - 12 : box.bottom + space
  el.style.left = Math.max(space, Math.min(innerWidth - w - space, x)) + 'px'
  el.style.top = Math.max(space, Math.min(innerHeight - h - space, y)) + 'px'
  el.style.margin = '0'
}
const observer = new ResizeObserver(positionPicker)
onMounted(() => {
  dialog.value!.showModal()
  positionPicker()
  observer.observe(dialog.value!)
  window.addEventListener('resize', positionPicker)
})
onBeforeUnmount(() => {
  observer.disconnect()
  window.removeEventListener('resize', positionPicker)
  dialog.value?.close()
})
</script>

<template>
  <dialog
    class="harmony-picker"
    ref="dialog"
    aria-labelledby="harmony-title"
    @cancel.prevent="emit('close')"
    @click.self="emit('close')"
  >
    <form @submit.prevent="supported && emit('confirm', chord.name, enabled)">
      <div class="head">
        <h2 id="harmony-title">{{ original ? tr('composer.editChord') : tr('composer.addChord') }}</h2>
        <span>{{ position }}</span>
      </div>
      <template v-if="supported">
        <div class="choices">
          <label
            >{{ tr('compositionHarmony.root')
            }}<select v-model="root" :aria-label="tr('compositionHarmony.chordRoot')" autofocus>
              <option v-for="r in roots" :key="r" :value="r">{{ r }}</option>
            </select></label
          >
          <label
            >{{ tr('compositionHarmony.type')
            }}<select v-model="suffix" :aria-label="tr('compositionHarmony.chordType')">
              <option v-for="k in harmonyKinds" :key="k.suffix" :value="k.suffix">
                {{ tr('compositionHarmony.chord', { v0: uiLabel(k.label) }) }}
              </option>
            </select></label
          >
        </div>
        <div class="candidate">
          <output aria-live="polite"
            ><b>{{ chord.name }}</b><span>{{ chord.tones.join(' · ') }}</span></output
          >
          <button
            type="button"
            class="listen"
            :aria-pressed="previewing"
            @click="previewing ? emit('stop') : emit('listen', chord.midis)"
          >
            <component :is="previewing ? Square : Volume2" :size="16" />{{
              previewing ? tr('composer.stopPreview') : tr('compositionHarmony.previewChord')
            }}
          </button>
        </div>
        <button
          class="switch-harmony"
          type="button"
          role="switch"
          :aria-checked="enabled"
          @click="enabled = !enabled"
        >
          <i aria-hidden="true"></i>{{ tr('composer.playHarmonyWithTheScore') }}
        </button>
        <p v-if="step.chord?.length">{{ tr('compositionHarmony.thisNoteAlreadyHasExtraTones') }}</p>
      </template>
      <p v-else class="preserve">
        <strong>{{ original }}</strong>
        {{ tr('compositionHarmony.keepThisChordAuditioningIsUnavailable') }}
      </p>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button
          v-if="original"
          class="remove"
          type="button"
          @click="emit('confirm', undefined, props.enabled)"
        >
          <Trash2 :size="14" />{{ tr('compositionHarmony.removeChord') }}
        </button>
        <button type="button" class="cancel" @click="emit('close')">{{ tr('common.cancel') }}</button>
        <button v-if="supported" class="confirm" type="submit">
          {{ original ? tr('compositionHarmony.replaceChord') : tr('compositionHarmony.addToScore') }}
        </button>
      </div>
    </form>
  </dialog>
</template>
<style scoped>
.harmony-picker {
  position: fixed;
  width: min(426px, calc(100vw - 28px));
  max-height: calc(100vh - 28px);
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  color: var(--ink);
  box-shadow:
    0 14px 42px #08051440,
    0 3px 8px #08051426;
  font-size: 14px;
  white-space: normal;
}
.harmony-picker::backdrop {
  background: transparent;
}
form {
  padding: 19px 21px 16px;
}
.head,
.choices label,
.candidate,
.actions,
output {
  display: flex;
  align-items: center;
  gap: 12px;
}
.head,
.candidate {
  justify-content: space-between;
}
.head span,
p {
  color: var(--muted);
  font-size: 13px;
}
h2 {
  font-size: 18px;
  line-height: 1.4;
}
.choices {
  display: grid;
  grid-template-columns: 2fr 3fr;
  gap: 12px;
  margin: 16px 0 12px;
}
.choices label,
.listen,
.cancel {
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--surface);
  min-height: 35px;
  padding: 0 11px;
}
.choices label {
  color: var(--muted);
  font-size: 13px;
}
.choices select {
  flex: 1;
  min-width: 0;
  color: var(--ink);
  background: transparent;
  font-size: 14px;
  font-weight: 580;
}
.candidate {
  min-height: 54px;
}
output {
  gap: 14px;
  flex-wrap: wrap;
}
output b,
.preserve strong {
  font-size: 28px;
  font-weight: 700;
  color: var(--green);
  letter-spacing: -0.5px;
}
output span {
  font-weight: 600;
  font-size: 15px;
}
button {
  gap: 6px;
  white-space: nowrap;
  font-size: 13px;
}
button:hover {
  color: var(--green);
}
.listen[aria-pressed='true'] {
  color: var(--green);
  background: var(--sea);
}
.switch-harmony {
  gap: 10px;
  min-height: 34px;
}
.switch-harmony i {
  display: flex;
  align-items: center;
  width: 32px;
  height: 19px;
  border-radius: 14px;
  background: var(--muted);
  padding: 3px;
}
.switch-harmony i:after {
  content: '';
  display: block;
  width: 13px;
  height: 13px;
  background: white;
  border-radius: 50%;
  box-shadow: 0 1px 2px #0002;
}
.switch-harmony[aria-checked='true'] i {
  background: var(--accent);
  justify-content: flex-end;
}
p {
  margin-top: 9px;
  line-height: 1.55;
}
.actions {
  margin-top: 12px;
  padding-top: 15px;
  border-top: 1px solid var(--line);
  justify-content: flex-end;
}
.remove {
  color: var(--muted);
  margin-right: auto;
}
.cancel,
.confirm {
  min-height: 34px;
  padding: 0 16px;
  border-radius: 8px;
  font-weight: 600;
}
.confirm {
  background: var(--accent);
  color: var(--metro-on);
}
.confirm:hover {
  color: var(--metro-on);
  filter: brightness(1.08);
}
</style>
