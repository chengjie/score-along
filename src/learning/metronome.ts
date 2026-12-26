import { clickBuffer, clicks, strength } from './scorePlayback'

export type MetronomeSettings = {
  bpm: number
  meter: '2/4' | '3/4' | '4/4' | '6/8'
  accents: number[]
  divisions: number[]
  click: keyof typeof clicks
  volume: number
  ramp: boolean
  everyBars: number
  increment: number
  target: number
  gaps: boolean
  soundBars: number
  silentBars: number
  timer: boolean
  minutes: number
}

export type MetronomeFrame = {
  bpm: number
  bar: number
  beat: number
  phase: number
  silent: boolean
  elapsed: number
}

const patterns = {
  '2/4': [3, 1],
  '3/4': [3, 1, 1],
  '4/4': [3, 1, 2, 1],
  '6/8': [3, 1, 1, 2, 1, 1],
}

export function meterDefaults(meter: MetronomeSettings['meter']): number[] {
  return patterns[meter].slice()
}

function integer(v: unknown, min: number, max: number, fallback: number) {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback
}

export function readMetronome(raw: string | null): MetronomeSettings {
  let data: Partial<MetronomeSettings> = {}
  try {
    data = JSON.parse(raw ?? 'null') ?? {}
  } catch {
    // Ignore damaged preferences.
  }
  return validated(data)
}

// During live editing a number field can briefly be blank. A zero bar length
// or increment must never make it into the scheduler.
function validated(data: Partial<MetronomeSettings>): MetronomeSettings {
  const meter =
    typeof data?.meter === 'string' && Object.hasOwn(patterns, data.meter) ? data.meter : '4/4'
  const defaults = meterDefaults(meter)
  const values = (list: unknown, min: number, max: number, fallback: number[]) =>
    Array.isArray(list) && list.length === defaults.length
      ? fallback.map((v, i) => integer(list[i], min, max, v))
      : fallback
  return {
    meter,
    bpm: integer(data?.bpm, 30, 200, 96),
    accents: values(data?.accents, 0, 3, defaults),
    divisions: values(
      data?.divisions,
      1,
      4,
      defaults.map(() => 1),
    ),
    click: typeof data?.click === 'string' && Object.hasOwn(clicks, data.click) ? data.click : 'wood',
    volume: integer(data?.volume, 0, 100, 65),
    ramp: data?.ramp === true,
    everyBars: integer(data?.everyBars, 1, 32, 4),
    increment: integer(data?.increment, 1, 20, 4),
    target: integer(data?.target, 30, 200, 120),
    gaps: data?.gaps === true,
    soundBars: integer(data?.soundBars, 1, 32, 2),
    silentBars: integer(data?.silentBars, 1, 32, 2),
    timer: data?.timer === true,
    minutes: integer(data?.minutes, 1, 120, 5),
  }
}

// Absolute AudioContext times. A bar is the smallest interval over which
// tempo is constant. Both the pendulum and future clicks use these anchors.
type Bar = { start: number; index: number; bpm: number; nextRamp: number }
const epsilon = 1e-9
const period = (s: MetronomeSettings, bpm: number) => (s.meter === '6/8' ? 30 : 60) / bpm
const quiet = (s: MetronomeSettings, bar: number) =>
  s.gaps && bar % (s.soundBars + s.silentBars) >= s.soundBars

function barAt(s: MetronomeSettings, from: Bar, time: number): Bar {
  let { start, index, bpm, nextRamp } = from
  for (;;) {
    const duration = s.accents.length * period(s, bpm)
    const bars = Math.floor((time - start + epsilon) / duration)
    if (bars <= 0) return { start, index, bpm, nextRamp }
    // Skip missed bars without replaying them or crossing a tempo change.
    if (!s.ramp || bpm >= s.target || index + bars < nextRamp)
      return { start: start + bars * duration, index: index + bars, bpm, nextRamp }
    start += (nextRamp - index) * duration
    index = nextRamp
    bpm = Math.min(s.target, bpm + s.increment)
    nextRamp += s.everyBars
  }
}

function position(s: MetronomeSettings, bar: Bar, now: number, origin: number): MetronomeFrame {
  const within = Math.max(0, (now - bar.start) / period(s, bar.bpm))
  return {
    bar: bar.index,
    bpm: bar.bpm,
    beat: Math.min(s.accents.length - 1, Math.floor(within + epsilon)),
    phase: bar.index * s.accents.length + within,
    silent: quiet(s, bar.index),
    elapsed: Math.max(0, now - origin),
  }
}

export class MetronomePlayer {
  private context?: AudioContext
  private bus?: GainNode
  private options!: MetronomeSettings
  private bar!: Bar
  private origin = 0
  private queued = 0
  private ticker?: ReturnType<typeof setInterval>
  private timeout?: ReturnType<typeof setTimeout>
  private pending = new Map<AudioBufferSourceNode, number>()
  private buffers = new Map<MetronomeSettings['click'], AudioBuffer>()

  constructor(
    private move: (frame: MetronomeFrame) => void,
    private finish: () => void,
    private error: (message: string) => void,
  ) {}

