<script setup lang="ts">
defineProps<{ accents: number[]; beat: number; compact?: boolean }>()
const emit = defineEmits<{ cycle: [index: number] }>()
const names = ['静音', '弱', '次强', '强']
</script>

<template>
  <div class="beats" :class="{ compact, six: accents.length === 6 }" role="group" aria-label="逐拍强弱">
    <button
      v-for="(strength, i) in accents"
      :key="i"
      :data-level="strength"
      :aria-label="'第 ' + (i + 1) + ' 拍，' + names[strength]"
      :aria-current="beat === i ? 'step' : undefined"
      :title="'第 ' + (i + 1) + ' 拍 · ' + names[strength] + '，点按切换为' + names[(strength + 3) % 4]"
      @click="emit('cycle', i)"
    >
      <b>{{ i + 1 }}</b><span v-if="!compact">{{ names[strength] }}</span>
    </button>
  </div>
</template>

<style scoped>
.beats {
  display: flex;
  gap: 8px;
  flex: 1;
  min-width: 0;
}
.beats button {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  height: 46px;
  color: var(--muted);
  background: var(--surface);
  border-radius: 9px;
  transition: none;
  line-height: 1;
}
.beats b {
  font-size: 17px;
  font-weight: 630;
}
.beats [data-level='0'] b {
  text-decoration: line-through;
}
.beats [data-level='3'] {
  background: var(--sea);
  color: var(--green);
}
.beats [data-level='2'] {
  background: color-mix(in srgb, var(--sea) 55%, var(--surface));
  color: var(--green);
}
.beats button:hover {
  box-shadow: inset 0 0 0 1px var(--accent);
}
.beats [aria-current] {
  background: var(--green);
  color: var(--metro-on);
}
.beats [aria-current]::after {
  content: '';
  width: 11px;
  height: 2px;
  background: currentColor;
  position: absolute;
  bottom: 4px;
  border-radius: 2px;
}
.six {
  gap: 6px;
}
.six button {
  flex-direction: column;
  gap: 3px;
  height: 49px;
}
.six button:nth-child(4) {
  margin-left: 4px;
}
.compact {
  gap: 3px;
}
.compact button {
  height: 30px;
  border-radius: 6px;
}
.compact b {
  font-size: 12px;
}
.compact [aria-current]::after {
  bottom: 3px;
  width: 7px;
}
</style>
