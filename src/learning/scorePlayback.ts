import { tr } from '../i18n'
import type { DemoVoice } from './demo'
import type { PhraseRecorder } from './phraseRecorder'
import { prepareInput } from './tape'
import {
  countInBeats,
  type Division,
  type MeterBeat,
  type MeterTick,
  type ScoreMeter,
} from './scoreMeter'

type Meter = ScoreMeter
const epsilon = 1e-9
export const modes = { free: '自由读谱', beat: '跟谱练习', challenge: '静默挑战' }
export type PracticeMode = keyof typeof modes | 'demo' // Legacy preference only.
export const clicks = { wood: '木鱼', tap: '轻敲', tick: '短响' }
export const divisions = ['每拍', '二等分', '三连音', '四等分']
export const rhythmKey = 'studio.score.rhythm.v1'
export type Rhythm = {
  mode: PracticeMode
  audible: boolean
  demoEnabled: boolean
  division: Division
  lead: 'bar' | 'two' | 'off'
  click: keyof typeof clicks
  volume: number
  demoVolume: number
  voice: 'auto' | 'harmonica' | 'piano' | 'guitar' | 'violin' | 'flute'
}
const volume = (v: unknown, otherwise: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100 ? v : otherwise
export const defaultClickVolume = 65
export const defaultDemoVolume = 85

export function readRhythm(raw: string | null): Rhythm {
  let data
  try {
    data = JSON.parse(raw ?? 'null')
  } catch {
    /* Ignore damaged preferences. */
  }
  return {
    mode: typeof data?.mode === 'string' && Object.hasOwn(modes, data.mode) ? data.mode : 'beat',
    audible: typeof data?.audible === 'boolean' ? data.audible : true,
    // Before 1.0.3, playing the melody was a separate mode.
    demoEnabled: data?.mode === 'demo' || data?.demoEnabled === true,
    division: [1, 2, 3, 4].includes(data?.division) ? data.division : 1,
    lead: ['bar', 'two', 'off'].includes(data?.lead) ? data.lead : 'bar',
    click: typeof data?.click === 'string' && Object.hasOwn(clicks, data.click) ? data.click : 'wood',
    volume: volume(data?.volume, defaultClickVolume),
    demoVolume: volume(data?.demoVolume, defaultDemoVolume),
    voice: ['harmonica', 'piano', 'guitar', 'violin', 'flute'].includes(data?.voice)
      ? data.voice
      : 'auto',
  }
}
export function leadLength(meter: Meter, position: number, lead: Rhythm['lead']) {
  return lead === 'off' ? 0 : meter.countLength(position, lead === 'two' ? 2 : Infinity)
}
export function silentBar(bar: number) {
  return bar % 4 >= 2
}
export type PlayerFrame = {
  position: number
  lap: number
  lead: number
  meter: MeterBeat
  silent: boolean
  // The audio queue can be ready before the first count-in or score beat is due.
  beforeFirstTick: boolean
  // During the gap the cursor is already at the start of the next pass.
  restRemaining?: number
}
export type GradingClock = { origin: number; output?: AudioContext }
type ClockOptions = {
  meter: Meter
  rhythm: Rhythm
  bpm: number
  loop: boolean
  repeatCount?: number // Includes the first pass. Zero means unlimited.
  restSeconds?: number
  restRemaining?: number // Resume a paused inter-pass break.
  lap: number
  position: number
  lead: number
  firstBar?: number
  originMs?: number
  sharedOutput?: AudioContext
  recorder?: PhraseRecorder
  load?: (context: AudioContext, alive: () => boolean, voice: Rhythm['voice']) => Promise<DemoVoice>
}
type Callbacks = {
  move: (frame: PlayerFrame) => void
  finish: () => void
  error: (message?: string) => void
  demoError?: () => void
}
type DemoRequest = { voice?: DemoVoice; cancel?: () => void }

// The clock includes any silent break after each pass. Only time inside a
// pass advances the score or the two-on/two-off exercise.
export function locate(
  meter: Meter,
  start: number,
  lead: number,
  elapsed: number,
  challenge: boolean,
  firstBar = 0,
  cycle = meter.length,
  period = 1,
): PlayerFrame {
  const q = start + Math.max(0, elapsed)
  // Converting seconds back to beats can leave a downbeat a few ulps
  // short of the join. Advance the bar, note and lap on the same frame.
  const lap = Math.floor((q + epsilon) / cycle)
  const position = Math.max(0, q - lap * cycle)
  if (cycle > meter.length && position >= meter.length - epsilon) {
    return {
      lap: lap + 1,
      position: 0,
      meter: meter.at(0, lap + 1),
      lead: 0,
      silent: false,
      beforeFirstTick: false,
      restRemaining: (cycle - position) * period,
    }
  }
  const counting = elapsed < -epsilon && lead > 0
  const current = counting
    ? meter.countAt(position, Math.max(0, lead + elapsed))
    : meter.at(position, lap)
  return {
    position,
    lap,
    beforeFirstTick: elapsed < -lead - epsilon,
    lead: counting ? countInBeats(lead, current.unit) - current.beat + 1 : 0,
    meter: current,
    silent: !counting && challenge && silentBar(current.bar - firstBar),
  }
}

// Scheduling windows are half open. Split even sub-beat loops at the exact
// boundary, so a click or attack at the join belongs to the new pass only.
export function scheduleRange(
  length: number,
  begin: number,
  end: number,
  visit: (lap: number, a: number, b: number) => void,
) {
  if (!(length > 0) || !Number.isFinite(end) || end <= begin) return
  // Very large or non-finite starts can make lap++ stop advancing.
  for (let lap = Math.floor(begin / length); Number.isSafeInteger(lap) && lap * length < end; lap++) {
    const start = lap * length
    const a = Math.max(0, begin - start),
      b = Math.min(length, end - start)
    if (b > a) visit(lap, a, b)
  }
}

// Short unpitched transients. The three sounds differ in noise filtering
// and decay. A separate bus controls the volume of the score demonstration.
export function clickBuffer(context: BaseAudioContext, kind: Rhythm['click']) {
  const duration = kind === 'wood' ? 0.046 : kind === 'tick' ? 0.022 : 0.06
  const buffer = context.createBuffer(1, Math.round(context.sampleRate * duration), context.sampleRate)
  const samples = buffer.getChannelData(0)
  let smooth = 0,
    prior = 0
  for (let i = 0; i < samples.length; i++) {
    const noise = 2 * Math.random() - 1
    smooth += 0.17 * (noise - smooth)
    const sample =
      kind === 'wood' ? smooth * 2.5 : kind === 'tick' ? (noise - prior) * 0.48 : noise * 0.52
    samples[i] = sample * Math.exp((-6 * i) / samples.length)
    prior = noise
  }
  return buffer
}
export function strength(tick: MeterTick) {
  return tick.sub ? 0.22 : tick.accent === 'strong' ? 1 : tick.accent === 'medium' ? 0.72 : 0.48
}

function playable(length: number, bpm: number, loop: boolean) {
  const seconds = length * (60 / bpm)
  return length > 0 && Number.isFinite(seconds) && seconds > 0 && (!loop || seconds >= 0.01)
}

export class ScorePlayer {
  private context?: AudioContext
  private demo?: DemoRequest
  private clicks?: GainNode
  private notes?: GainNode
  private buffers = new Map<Rhythm['click'], AudioBuffer>()
  private frame = 0
  private stopped = false
  private ready = false
  private origin = 0
  private anchor = 0
  private queued = 0
  private clicksQueued = 0
  private finish = 0
  private recordingEnd = Infinity
  private connecting?: PhraseRecorder
  private last = 0
  private leadTicks: MeterTick[] = []
  private resume = true
  constructor(
    private options: ClockOptions,
    private callbacks: Callbacks,
  ) {}

  private now() {
    return this.context?.currentTime ?? performance.now() / 1000
  }
  private get period() {
    return 60 / this.options.bpm
  }
  private get rest() {
    const { loop, restSeconds = 0 } = this.options
    return loop && Number.isFinite(restSeconds) ? Math.max(0, Math.min(60, restSeconds)) : 0
  }
  private get repeats() {
    const { repeatCount = 0 } = this.options
    return Number.isSafeInteger(repeatCount) && repeatCount > 0 ? repeatCount : Infinity
  }
  private get cycle() {
    return this.options.meter.length + this.rest / this.period
  }
  private cursor(elapsed: number) {
    const { meter, lead, rhythm, firstBar } = this.options
    return locate(
      meter,
      this.anchor,
      lead,
      elapsed,
      rhythm.mode === 'challenge',
      firstBar,
      this.cycle,
      this.period,
    )
  }
  async start() {
    try {
      const o = this.options
      if (!playable(o.meter.length, o.bpm, o.loop)) return this.fail()
      // Silent grading needs no output device. For normal practice keep the
      // clock ready for live mute/unmute without changing the playhead.
      if (o.originMs === undefined || o.rhythm.audible) {
        // Scoring already has a running input context. Opening a second
        // device here can consume the entire lead time of its first click.
        const c = (this.context = o.sharedOutput ?? new AudioContext())
        if (!o.sharedOutput) await c.resume()
        if (this.stopped) return
        if (o.originMs === undefined && !o.recorder) void prepareInput(c)
        if (o.recorder) {
          await o.recorder.connect(c, (reason) => this.fail(reason))
          if (this.stopped) return
        }
        // Only a melody requested at start may delay the first attack.
        // Disabling it during preload releases the count-in immediately.
        if (o.load && o.rhythm.demoEnabled) await this.loadDemo()
        if (this.stopped) return
      }
      const rest = o.lap > 0 ? Math.min(this.rest, Math.max(0, o.restRemaining || 0)) : 0
      const delay =
        o.originMs === undefined
          ? rest
            ? 0
            : 0.055 + o.lead * this.period
          : (o.originMs - performance.now()) / 1000
      this.ready = true
      this.align(o.position, o.lap, delay, rest)
      this.tick()
    } catch {
      this.fail()
    }
  }
  private align(position: number, lap: number, delay: number, remaining = 0) {
    const { meter, lead, rhythm, loop } = this.options
    this.anchor = lap * this.cycle + position - remaining / this.period
    this.last = this.now()
    this.origin = this.last + delay
    this.queued = this.anchor - Math.min(lead, Math.max(0, delay / this.period))
    this.clicksQueued = this.queued
    // Never schedule an extra rest or a downbeat after the final pass.
    // Use the same multiplication as scheduleRange so a rounding tail of a
    // triplet-length selection cannot schedule the first tick of an extra pass.
    const count = loop ? this.repeats : lap + 1
    this.finish = count * this.cycle - this.rest / this.period
    const recorder = this.options.recorder
    if (recorder) this.alignRecording(recorder, this.origin, delay > 0 ? 'start' : 'running')
    this.leadTicks = lead > 0 && delay > 0 ? meter.countTicks(position, rhythm.division) : []
    this.resume = true
    this.disconnect()
    const ctx = this.context
    if (ctx) {
      this.clicks = ctx.createGain()
      this.clicks.connect(ctx.destination)
      this.connectDemo()
      this.levels()
    }
  }
  private alignRecording(recorder: PhraseRecorder, start: number, mode: 'start' | 'running' | 'join') {
    const offset = this.anchor * this.period + (start - this.origin)
    const end = recorder.align(start, offset, this.finish * this.period, mode)
    this.recordingEnd = recorder.limited ? end / this.period : Infinity
  }
  // Plug into the running clock without restarting the beat, even while the
  // permission dialog is open. Only the input belongs to this operation.
  async startRecording(recorder: PhraseRecorder, onError: (message: string) => void) {
    const ctx = this.context
    if (!this.ready || this.stopped || !ctx || this.options.recorder || this.connecting) return false
    this.connecting = recorder
    const failed = (message: string) => {
      if (this.stopped || (this.connecting !== recorder && this.options.recorder !== recorder)) return
      this.pauseRecording()
      onError(message)
    }
    const connected = await recorder.connect(ctx, failed)
    if (!connected || this.stopped || this.connecting !== recorder) return false
    const start = Math.max(this.now(), this.origin)
    if (start >= this.origin + (this.finish - this.anchor) * this.period) {
      this.pauseRecording()
      return false
    }
    this.connecting = undefined
    this.options.recorder = recorder
    this.alignRecording(recorder, start, 'join')
    return true
  }
  pauseRecording() {
    this.connecting?.pause()
    this.connecting = undefined
    this.options.recorder?.pause()
    this.options.recorder = undefined
    this.recordingEnd = Infinity
  }
  private async loadDemo() {
    const { load } = this.options
    const ctx = this.context
    if (!load || !ctx) return
    // The voice keeps its liveness predicate for later scheduling. A late
    // load must never take over a newer request, even after a quick off/on.
    while (!this.stopped && this.options.rhythm.demoEnabled && !this.demo) {
      const demo: DemoRequest = {}
      this.demo = demo
      const alive = () => this.demo === demo && !this.stopped
      const cancelled = new Promise<void>((resolve) => (demo.cancel = resolve))
      try {
        const voice = await Promise.race([load(ctx, alive, this.options.rhythm.voice), cancelled])
        if (!voice || !alive()) continue
        demo.voice = voice
        demo.cancel = undefined
        if (this.ready) this.connectDemo()
      } catch {
        if (!alive()) continue
        this.demo = undefined
        if (this.callbacks.demoError) this.callbacks.demoError()
        else this.fail()
        return
      }
    }
  }
  private connectDemo() {
    const ctx = this.context
    if (!ctx || !this.demo?.voice || !this.options.rhythm.demoEnabled || this.notes) return
    this.notes = ctx.createGain()
    this.notes.gain.value = this.options.rhythm.demoVolume / 100
    this.notes.connect(ctx.destination)
    // Join an already queued window at the current position. Include a
    // sustained note, but leave all click and recorder scheduling untouched.
    this.resume = true
    this.scheduleDemo(this.queued)
  }
  private levels() {
    const r = this.options.rhythm
    if (this.clicks) this.clicks.gain.value = r.audible ? r.volume / 100 : 0
    if (this.notes) this.notes.gain.value = r.demoVolume / 100
  }
  update(
    bpm: number,
    loop: boolean,
    rhythm: Rhythm,
    repeatCount = this.options.repeatCount,
    restSeconds = this.options.restSeconds,
  ) {
    const o = this.options
    if (this.stopped || o.originMs !== undefined) return
    const rebase =
      bpm !== o.bpm ||
      loop !== o.loop ||
      (loop && (repeatCount !== o.repeatCount || restSeconds !== o.restSeconds))
    const offset = (this.now() - this.origin) / this.period
    // The last beat has passed. Leave the recording clock in place while
    // queued input drains, even if the controls change for the next take.
    if (
      this.ready &&
      rebase &&
      o.recorder?.pendingTail &&
      this.anchor + offset >= Math.min(this.finish, this.recordingEnd) - epsilon
    )
      return
    if (!playable(o.meter.length, bpm, loop)) return this.fail()
    const prior = this.ready && rebase ? this.cursor(offset) : undefined
    const oldRest = this.rest
    const unmuting = !o.rhythm.audible && rhythm.audible
    const newTone = o.rhythm.voice !== rhythm.voice
    if (!rhythm.demoEnabled || newTone) {
      this.notes?.disconnect()
      this.notes = undefined
      if (newTone || !this.demo?.voice) {
        this.demo?.cancel?.()
        this.demo = undefined
      }
    }
    Object.assign(o, { bpm, loop, rhythm, repeatCount, restSeconds })
    if (!this.ready) return
    if (prior) {
      if (
        this.anchor + offset >= this.finish - epsilon ||
        (prior.restRemaining && !loop) ||
        (loop && prior.lap >= this.repeats)
      ) {
        this.stop()
        this.callbacks.finish()
        return
      }
      // Retiming invalidates every attack already queued on the old buses.
      // Gaps have a fixed duration in seconds, even if the tempo changes.
      const remaining = prior.restRemaining ? Math.max(0, prior.restRemaining + this.rest - oldRest) : 0
      this.align(prior.position, prior.lap, Math.max(0, -offset) * this.period, remaining)
    } else {
      this.connectDemo()
      this.levels()
      if (offset < 0 && o.lead > 0)
        this.leadTicks = o.meter.countTicks(this.anchor % this.cycle, rhythm.division)
      if (unmuting) {
        // The demo may already be queued across the next downbeat. Fill
        // only the missing clicks, never a past beat or an old live click.
        this.clicksQueued = Math.max(this.clicksQueued, this.anchor + offset)
        this.scheduleClicks(this.queued)
      }
    }
    if (rhythm.demoEnabled && !this.demo) void this.loadDemo()
  }
  private click(tick: MeterTick, absolute: number) {
    const ctx = this.context
    if (!ctx || !this.clicks || !this.options.rhythm.audible) return
    const at = this.origin + (absolute - this.anchor) * this.period
    if (at < ctx.currentTime - 0.025) return
    const kind = this.options.rhythm.click
    if (!this.buffers.has(kind)) this.buffers.set(kind, clickBuffer(ctx, kind))
    const source = ctx.createBufferSource()
    source.buffer = this.buffers.get(kind)!
    const gain = ctx.createGain()
    gain.gain.value = strength(tick)
    source.connect(gain).connect(this.clicks)
    source.start(Math.max(ctx.currentTime, at))
  }
  private scheduleClicks(end: number) {
    const { meter, lead, rhythm } = this.options
    const begin = this.clicksQueued
    if (!rhythm.audible || end <= begin) return
    if (begin < this.anchor) {
      for (const tick of this.leadTicks) {
        const q = this.anchor - lead + tick.time
        if (tick.time < lead - epsilon && q >= begin - epsilon && q < end - epsilon) this.click(tick, q)
      }
    }
    const cycle = this.cycle
    scheduleRange(cycle, Math.max(this.anchor, begin), end, (lap, a, b) => {
      // A selected onset can round just past the beat after a triplet.
      // Only widen the entrance. Adjacent queue windows must not overlap.
      const from = begin <= this.anchor ? Math.max(0, a - epsilon) : a
      for (const tick of meter.ticks(from, b, rhythm.division)) {
        if (
          rhythm.mode === 'challenge' &&
          silentBar(tick.bar + lap * meter.bars - (this.options.firstBar ?? 0))
        )
          continue
        this.click(tick, lap * cycle + tick.time)
      }
    })
    this.clicksQueued = end
  }
  private schedule(end: number) {
    if (end <= this.queued) return
    this.scheduleClicks(end)
    this.scheduleDemo(end)
    this.queued = end
  }
  // Join a secondary voice to the already queued part of the current pass.
  // Keep the main voice's next attack, metronome and playhead untouched.
  joinDemo(voice: DemoVoice) {
    if (this.ready && !this.stopped) this.scheduleDemo(this.queued, voice)
  }
  private scheduleDemo(end: number, joining?: DemoVoice) {
    const cycle = this.cycle
    const voice = joining ?? this.demo?.voice,
      notes = this.notes
    if (!voice || !notes) return
    let resume = !!joining || this.resume
    const from = resume ? this.anchor + (this.now() - this.origin) / this.period : this.queued
    scheduleRange(cycle, Math.max(this.anchor, from), end, (lap, a, b) => {
      b = Math.min(this.options.meter.length, b)
      if (a >= b) return
      const start = lap * cycle
      voice.schedule(
        a,
        b,
        this.origin + (start - this.anchor) * this.period,
        this.period,
        notes,
        resume,
      )
      resume = false
      if (!joining) this.resume = false
    })
  }
  private tick = () => {
    if (this.stopped) return
    try {
      const t = this.now()
      if (this.context && this.context.state !== 'running') return this.fail()
      const late = t - this.last > 1
      this.last = t
      const elapsed = (t - this.origin) / this.period
      const current = this.anchor + elapsed
      const end = Math.min(this.finish, this.recordingEnd)
      // A stalled output scheduler must not replay missed beats. A silent
      // recording (or a take draining its tail) has its own input watchdog.
      if (
        late &&
        (!this.options.recorder || (current < end && (this.options.rhythm.audible || this.notes)))
      )
        return this.fail()
      if (current >= end - epsilon) {
        const pendingTail = this.options.recorder?.pendingTail
        if (pendingTail) {
          if ((current - end) * this.period >= pendingTail)
            return this.fail(tr('scorePlayback.theRecordingCutOffAtThe'))
          this.frame = requestAnimationFrame(this.tick)
          return
        }
        this.stop()
        this.callbacks.finish()
        return
      }
      this.schedule(Math.min(end, current + 0.18 / this.period))
      this.callbacks.move(this.cursor(elapsed))
      if (!this.stopped) this.frame = requestAnimationFrame(this.tick)
    } catch {
      this.fail()
    }
  }
  private fail(message?: string) {
    if (this.stopped) return
    this.stop()
    this.callbacks.error(message)
  }
  private disconnect() {
    this.notes?.disconnect()
    this.notes = undefined
    this.clicks?.disconnect()
  }
  stop() {
    if (this.stopped) return
    this.stopped = true
    this.demo?.cancel?.()
    this.demo = undefined
    cancelAnimationFrame(this.frame)
    this.connecting?.stop()
    this.connecting = undefined
    this.options.recorder?.stop()
    this.disconnect()
    if (this.context && !this.options.sharedOutput && this.context.state !== 'closed')
      void this.context.close().catch(() => {})
    this.buffers.clear()
  }
}
