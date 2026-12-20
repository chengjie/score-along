import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, watch, type Ref } from 'vue'
import { maxKeys, type useAudio } from './audio'
import { harp, reference, type Reed } from './music'
import { level, toneChoice } from './tonePreference'
import { positions, type Tuning } from './learning/instruments'
import { activeNotes, keyNote, keyboardPref, moveReed, type KeyNote } from './learning/instrumentKeys'

type KeyboardView = { base: number; shiftOctave: (delta: -1 | 1) => void }
type Inputs = {
  audio: Pick<ReturnType<typeof useAudio>, 'keyOn' | 'keyOff' | 'releaseKeys' | 'silence'>
  instrument: Ref<number>
  reed: Ref<Reed>
  other: Ref<number>
  a4: Ref<number>
  topD: Ref<boolean>
  tuning: Ref<Tuning>
  piano: () => KeyboardView | undefined
}

export function useInstrumentKeys({ audio, instrument, reed, other, a4, topD, tuning, piano }: Inputs) {
  const enabled = ref(localStorage.getItem(keyboardPref) !== '0')
  const stringNo = ref(1)
  const held = shallowReactive(new Map<string, KeyNote>())
  const voices = computed(() => activeNotes(held))
  const notes = computed(() => Array.from(voices.value.values()))
  const shifts = shallowReactive(new Set<string>())
  const pressedSlide = computed(() => shifts.size > 0 || reed.value.slide)
  const activeReed = computed(() => ({ ...reed.value, slide: pressedSlide.value }))
  const timers = new Map<string, number>()
  function forget(code: string) {
    clearTimeout(timers.get(code))
    timers.delete(code)
    held.delete(code)
  }
  function stopNotes() {
    for (const code of held.keys()) forget(code)
    audio.releaseKeys()
  }
  function reset() {
    stopNotes()
    shifts.clear()
  }
  function select(n: KeyNote) {
    if (n.kind === 'harmonica') {
      reed.value = { hole: n.hole, draw: n.draw, slide: reed.value.slide }
    } else {
      other.value = n.midi
      if (n.kind === 'guitar') stringNo.value = n.string
    }
  }
  function sound(n: KeyNote) {
    select(n)
    if (n.kind === 'harmonica') {
      const r = activeReed.value
      void audio.keyOn(n.id, reference(harp(r, topD.value), a4.value), n.kind, r)
    } else void audio.keyOn(n.id, reference(n.midi, a4.value), n.kind)
  }
  function release(code: string) {
    if (shifts.delete(code)) return
    const n = held.get(code)
    if (!n) return
    const sounding = voices.value.get(n.id) === n
    const latest = notes.value.at(-1) === n
    forget(code)
    if (!sounding) return
    const previous = voices.value.get(n.id)
    if (previous) sound(previous)
    else audio.keyOff(n.id)
    const last = notes.value.at(-1)
    if ((latest || previous) && last && last !== previous) select(last)
  }
  function down(e: KeyboardEvent) {
    if (!enabled.value || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.isComposing)
      return
    const code = e.code
    if (e.repeat || held.has(code)) {
      if (held.has(code) || (instrument.value === 2 && (code === 'ArrowUp' || code === 'ArrowDown')))
        e.preventDefault()
      return
    }
    if (instrument.value === 0) {
      if (code === 'ShiftLeft' || code === 'ShiftRight') {
        shifts.add(code)
        return
      }
      // Shift may already be down when the user returns to this window.
      if (e.shiftKey && !shifts.size) shifts.add('Shift')
      if (code === 'KeyS') {
        e.preventDefault()
        if (!voices.value.has('reed')) audio.silence()
        reed.value.slide = !reed.value.slide
        return
      }
      if (code === 'Space' && !(e.target as Element)?.closest?.('button,summary,[role=button],a')) {
        e.preventDefault()
        const { hole, draw } = reed.value
        press(code, { kind: 'harmonica', id: 'reed', hole, draw })
        return
      }
      const moved = moveReed(code, reed.value)
      if (moved) {
        e.preventDefault()
        press(code, { kind: 'harmonica', id: 'reed', hole: moved.hole, draw: moved.draw })
        return
      }
    }
    if (instrument.value === 1 && (code === 'Minus' || code === 'Equal')) {
      e.preventDefault()
      stopNotes()
      piano()?.shiftOctave(code === 'Minus' ? -1 : 1)
      return
    }
    if (instrument.value === 2 && (code === 'ArrowUp' || code === 'ArrowDown')) {
      e.preventDefault()
      stringNo.value = Math.max(1, Math.min(6, stringNo.value + (code === 'ArrowUp' ? -1 : 1)))
      return
    }
    const note = keyNote(code, instrument.value, piano()?.base ?? 60, stringNo.value, tuning.value)
    if (!note) return
    e.preventDefault()
    press(code, note)
  }
  function press(code: string, n: KeyNote) {
    // Chords beyond the audio voice limit drop the oldest held piano key.
    if (n.kind === 'piano' && held.size >= maxKeys) release(held.keys().next().value!)
    held.set(code, n)
    timers.set(
      code,
      window.setTimeout(() => release(code), 15000),
    )
    sound(n)
  }
  watch(
    pressedSlide,
    () => {
      const n = voices.value.get('reed')
      if (n) sound(n)
    },
    { flush: 'sync' },
  )
  watch([enabled, instrument, tuning, toneChoice, level], reset, { flush: 'sync' })
  watch(enabled, (v) => localStorage.setItem(keyboardPref, v ? '1' : '0'))
  watch(
    instrument,
    (value) => {
      if (value === 2)
        stringNo.value = positions(tuning.value).find((p) => p.midi === other.value)?.string ?? 1
    },
    { immediate: true },
  )
  function up(e: KeyboardEvent) {
    if (e.key === 'Shift') shifts.delete('Shift')
    release(e.code)
  }
  function hide() {
    if (document.hidden) reset()
  }
  function pointer() {
    if (held.size) stopNotes()
  }
  onMounted(() => {
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', reset)
    window.addEventListener('pagehide', reset)
    window.addEventListener('pointerdown', pointer, true)
    document.addEventListener('visibilitychange', hide)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('keyup', up, true)
    window.removeEventListener('blur', reset)
    window.removeEventListener('pagehide', reset)
    window.removeEventListener('pointerdown', pointer, true)
    document.removeEventListener('visibilitychange', hide)
    reset()
  })
  return { enabled, stringNo, notes, activeReed, down, reset, stopNotes }
}
