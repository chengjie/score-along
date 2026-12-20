import { readLevel } from './samples'
import { ref, watch } from 'vue'
import { readTone, toneKey } from './tones'

// Both the main tuner and the self-contained harmonica rounds use this choice.
export const toneChoice = ref(readTone(localStorage.getItem(toneKey)))
watch(toneChoice, (value) => localStorage.setItem(toneKey, value), { flush: 'sync' })

export const level = ref(readLevel(localStorage.getItem('studio.dynamics')))
watch(level, (value) => localStorage.setItem('studio.dynamics', value), { flush: 'sync' })
export const playbackInfo = ref('')
