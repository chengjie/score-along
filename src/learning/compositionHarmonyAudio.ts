import { tr } from '../i18n'
import type { HarmonySpan } from './compositionHarmony'
import { createSampleEvents, prepareSampleVoice, type DemoVoice } from './demo'

// Keep temporary harmony off the written score. It shares the player's clock
// and output but has an independent bus for live volume and mute changes.
export function harmonyTrack(
  ctx: AudioContext,
  spans: HarmonySpan[],
  a4: number,
  live: () => boolean,
  level: () => number,
  join: (voice: DemoVoice) => void,
  reportError: (message: string) => void,
) {
  let voice: DemoVoice | undefined
  let pending: Promise<void> | undefined
  let destination: AudioNode | undefined
  let bus: GainNode | undefined

  function disconnect() {
    bus?.disconnect()
    bus = undefined
  }

  async function load() {
    try {
      const { events, add } = createSampleEvents(a4)
      for (const { begin, end, midis } of spans) {
        const scale = 1 / Math.sqrt(midis.length)
        for (const midi of midis) add(begin, end, midi, scale)
      }
      voice = await prepareSampleVoice(ctx, events, 'piano', live)
      if (live() && level()) join({ schedule })
    } catch {
      if (live() && level()) reportError(tr('compositionHarmonyAudio.harmonySoundFailedToLoadTurn'))
    } finally {
      pending = undefined
    }
  }

  function update() {
    if (!live()) return
    if (!level()) return disconnect()
    if (!voice) return (pending ??= load())
    if (!bus) return join({ schedule })
    bus.gain.setTargetAtTime(level(), ctx.currentTime, 0.01)
  }

  const schedule: DemoVoice['schedule'] = (begin, end, origin, period, output, resume) => {
    if (!voice || !level()) return
    if (!bus || output !== destination) {
      // A speed or loop change invalidates the prior clock and its queue.
      disconnect()
      destination = output
      bus = ctx.createGain()
      bus.gain.value = level()
      bus.connect(output)
    }
    voice.schedule(begin, end, origin, period, bus, resume)
  }
  return { update, schedule, disconnect }
}
