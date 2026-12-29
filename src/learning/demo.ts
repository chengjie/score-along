import { tr } from '../i18n'
import { onBeforeUnmount, ref } from 'vue'
import type { Step } from './score'
import { targets } from './follow'
import { cell } from './harpDrills'
import { activeKey, asBuffer, selectSlot, type Bank } from '../capture/bank'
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

// Cache by pitch and physical reed for this voice only. A different bank,
// tuning or dynamics setting needs its own lookup, including missed slots.
export function createSampleEvents(a4: number, bank?: Bank) {
  const events: SampleEvent[] = []
  const slots = new Map<number, number>()
  const pitches = new Map<number | string, Pick<SampleEvent, 'hz' | 'slot'>>()
  function add(begin: number, end: number, midi: number, scale: number, reed?: Reed) {
    const key = bank && reed ? `${midi}/${cell(reed)}` : midi
    let pitch = pitches.get(key)
    if (!pitch) {
      const hz = reference(midi, a4)
      const slot = bank && selectSlot(bank, hz, level.value, reed)
      if (slot !== undefined) slots.set(slot, hz)
      pitch = { hz, slot }
      pitches.set(key, pitch)
    }
    events.push({ begin, end, hz: pitch.hz, slot: pitch.slot, scale })
  }
  return { events, slots, add }
}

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
  const { events, slots, add } = createSampleEvents(a4, selected)
  for (const { index, last, midi } of targets(steps, left, right, 60)) {
    const note = steps[index]
    const begin = note.start - first
    const end = steps[last].start + steps[last].length - first
    const scale = 1 / Math.sqrt(1 + (note.chord?.length ?? 0))
    add(begin, end, midi, scale, selected ? (routes?.[index] ?? undefined) : undefined)
    if (note.chord) for (const pitch of note.chord) add(begin, end, pitch, scale)
  }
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

// A chord's voices have the same extent, and ties have already been merged.
// Both start and end times are therefore ordered, including across rests.
function firstEvent(events: readonly SampleEvent[], begin: number, resume: boolean) {
  let lo = 0,
    hi = events.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const event = events[mid]
    if (resume ? event.end <= begin : event.begin < begin) lo = mid + 1
    else hi = mid
  }
  return lo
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
  const needed = new Set<number>()
  for (const e of events) {
    if (e.slot === undefined || !custom.has(e.slot)) needed.add(e.hz)
  }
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
  let next = 0
  let through: number | undefined
  return {
    schedule(begin, end, origin, secondsPerBeat, output, resume = false) {
      if (!live() || !(begin < end) || !(secondsPerBeat > 0)) return
      // Adjacent half-open windows share a cursor. On a jump or loop seek
      // again, including held notes only when resuming on a new audio bus.
      let i = resume || begin !== through ? firstEvent(events, begin, resume) : next
      for (; i < events.length && events[i].begin < end; i++) {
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
      next = i
      through = end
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
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {})
    ctx = undefined
    active.value = false
  }
  function fail(playing?: AudioContext) {
    if (ctx !== playing) return
    error.value = tr('demo.canTPlayTheGuideCheck')
    stop()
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
      const first = steps[left].start,
        secondsPerBeat = 60 / bpm,
        duration = (steps[right].start + steps[right].length - first) * secondsPerBeat
      if (!(duration > 0) || !Number.isFinite(duration) || !(secondsPerBeat > 0)) return fail()
      const c = (playing = ctx = new AudioContext())
      await c.resume()
      const voice = await prepareDemo(c, steps, left, right, a4, tone, routes, () => ctx === c)
      if (ctx !== c) return
      const origin = c.currentTime + 0.11
      let scheduled = 0
      function tick() {
        if (ctx !== c) return
        try {
          if (c.state !== 'running') return fail(c)
          const t = c.currentTime - origin
          const until = (t + 0.25) / secondsPerBeat
          voice.schedule(scheduled, until, origin, secondsPerBeat, c.destination)
          scheduled = until
          move?.(first + Math.max(0, t) / secondsPerBeat)
          if (ctx !== c) return
          if (t >= duration) {
            stop()
            finish?.()
            return
          }
          frame = requestAnimationFrame(tick)
        } catch {
          fail(c)
        }
      }
      tick()
    } catch {
      fail(playing)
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
