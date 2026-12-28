import { onBeforeUnmount, ref } from 'vue'
import type { Step } from './score'
import { targets } from './follow'
import { activeKey, asBuffer, selectSlot } from '../capture/bank'
import { listBanks, readEntry, cycle } from '../capture/library'
import { level } from '../tonePreference'
import { reference, type Reed } from '../music'
import { loadSample, matchSample } from '../samples'
import type { Tone } from '../tones'

type Sample = { buffer: AudioBuffer; speed: number; loop: number }
type SampleEvent = {
  begin: number
  end: number
  hz: number
  scale: number
  slot?: number
}
export type DemoVoice = {
  // [begin, end) is relative to the selection in quarter notes. Origin and
  // secondsPerBeat describe the caller's clock, including the current lap.
  schedule(
    begin: number,
    end: number,
    origin: number,
    secondsPerBeat: number,
    output: AudioNode,
    resume?: boolean,
  ): void
}
const cancelled: DemoVoice = { schedule() {} }

// Only the notes explicitly present in the selected voice are played. Keep
// score positions independent of tempo so one bank serves every playback rate.
export async function prepareDemo(
  ctx: AudioContext,
  steps: Step[],
  left: number,
  right: number,
  a4: number,
  tone: Tone,
  routes?: (Reed | null)[],
  alive: () => boolean = () => true,
): Promise<DemoVoice> {
  const live = () => ctx.state !== 'closed' && alive()
  if (!live()) return cancelled
  const id = tone === 'harmonica' ? localStorage.getItem(activeKey) : null
  const selected = id ? (await listBanks().catch(() => [])).find((b) => b.id === id) : undefined
  if (!live()) return cancelled
  const first = steps[left].start
  const custom = new Map<number, () => Sample>()
  const slots = new Map<number, number>()
  const events = targets(steps, left, right, 60).flatMap(({ index, last, midi }) => {
    const note = steps[index]
    const voices = [midi, ...(note.chord ?? [])]
    return voices.map((pitch, i) => {
      const hz = reference(pitch, a4)
      const slot = selected
        ? selectSlot(selected, hz, level.value, i === 0 ? (routes?.[index] ?? undefined) : undefined)
        : undefined
      if (slot !== undefined) slots.set(slot, hz)
      return {
        begin: note.start - first,
        end: steps[last].start + steps[last].length - first,
        hz,
        slot,
        scale: 1 / Math.sqrt(voices.length),
      }
    })
  })
  // A pitch may have several independently recorded physical reeds. Advance
  // the round-robin only when scheduling an actual attack, not on preload.
  if (selected)
    await Promise.all(
      [...slots].map(async ([key, hz]) => {
        const take = await readEntry(selected.id, key).catch(() => undefined)
        if (!take || !live()) return
        const cache = new Map<Int16Array, AudioBuffer>()
        custom.set(key, () => {
          const t = cycle(selected.id, take)
          let buffer = cache.get(t.pcm)
          if (!buffer) {
            buffer = asBuffer(ctx, t)
            cache.set(t.pcm, buffer)
          }
          return { buffer, speed: hz / t.hz, loop: t.loop / t.rate }
        })
      }),
    )
  return prepareSampleVoice(ctx, events, tone, live, custom)
}

