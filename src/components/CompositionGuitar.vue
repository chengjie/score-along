<script setup lang="ts">
import { tr } from '../i18n'
import { computed } from 'vue'
import { guitarRows, type InstrumentNote } from '../learning/compositionInstruments'
import { fretKeys } from '../learning/instrumentKeys'
import type { Tuning } from '../learning/instruments'
import { label } from '../music'
import { vReference } from '../referencePress'

const props = defineProps<{
  tuning: Tuning
  target: number
  picked?: InstrumentNote
  mapped: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ play: [note: InstrumentNote] }>()
const stringNo = defineModel<number>('stringNo', { required: true })
const rows = computed(() => guitarRows(props.tuning))
</script>

<template>
  <div class="composition-guitar" role="group" :aria-label="tr('compositionGuitar.guitarFretboard')">
    <div
      v-for="(row, i) in rows"
      :key="i"
      class="wire"
      :class="{ active: stringNo === i + 1 }"
      :style="{ '--thickness': 1 + i * 0.24 + 'px' }"
    >
      <button
        class="choose"
        :aria-label="tr('compositionGuitar.selectString', { v0: i + 1 })"
        :title="
          mapped
            ? tr('compositionGuitar.clickToSelectAStringPress') +
              (i + 1) +
              tr('compositionGuitar.toPlayTheOpenString')
            : tr('compositionGuitar.selectTheStringOnly')
        "
        :aria-pressed="stringNo === i + 1"
        :disabled="disabled"
        @click="stringNo = i + 1"
      >
        {{ i + 1 }}
      </button>
      <button
        v-for="f in row"
        :key="f.fret"
        class="fret"
        :class="{
          match: target === f.midi,
          picked: picked?.fret?.string === f.string && picked.fret.fret === f.fret,
        }"
        :aria-label="tr('compositionGuitar.fretLabel', { v0: f.string, v1: f.fret, v2: label(f.midi) })"
        :title="
          f.fret
            ? tr('compositionGuitar.fretTitle', { v0: f.string, v1: f.fret, v2: label(f.midi) })
            : tr('compositionGuitar.openTitle', { v0: f.string, v1: label(f.midi) })
        "
        :aria-keyshortcuts="
          mapped
            ? f.fret
              ? stringNo === f.string
                ? fretKeys[f.fret]
                : undefined
              : String(f.string)
            : undefined
        "
        :disabled="disabled"
        v-reference="() => emit('play', { midi: f.midi, fret: f })"
      >
        <span>{{ label(f.midi, false) }}</span>
      </button>
    </div>
    <div class="numbers" aria-hidden="true">
      <span></span>
      <span v-for="(key, i) in fretKeys" :key="key"> {{ i }} <kbd v-if="mapped">{{ key }}</kbd> </span>
    </div>
  </div>
</template>

<style scoped>
.composition-guitar {
  flex: 1;
  display: grid;
  grid-template-rows: repeat(6, minmax(0, 1fr)) auto;
  min-height: 0;
  width: min(100%, 1160px);
  margin: 5px auto;
  padding-inline: 10px;
}
.wire,
.numbers {
  display: grid;
  grid-template-columns: 28px repeat(13, minmax(0, 1fr));
  font-size: 12px;
  color: var(--muted);
  text-align: center;
}
.choose {
  border-radius: 5px;
  margin-right: 4px;
  font:
    600 12px/1 ui-monospace,
    monospace;
}
.active .choose,
.choose:hover {
  background: var(--sea);
  color: var(--green);
}
.fret {
  position: relative;
  min-height: 0;
  outline-offset: -2px;
}
.fret::before,
.fret::after {
  content: '';
  position: absolute;
  background: color-mix(in srgb, var(--muted) 60%, transparent);
}
.fret::before {
  width: 100%;
  height: var(--thickness);
}
.fret::after {
  width: 1px;
  right: 0;
  height: 100%;
}
.wire:first-child .fret::after {
  bottom: 0;
  height: 50%;
}
.wire:nth-child(6) .fret::after {
  top: 0;
  height: 50%;
}
.fret:nth-child(2)::after {
  width: 3px;
}
.active .fret::before {
  background: var(--accent);
}
.fret span {
  position: relative;
  display: grid;
  place-items: center;
  opacity: 0;
  height: min(19px, 100%);
  min-width: 21px;
  padding: 0 3px;
  border-radius: 14px;
  background: var(--panel);
  color: var(--green);
  font-size: 11px;
  line-height: 1;
}
.fret:nth-child(2) span {
  opacity: 1;
  color: var(--muted);
}
.fret:is(.match, :hover, :focus-visible) span {
  opacity: 1;
  color: var(--green);
  box-shadow: inset 0 0 0 1px var(--accent);
}
.fret.picked span {
  opacity: 1;
  color: var(--metro-on);
  background: var(--accent);
}
.numbers span {
  display: flex;
  gap: 5px;
  align-items: center;
  justify-content: center;
  padding-top: 2px;
}
</style>
