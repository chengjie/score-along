import { reference } from '../music'
import type { HarmonySpan } from './compositionHarmony'
import { prepareSampleVoice, type DemoVoice } from './demo'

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
    const events = spans.flatMap(({ begin, end, midis }) =>
      midis.map((midi) => ({
        begin,
        end,
        hz: reference(midi, a4),
        scale: 1 / Math.sqrt(midis.length),
      })),
    )
    try {
      voice = await prepareSampleVoice(ctx, events, 'piano', live)
      if (live() && level()) join({ schedule })
    } catch {
      if (live() && level()) reportError('和声音色加载失败，可重新开启和声重试。')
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
