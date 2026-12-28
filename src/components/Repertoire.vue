<script setup lang="ts">
import { ref, computed } from 'vue'
import { Search, SlidersHorizontal, X } from '@lucide/vue'
import { label } from '../music'
import { pianoLow, pianoHigh } from '../learning/piano'
import { initialFilters, rangeError, type LibraryFilters } from '../learning/scoreLibrary'

const props = defineProps<{ graded: boolean; categories: string[]; topD: boolean }>()
const filters = defineModel<LibraryFilters>({ required: true })
const query = ref<HTMLInputElement>()
const advanced = ref(false)
const preset = computed(() => {
  const name = filters.value.instrument
  if (name === '钢琴') return { low: pianoLow, high: pianoHigh }
  if (name === '口琴') return { low: 60, high: props.topD ? 98 : 97 }
  return {
    low: name ? 36 : 0,
    high: name === '人声' ? 81 : name ? 98 : 127,
  }
})
const custom = computed(() => {
  const f = filters.value
  return f.low !== preset.value.low || f.high !== preset.value.high || f.speed !== 200
})
function resetRange() {
  Object.assign(filters.value, preset.value)
}
function resetAdvanced() {
  resetRange()
  filters.value.speed = initialFilters().speed
}
</script>

<template>
  <div class="repertoire">
    <div class="filter-bar">
      <div class="search">
        <Search :size="16" aria-hidden="true" />
        <input
          ref="query"
          :placeholder="graded ? '搜索曲名、介绍、标签或作曲家' : '搜索曲名、介绍、分类或标签'"
          :aria-label="graded ? '分级筛选' : '搜索曲谱'"
          v-model="filters.query"
        />
        <button
          v-if="filters.query"
          aria-label="清空搜索"
          @click="
            filters.query = '';
            query?.focus()
          "
        >
          <X :size="14" />
        </button>
      </div>
      <select :aria-label="graded ? '曲谱难度' : '分类筛选'" v-model="filters.category">
        <option value="">{{ graded ? '全部难度' : '全部分类' }}</option>
        <option v-for="s in categories" :key="s">{{ s }}</option>
      </select>
      <template v-if="graded">
        <select aria-label="曲库乐器" v-model="filters.instrument" @change="resetRange">
          <option value="">全部乐器</option>
          <option v-for="v in ['口琴', '钢琴', '人声', '吉他']" :key="v">{{ v }}</option>
        </select>
        <button class="tune" :aria-expanded="advanced" @click="advanced = !advanced">
          <SlidersHorizontal :size="16" aria-hidden="true" />音域与速度
        </button>
      </template>
      <slot />
    </div>
    <div v-if="graded && advanced" class="limits">
      <label>最低 MIDI<input type="number" min="0" max="127" v-model.number="filters.low" /></label>
      <label>最高 MIDI<input type="number" min="0" max="127" v-model.number="filters.high" /></label>
      <label
        >速度上限<input
          type="number"
          aria-label="速度上限"
          min="30"
          max="200"
          v-model.number="filters.speed"
        />BPM</label
      >
      <button class="link" :disabled="!custom" @click="resetAdvanced">恢复默认</button>
    </div>
    <button
      v-else-if="graded && custom && !rangeError(filters)"
      class="applied"
      @click="resetAdvanced"
      title="清除音域和速度筛选"
    >
      {{ label(filters.low) }} – {{ label(filters.high) }} · 最高 {{ filters.speed }} BPM
      <X :size="14" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.repertoire {
  color: var(--muted);
  font-size: 13px;
  margin-bottom: 14px;
}
.filter-bar,
.limits,
.search {
  display: flex;
  align-items: center;
  gap: 10px;
}
.filter-bar,
.limits {
  flex-wrap: wrap;
}
.search {
  flex: 1;
  min-width: 160px;
}
.repertoire .search,
.repertoire .limits input,
.repertoire .filter-bar select,
.tune {
  font: inherit;
  color: var(--ink);
  background-color: var(--field);
  border: 1px solid var(--line);
  height: var(--control-height);
  border-radius: var(--control-radius);
  box-shadow: var(--shadow-sm);
}
.repertoire .search {
  color: var(--muted);
  padding: 0 11px;
}
.tune {
  padding: 0 12px;
}
.repertoire .filter-bar select {
  max-width: 138px;
  padding: 0 8px;
  text-overflow: ellipsis;
}
.search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--sea);
}
.repertoire .filter-bar .search input {
  font: inherit;
  color: var(--ink);
  background: transparent;
  border: 0;
  outline: none;
  padding: 0;
  box-shadow: none;
  width: 100%;
  min-width: 0;
}
.search input::placeholder {
  color: var(--muted);
}
.search button {
  width: 22px;
  height: 22px;
  border-radius: 6px;
}
.search button:hover {
  background: var(--surface);
}
.tune[aria-expanded='true'],
.tune:hover,
.applied {
  color: var(--green);
  background: var(--sea);
}
.applied {
  border-radius: var(--control-radius);
  margin-top: 12px;
  padding: 5px 10px;
}
.limits {
  margin-top: 12px;
  gap: 16px;
  padding: 12px 14px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}
.repertoire .limits label {
  display: flex;
  align-items: center;
  margin: 0;
  min-height: 0;
  border: 0;
  gap: 7px;
}
.repertoire .limits input {
  width: 74px;
  padding: 0 8px;
}
@container library (max-width:790px) {
  .filter-bar {
    gap: 7px;
  }
  .repertoire .filter-bar select {
    max-width: 110px;
    padding: 0 6px;
  }
  .tune {
    padding: 0 9px;
  }
}
</style>
