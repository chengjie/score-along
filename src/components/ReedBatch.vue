<script setup lang="ts">
import { tr } from '../i18n'
import { computed, ref, shallowRef, onBeforeUnmount } from 'vue'
import { reviewBatch, readReed, parseSlot, type PendingReed } from '../capture/batch'
import type { Bank, Entry } from '../capture/bank'
import { readEntry } from '../capture/library'
const props = defineProps<{
  locked: boolean
  topD: boolean
  a4: number
  bank?: Bank
  commit: (entries: Entry[]) => Promise<boolean>
}>()
const chooser = ref<HTMLInputElement>()
const pending = shallowRef<PendingReed[]>([]),
  counts = shallowRef(new Map<number, number>()),
  excluded = ref(new Set<number>()),
  status = ref(''),
  fail = ref<string[]>([]),
  working = ref(false)
const review = computed(() => reviewBatch(pending.value, counts.value, excluded.value))
const warning = computed(() =>
  working.value
    ? tr('reedBatch.checkingRecordingsInThisBatch')
    : pending.value.length
      ? tr('compositionActions.count') +
        pending.value.length +
        tr('reedBatch.recordingsAwaitingImportConfirmation')
      : '',
)
defineExpose({ warning })
let token = 0
function clear() {
  token++
  pending.value = []
  fail.value = []
  status.value = ''
  counts.value = new Map()
  excluded.value = new Set()
  working.value = false
}
onBeforeUnmount(clear)
async function load(e: Event) {
  const el = e.target as HTMLInputElement,
    files = Array.from(el.files ?? []).sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
  el.value = ''
  if (!files.length || props.locked || warning.value) return
  clear()
  const run = token
  if (files.length > 576) {
    status.value = tr('reedBatch.upTo576RecordingsAtA')
    return
  }
  const accepted: PendingReed[] = []
  const slots = new Map<number, number>()
  working.value = true
  try {
    const ctx = new OfflineAudioContext(1, 1, 44100)
    for (const [i, f] of files.entries()) {
      if (token !== run) return
      status.value = tr('reedBatch.checking') + (i + 1) + ' / ' + files.length
      try {
        parseSlot(f.name)
        if (f.size > 8 * 1024 * 1024) throw Error(tr('reedBatch.fileExceeds8Mb'))
        const a = await ctx.decodeAudioData(await f.arrayBuffer())
        if (token !== run) return
        const entry = await readReed(f.name, a.getChannelData(0), a.sampleRate, props.topD, props.a4)
        accepted.push({ name: f.name, entry })
      } catch (e) {
        if (token === run) fail.value.push(f.name + ' · ' + (e as Error).message)
      }
    }
    if (token !== run) return
    const bank = props.bank
    if (bank) {
      const keys = new Set(accepted.map((f) => f.entry.key))
      for (const key of keys) {
        if (!bank.slots.includes(key)) continue
        if (token !== run) return
        const saved = await readEntry(bank.id, key)
        if (saved) slots.set(key, 1 + (saved.variations?.length ?? 0))
      }
    }
    if (token !== run) return
    counts.value = slots
    pending.value = accepted
    status.value = ''
  } catch {
    if (token === run) status.value = tr('reedBatch.couldnTReadTheAudioOr')
  } finally {
    if (token === run) working.value = false
  }
}
async function save() {
  if (props.locked || !review.value.entries.length) return
  const done = await props.commit(review.value.entries)
  if (done) clear()
  else status.value = tr('reedBatch.writeIncompleteYourSelectionIsIntact')
}
</script>
<template>
  <details class="panel lesson batch">
    <summary>{{ tr('reedBatch.batchRecordingIndividualHoles') }}</summary>
    <p>{{ tr('reedBatch.chooseSingleNoteRecordingsYouHave') }}</p>
    <p>{{ tr('reedBatch.checkAlternateFingeringsForTheSame') }}</p>
    <button v-if="!warning" class="pick" :disabled="locked" @click="chooser?.click()">
      {{ tr('reedBatch.chooseHoleSamples') }}
    </button>
    <input
      ref="chooser"
      hidden
      type="file"
      multiple
      accept="audio/*"
      :aria-label="tr('reedBatch.selectHarmonicaRecordings')"
      :disabled="!!warning || locked"
      @change="load"
    />
    <p role="status" v-if="status">{{ status }}</p>
    <p v-if="review.conflicts.length" role="status">
      {{
        tr('reedBatch.selectedSkippedNothingSavedYet', {
          v0: pending.length - excluded.size,
          v1: fail.length + excluded.size,
        })
      }}
    </p>
    <p v-else-if="pending.length || fail.length" role="status">
      {{
        tr('reedBatch.readySlotsSkipped', {
          v0: review.total,
          v1: review.entries.length,
          v2: fail.length + excluded.size,
        })
      }}
    </p>
    <ul v-if="fail.length" class="file-list">
      <li v-for="(s, i) in fail" :key="i">{{ s }}</li>
    </ul>
    <p v-if="review.conflicts.length" role="alert">
      {{ tr('reedBatch.takesExceedTheFourTakeLimit', { v0: review.conflicts.length }) }}
      <button class="link" @click="review.conflicts.forEach((i) => excluded.add(i))">
        {{ tr('reedBatch.excludeExtraFiles') }}
      </button>
    </p>
    <div class="file-list" v-if="pending.length">
      <label v-for="(file, i) in pending" :key="i">
        <input
          type="checkbox"
          :aria-label="tr('reedBatch.import') + file.name"
          :disabled="locked"
          :checked="!excluded.has(i)"
          @change="excluded.has(i) ? excluded.delete(i) : excluded.add(i)"
        />
        <span>{{ file.name }}</span>
        <small>{{ tr('reedBatch.existing4', { v0: counts.get(file.entry.key) ?? 0 }) }}</small>
        <b v-if="review.conflicts.includes(i)">{{ tr('reedBatch.overLimit') }}</b>
      </label>
    </div>
    <div class="actions" v-if="warning">
      <button
        v-if="pending.length"
        class="primary"
        :disabled="locked || !review.entries.length"
        @click="save"
      >
        {{ tr('reedBatch.addToSoundLibrary') }}
      </button>
      <button class="link" :disabled="locked" @click="clear">
        {{ tr('reedBatch.cancelBatchImport') }}
      </button>
    </div>
  </details>
</template>
<style scoped>
.batch {
  margin: 10px 0;
  overflow-wrap: anywhere;
}
.pick {
  background: var(--sea);
  color: var(--green);
  border-radius: 9px;
  padding: 9px 14px;
}
.file-list {
  max-height: 210px;
  overflow: auto;
  margin: 10px 0;
}
.file-list label {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-start;
  min-height: 38px;
  padding: 5px 2px;
  font-size: 13px;
  color: var(--ink);
  cursor: pointer;
}
.file-list input {
  accent-color: var(--green);
}
.file-list small {
  white-space: nowrap;
  margin-left: auto;
  color: var(--muted);
}
.file-list b {
  white-space: nowrap;
  color: var(--green);
}
.actions {
  display: flex;
  align-items: center;
  gap: 18px;
  margin-top: 12px;
}
</style>