  start(settings: MetronomeSettings) {
    if (this.context) return
    this.options = validated(settings)
    try {
      const context = (this.context = new AudioContext())
      this.timeout = setTimeout(() => this.fail(context), 5000)
      void context
        .resume()
        .then(() => {
          if (context !== this.context) return
          clearTimeout(this.timeout)
          const s = this.options
          this.bus = context.createGain()
          this.bus.gain.value = s.volume / 100
          this.bus.connect(context.destination)
          this.origin = this.queued = context.currentTime + 0.04
          this.bar = { start: this.origin, index: 0, bpm: s.bpm, nextRamp: s.everyBars }
          // Audio scheduling must continue when the mini window is visible
          // but animation frames for the main view have been suspended.
          this.ticker = setInterval(() => this.tick(context), 20)
          if (typeof document !== 'undefined')
            document.addEventListener('visibilitychange', this.refresh)
          this.tick(context)
        })
        .catch(() => this.fail(context))
    } catch {
      this.fail(this.context)
    }
  }

  // Manual tempo entry can deliberately return to the original setting
  // after the ramp has raised the live tempo.
  update(input: MetronomeSettings, resetTempo = false) {
    const context = this.context
    if (!context) return
    const old = this.options
    const settings = (this.options = validated(input))
    if (!this.bus) return // The pending resume will use the newest settings.
    const now = context.currentTime
    const current = barAt(old, this.bar, now)
    const resetRamp = resetTempo || settings.bpm !== old.bpm || settings.ramp !== old.ramp
    if (settings.meter !== old.meter) {
      this.bar = { start: now + 0.04, index: 0, bpm: settings.bpm, nextRamp: settings.everyBars }
    } else {
      const bpm = resetRamp ? settings.bpm : current.bpm
      const beats = Math.max(0, now - current.start) / period(old, current.bpm)
      const start = Math.max(now, current.start) - beats * period(settings, bpm)
      const nextRamp =
        resetRamp ||
        settings.everyBars !== old.everyBars ||
        settings.increment !== old.increment ||
        settings.target !== old.target
          ? current.index + settings.everyBars
          : current.nextRamp
      this.bar = { ...current, start, bpm, nextRamp }
    }
    this.bus.gain.value = settings.volume / 100
    // Keep the tail of any click already heard. Only invalidate future events.
    for (const [source, at] of this.pending) {
      if (at > now) {
        source.stop()
        this.pending.delete(source)
      }
    }
    this.queued = now + epsilon
    this.tick(context)
  }

  private refresh = () => {
    if (this.context) this.tick(this.context)
  }

  private schedule(context: AudioContext, bus: GainNode, begin: number, end: number) {
    const s = this.options
    let bar = this.bar
    while (bar.start < end) {
      const step = period(s, bar.bpm)
      const beats = s.accents.length
      if (!quiet(s, bar.index)) {
        for (let i = 0; i < beats; i++) {
          if (!s.accents[i]) continue
          for (let sub = 0; sub < s.divisions[i]; sub++) {
            const time = bar.start + (i + sub / s.divisions[i]) * step
            if (time < begin || time >= end) continue
            if (!this.buffers.has(s.click)) this.buffers.set(s.click, clickBuffer(context, s.click))
            const sound = context.createBufferSource()
            sound.buffer = this.buffers.get(s.click)!
            const gain = context.createGain()
            gain.gain.value = strength({
              sub,
              time,
              beats,
              beat: i + 1,
              bar: bar.index,
              unit: s.meter === '6/8' ? 0.5 : 1,
              accent: s.accents[i] === 3 ? 'strong' : s.accents[i] === 2 ? 'medium' : 'weak',
            })
            sound.connect(gain).connect(bus)
            sound.onended = () => this.pending.delete(sound)
            sound.start(time)
            this.pending.set(sound, time)
          }
        }
      }
      const next = bar.start + beats * step
      if (next >= end) break
      bar = barAt(s, bar, next)
    }
  }

  private tick(context: AudioContext) {
    if (this.context !== context || !this.bus) return
    try {
      if (context.state !== 'running') return this.fail(context)
      const s = this.options
      const now = context.currentTime
      const deadline = s.timer ? this.origin + s.minutes * 60 : Infinity
      if (now >= deadline) {
        this.stop()
        this.finish()
        return
      }
      this.bar = barAt(s, this.bar, now)
      // Queue through a background timer's throttled wakeup. On return,
      // never requeue the part of that window that is still in the future.
      const hidden = typeof document !== 'undefined' && document.hidden
      const end = Math.min(now + (hidden ? 1.5 : 0.2), deadline - epsilon)
      if (end > this.queued) {
        this.schedule(context, this.bus, Math.max(this.queued, now), end)
        this.queued = end
      }
      this.move(position(s, this.bar, now, this.origin))
    } catch {
      this.fail(context)
    }
  }

  private fail(context?: AudioContext) {
    if (context !== this.context) return
    this.stop()
    this.error('节拍器无法播放，请检查音频输出后重试。')
  }

  stop() {
    const context = this.context
    this.context = undefined
    clearInterval(this.ticker)
    clearTimeout(this.timeout)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.refresh)
    this.pending.clear()
    this.buffers.clear()
    this.bus?.disconnect()
    this.bus = undefined
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
}
