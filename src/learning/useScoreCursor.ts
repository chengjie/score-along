import { computed, ref, shallowRef, type Ref } from 'vue'
import { atBeat, type Step } from './score'
import { scoreMeter, type MeterBeat } from './scoreMeter'
import type { PlayerFrame } from './scorePlayback'

// The microphone can advance the written position independently of the
// metronome. Keep both clocks precise, but publish stable display values
// between note and beat boundaries.
export function useScoreCursor(
  steps: Ref<Step[]>,
  left: Ref<number>,
  right: Ref<number>,
  waitingForClock: () => boolean,
) {
  const beat = ref(0)
  const timing = shallowRef<PlayerFrame>()
  const from = computed(() => steps.value[left.value]?.start ?? 0)
  const to = computed(() => {
    const last = steps.value[right.value]
    return last ? last.start + last.length : 0
  })
  // Match the meter's tolerance when time conversion lands just below an onset.
  const current = computed(() => Math.min(right.value, atBeat(steps.value, beat.value + 1e-9)))
  const active = computed(() => steps.value[current.value])
  const meter = computed(() => scoreMeter(steps.value, left.value, right.value))
  const pulse = computed<MeterBeat>((previous) => {
    const next = timing.value?.meter ?? meter.value.at(beat.value - from.value)
    if (
      previous &&
      next.bar === previous.bar &&
      next.beat === previous.beat &&
      next.beats === previous.beats &&
      next.unit === previous.unit &&
      next.accent === previous.accent
    )
      return previous
    return next
  })
  const clockReady = computed(() => !!timing.value)
  const silent = computed(() => !!timing.value?.silent)
  const resting = computed(() => Math.ceil(timing.value?.restRemaining ?? 0))
  const starting = computed(() => timing.value?.lead ?? 0)
  const beforeFirstTick = computed(() => timing.value?.beforeFirstTick ?? waitingForClock())
  const pulseLit = computed(() => (!beforeFirstTick.value && !resting.value ? pulse.value.beat : 0))
  return {
    beat,
    timing,
    from,
    to,
    current,
    active,
    meter,
    pulse,
    clockReady,
    silent,
    resting,
    starting,
    beforeFirstTick,
    pulseLit,
  }
}