// Ordered events share the same envelopes, sample cache and resume semantics
// whether they came from a written part or the composer's temporary harmony.
export async function prepareSampleVoice(
  ctx: AudioContext,
  events: readonly SampleEvent[],
  tone: Tone,
  live: () => boolean,
  custom: ReadonlyMap<number, () => Sample> = new Map(),
): Promise<DemoVoice> {
  if (!live()) return cancelled
  const bank = new Map<number, Sample>()
  const needed = new Set(
    events.filter((e) => e.slot === undefined || !custom.has(e.slot)).map((e) => e.hz),
  )
  await Promise.all(
    [...needed].map(async (hz) => {
      const sample = matchSample(tone, hz, 'normal')
      if (!sample) return
      try {
        const buffer = await loadSample(ctx, sample.file)
        if (live()) bank.set(hz, { buffer, speed: sample.rate, loop: sample.loop / 44100 })
      } catch (error) {
        if (live()) throw error
      }
    }),
  )
  if (!live()) return cancelled
  return {
    schedule(begin, end, origin, secondsPerBeat, output, resume = false) {
      if (!live() || !(begin < end) || !(secondsPerBeat > 0)) return
      // On resume include any held note. All members of a chord share the
      // same extent and ties have already been merged by targets().
      let lo = 0,
        hi = events.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        const event = events[mid]
        if (resume ? event.end <= begin : event.begin < begin) lo = mid + 1
        else hi = mid
      }
      for (let i = lo; i < events.length && events[i].begin < end; i++) {
        const e = events[i]
        const at = Math.max(ctx.currentTime, origin + Math.max(begin, e.begin) * secondsPerBeat)
        const finish = origin + e.end * secondsPerBeat
        if (finish <= at) continue
        const data = (e.slot === undefined ? undefined : custom.get(e.slot)?.()) ?? bank.get(e.hz)
        const src = data ? ctx.createBufferSource() : ctx.createOscillator()
        if (data && 'buffer' in src) {
          src.buffer = data.buffer
          src.playbackRate.value = data.speed
          if (data.loop) {
            src.loop = true
            src.loopStart = data.loop
            src.loopEnd = data.buffer.duration
          }
        } else if ('frequency' in src) src.frequency.value = e.hz
        const gain = ctx.createGain(),
          vol = (data ? 0.65 : 0.13) * e.scale
        gain.gain.setValueAtTime(0, at)
        gain.gain.linearRampToValueAtTime(vol, at + Math.min(0.012, (finish - at) / 4))
        gain.gain.setValueAtTime(vol, at + (finish - at) * 0.82)
        gain.gain.linearRampToValueAtTime(0, finish)
        src.connect(gain).connect(output)
        src.start(at)
        src.stop(finish)
      }
    },
  }
}

export function useDemo() {
  let ctx: AudioContext | undefined,
    frame = 0
  const active = ref(false),
    error = ref('')
  function stop() {
    cancelAnimationFrame(frame)
    void ctx?.close()
    ctx = undefined
    active.value = false
  }
  async function play(
    steps: Step[],
    left: number,
    right: number,
    bpm: number,
    a4: number,
    tone: Tone,
    move?: (beat: number) => void,
    finish?: () => void,
    routes?: (Reed | null)[],
  ) {
    stop()
    error.value = ''
    active.value = true
    let playing: AudioContext | undefined
    try {
      const c = (playing = ctx = new AudioContext())
      await c.resume()
      const voice = await prepareDemo(c, steps, left, right, a4, tone, routes, () => ctx === c)
      if (ctx !== c) return
      const origin = c.currentTime + 0.11,
        first = steps[left].start,
        secondsPerBeat = 60 / bpm,
        duration = (steps[right].start + steps[right].length - first) * secondsPerBeat
      let scheduled = 0
      function tick() {
        if (ctx !== c) return
        const t = c.currentTime - origin
        const until = (t + 0.25) / secondsPerBeat
        voice.schedule(scheduled, until, origin, secondsPerBeat, c.destination)
        scheduled = until
        move?.(first + Math.max(0, t) / secondsPerBeat)
        if (t >= duration) {
          stop()
          finish?.()
          return
        }
        frame = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      if (ctx === playing) {
        error.value = '示范播放失败，请检查设备与音色资源。'
        stop()
      }
    }
  }
  function hide() {
    if (document.hidden) stop()
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape') stop()
  }
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('keydown', key)
  onBeforeUnmount(() => {
    stop()
    document.removeEventListener('visibilitychange', hide)
    window.removeEventListener('keydown', key)
  })
  return { play, stop, active, error }
}
