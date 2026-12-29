<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { Languages } from '@lucide/vue'
import FilePicker from './FilePicker.vue'
import { installLanguage, languages, locale, removeLanguage, switchLanguage, tr } from '../i18n'
import { builtIns, defaultPack, countMessages, readPack, type LanguagePack } from '../i18n/pack'

const busy = ref(false)
const status = ref('')
const pending = shallowRef<{ kind: 'replace' | 'remove' | 'restorePrompt'; pack: LanguagePack }>()
const total = countMessages(defaultPack)
const selected = computed(() => languages.value.find((p) => p.locale === locale.value) ?? defaultPack)
const original = computed(() => builtIns.get(locale.value))
const missing = computed(() => total - countMessages(selected.value))
function change(action: () => void, message: string) {
  try {
    action()
    status.value = message
    pending.value = undefined
  } catch {
    status.value = 'storage'
  }
}
function selectLanguage(event: Event) {
  const select = event.currentTarget as HTMLSelectElement
  change(() => switchLanguage(select.value), '')
  // If the preference could not be saved, keep the actual language selected.
  select.value = locale.value
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  status.value = ''
  pending.value = undefined
  busy.value = true
  try {
    const pack = await readPack(file)
    if (languages.value.some((p) => p.locale === pack.locale)) pending.value = { kind: 'replace', pack }
    else change(() => installLanguage(pack), 'installed')
  } catch (e) {
    status.value = e instanceof Error && ['file', 'slots'].includes(e.message) ? e.message : 'invalid'
  } finally {
    busy.value = false
  }
}
function confirm() {
  const action = pending.value
  if (!action) return
  if (action.kind === 'replace') change(() => installLanguage(action.pack), 'installed')
  else
    change(() => removeLanguage(action.pack.locale), action.kind === 'remove' ? 'removed' : 'restored')
}
</script>

<template>
  <section class="panel lesson languages" data-language-panel>
    <h2><Languages :size="18" />{{ tr('language.heading') }}</h2>
    <div class="actions">
      <label>
        {{ tr('language.display') }}
        <select :value="locale" :disabled="busy" @change="selectLanguage">
          <option v-for="pack of languages" :key="pack.locale" :value="pack.locale" :lang="pack.locale">
            {{ pack.name }}
          </option>
        </select>
      </label>
      <FilePicker :label="tr('language.importPack')" accept=".json" :disabled="busy" @change="choose" />
    </div>
    <div class="actions details">
      <span
        >{{ selected.locale }} ·
        {{ selected === original ? tr('language.builtIn') : 'v' + selected.version }}</span
      >
      <small v-if="missing">{{
        tr(original ? 'language.partialBuiltIn' : 'language.partial', { count: missing })
      }}</small>
      <button
        v-if="selected !== original"
        class="link"
        :disabled="busy"
        @click="
          pending = { kind: original ? 'restorePrompt' : 'remove', pack: selected };
          status = ''
        "
      >
        {{ tr(original ? 'language.restore' : 'language.deletePack') }}
      </button>
    </div>
    <div v-if="pending" class="actions">
      <span>{{
        tr('language.' + pending.kind, {
          name: pending.pack.name,
          locale: pending.pack.locale,
          version: pending.pack.version,
        })
      }}</span>
      <button class="link" @click="pending = undefined">{{ tr('language.cancel') }}</button>
      <button class="primary" @click="confirm">{{ tr('language.confirm') }}</button>
    </div>
    <p role="status">{{ status ? tr('language.' + status) : '' }}</p>
  </section>
</template>

<style scoped>
.actions,
label {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  font-size: 13px;
}
.actions {
  margin-top: 12px;
}
select {
  height: var(--control-height);
  min-width: 170px;
  max-width: 100%;
}
.details {
  color: var(--muted);
}
.details button {
  margin-left: auto;
}
</style>
