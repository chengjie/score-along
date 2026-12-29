<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { computed, ref, watch } from 'vue'
import { Search, X } from '@lucide/vue'
import { categories, lookupTerms } from '../learning/encyclopedia'
import type { Step } from '../learning/score'
import type { Tuning } from '../learning/instruments'
import NoteAtlas from './NoteAtlas.vue'

const props = defineProps<{
  target: number
  topD: boolean
  a4: number
  step?: Step
  tonicOctave?: 4 | 5
  harpShift?: number
}>()
const emit = defineEmits<{ listen: [hz: number]; change: [midi: number]; play: [midi: number] }>()
const instrument = defineModel<number>('instrument', { required: true })
const tonic = defineModel<number>('tonic', { required: true })
const tuning = defineModel<Tuning>('tuning', { required: true })
const section = ref<(typeof categories)[number]>()
const query = ref('')
const searching = computed(() => !!query.value.trim())
const results = computed(() => lookupTerms(query.value, section.value))

function browse(category?: (typeof categories)[number]) {
  query.value = ''
  section.value = category
}
watch(
  () => props.step,
  () => browse(),
)
</script>

<template>
  <div class="encyclopedia">
    <div class="directory">
      <div class="subjects" role="group" :aria-label="tr('encyclopedia.theoryCategories')">
        <button :aria-pressed="!section && !searching" @click="browse()">
          {{ tr('encyclopedia.noteReference') }}
        </button>
        <button
          v-for="name of categories"
          :key="name"
          :aria-pressed="section === name && !searching"
          @click="browse(name)"
        >
          {{ uiLabel(name) }}
        </button>
      </div>
      <div class="lookup">
        <Search :size="16" aria-hidden="true" />
        <input
          v-model="query"
          :aria-label="tr('encyclopedia.searchMusicTheory')"
          :placeholder="tr('encyclopedia.findTermsOrSymbols')"
          @keydown.esc.stop="query = ''"
        />
        <button v-if="query" :aria-label="tr('encyclopedia.clearSearch')" @click="query = ''">
          <X :size="15" />
        </button>
      </div>
    </div>
    <NoteAtlas
      v-if="!searching && !section"
      v-model:instrument="instrument"
      v-model:tuning="tuning"
      v-model:tonic="tonic"
      :target="target"
      :top-d="topD"
      :a4="a4"
      :step="step"
      :tonic-octave="tonicOctave"
      :harp-shift="harpShift"
      @listen="emit('listen', $event)"
      @change="emit('change', $event)"
      @play="emit('play', $event)"
      @lookup="query = $event"
    />
    <template v-else>
      <div class="results" v-if="searching" role="status">
        {{
          results.length
            ? tr('encyclopedia.resultCount', { v0: results.length })
            : tr('encyclopedia.noEntriesFoundTryDottedOr')
        }}
        <button class="link" @click="query = ''">
          {{
            tr('encyclopedia.backTo', {
              v0: section ? uiLabel(section) : tr('encyclopedia.noteReference'),
            })
          }}
        </button>
      </div>
      <div class="panel glossary" v-if="results.length">
        <article v-for="item in results" :key="item.title">
          <strong aria-hidden="true">{{ uiLabel(item.mark) }}</strong>
          <div>
            <h3>{{ uiLabel(item.title) }}<small v-if="searching">{{ uiLabel(item.group) }}</small></h3>
            <p>{{ uiLabel(item.detail) }}</p>
          </div>
        </article>
      </div>
    </template>
  </div>
</template>

<style scoped>
.encyclopedia {
  container: lexicon / inline-size;
}
.directory,
.subjects,
.lookup,
.results {
  display: flex;
  align-items: center;
}
.directory {
  justify-content: space-between;
  flex-wrap: wrap;
  margin-bottom: 18px;
  gap: 12px;
}
.subjects {
  gap: 4px;
  flex-wrap: wrap;
}
.subjects button {
  min-height: 36px;
  border-radius: 10px;
  color: var(--muted);
  padding: 0 14px;
}
.subjects button:hover {
  background: var(--surface);
  color: var(--ink);
}
.subjects button[aria-pressed='true'] {
  background: var(--sea);
  color: var(--green);
}
.lookup {
  height: 36px;
  padding: 0 9px;
  gap: 7px;
  width: clamp(185px, 25cqi, 300px);
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 10px;
  color: var(--muted);
}
.lookup:focus-within {
  border-color: var(--accent);
}
.encyclopedia .lookup input {
  font: inherit;
  flex: 1;
  min-width: 0;
  border: 0;
  padding: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
}
.lookup input::placeholder {
  color: var(--muted);
}
.lookup button {
  height: 26px;
  color: var(--muted);
}
.lookup button:hover {
  color: var(--ink);
}
.results {
  justify-content: space-between;
  color: var(--muted);
  margin: 0 3px 16px;
}
.glossary {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr));
  grid-auto-rows: 1fr;
  column-gap: 32px;
  padding-inline: 24px;
  overflow: hidden;
}
article {
  display: flex;
  align-items: flex-start;
  padding-block: 22px;
  gap: 18px;
  border-top: 1px solid var(--line);
  margin-top: -1px;
}
article strong {
  flex: none;
  width: 70px;
  min-height: 54px;
  display: grid;
  place-items: center;
  background: var(--sea);
  color: var(--green);
  border-radius: 12px;
  font:
    600 21px/1.1 Georgia,
    serif;
}
h3 {
  font-size: 16px;
  margin-bottom: 7px;
}
h3 small {
  font-weight: 450;
  margin-left: 10px;
}
article p {
  line-height: 1.8;
  color: var(--muted);
  text-wrap: pretty;
}
@container lexicon (max-width: 790px) {
  .subjects button {
    padding-inline: 9px;
  }
  .lookup {
    width: 174px;
  }
  article {
    padding-block: 16px;
  }
}
</style>
