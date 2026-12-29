import { readLevel } from './samples'
import { computed, ref, watch } from 'vue'
import { tr } from './i18n'
import { readTone, toneKey } from './tones'

// Both the main tuner and the self-contained harmonica rounds use this choice.
export const toneChoice = ref(readTone(localStorage.getItem(toneKey)))
watch(toneChoice, (value) => localStorage.setItem(toneKey, value), { flush: 'sync' })

export const level = ref(readLevel(localStorage.getItem('studio.dynamics')))
watch(level, (value) => localStorage.setItem('studio.dynamics', value), { flush: 'sync' })
export const playbackSource = ref<
  | ''
  | 'myHarmonica'
  | 'super64Samples'
  | 'instrumentSamples'
  | 'pureTone'
  | 'sampleLoadFailedUsingSynth'
  | 'noMatchingSampleUsingSynth'
>('')
export const playbackInfo = computed(() =>
  playbackSource.value ? tr('audio.' + playbackSource.value) : '',
)
export const usingSynthFallback = computed(
  () =>
    playbackSource.value === 'sampleLoadFailedUsingSynth' ||
    playbackSource.value === 'noMatchingSampleUsingSynth',
)
