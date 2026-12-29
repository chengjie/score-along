import { tr } from '../i18n'
import type { Step } from './score'
import { prepareDemo } from './demo'
import { latency } from './studio'
import { rate, limit, tapInput, copyInput, waitForUnmute } from './tape'
export { copyInput } from './tape'
import { VocalLive, type VocalLiveEvents } from './vocalLive'

export type VocalAction = 'preview' | 'replay' | 'sing' | 'echo'
export type VoicePhase = 'opening' | 'listen' | 'prepare' | 'sing' | 'replay'
type Options = {
  action: VocalAction
  steps: Step[]
  start: number
  end: number
  left: number
  right: number
  bpm: number
  a4: number
  device: string
  record: boolean
  neural?: boolean
  take?: { data: Int16Array; start: number }
}
type Events = VocalLiveEvents & {
  move: (phase: VoicePhase, time: number, count: number) => void
  finish: (audio?: Int16Array) => void
  failure: (reason: string) => void
}
export function sliceAudio(data: Int16Array, origin: number, from: number, to: number) {
  return data.subarray(
    Math.max(0, Math.round((from - origin) * rate)),
    Math.max(0, Math.round((to - origin) * rate)),
  )
}
export class VocalTransport {
  private ctx?: AudioContext
  private stream?: MediaStream
  private detach?: () => void
  private closed = false
  private raf = 0
  private clip?: Int16Array
  private live?: VocalLive
  constructor(
    private opts: Options,
    private events: Events,
  ) {}
  stop() {
    if (this.closed) return
    this.closed = true
    this.live?.stop()
    cancelAnimationFrame(this.raf)
    this.detach?.()
    this.stream?.getTracks().forEach((t) => {
      t.onended = t.onmute = null
      t.stop()
    })
    if (this.ctx && this.ctx.state !== 'closed') void this.ctx.close().catch(() => {})
    this.clip = undefined
  }
  private fail(reason: string) {
    if (this.closed) return
    this.stop()
    this.events.failure(reason)
  }
  async start() {
    const o = this.opts
    const input = o.action === 'echo' || o.action === 'sing'
    const listen = o.action === 'echo' || o.action === 'preview'
    const length = o.end - o.start,
      period = 60 / o.bpm
    if (!(length > 0) || length > limit) return this.fail(tr('vocalTransport.eachTakeCanLastUpTo'))
    try {
      const c = (this.ctx = new AudioContext())
      await c.resume()
      if (this.closed) return
      const voice = listen
        ? await prepareDemo(c, o.steps, o.left, o.right, o.a4, 'piano', undefined, () => !this.closed)
        : undefined
      if (this.closed) return
      let ready = false,
        origin = 0,
        last = 0,
        expected = 0
      const lag = input ? latency(o.device) / 1000 : 0
      if (input) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: o.device ? { exact: o.device } : undefined,
            autoGainControl: false,
            noiseSuppression: false,
            echoCancellation: false,
          },
        })
        if (this.closed) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        this.stream = stream
        const track = stream.getAudioTracks()[0]
        if (
          !track ||
          track.readyState === 'ended' ||
          (o.device && track.getSettings?.().deviceId && track.getSettings().deviceId !== o.device)
        )
          return this.fail(tr('vocalTransport.inputDeviceUnavailableCheckYourMic'))
        track.onended = () => this.fail(tr('vocalTransport.deviceDisconnectedThisRoundWasnT'))
        if (track.muted) {
          const warmup = waitForUnmute(track)
          this.detach = warmup.cancel
          await warmup.ready
          if (this.closed) return
          if (track.muted) return this.fail(tr('recorder.theMicIsMutedUnmuteIt'))
        }
        track.onmute = () => this.fail(tr('vocalTransport.micMutedThisRoundWasnT'))
        const live = (this.live = new VocalLive(c.sampleRate, o.a4, o.neural === true, this.events))
        const size = live.size
        const window = new Float32Array(size)
        if (o.record) this.clip = new Int16Array(Math.ceil(length * rate))
        const interrupted = () => this.fail(tr('vocalTransport.inputTimingWasInterruptedThisRound'))
        const consume = (x: Float32Array, at: number) => {
          if (!ready || this.closed) return
          last = performance.now()
          const start = at - origin - lag
          if (start + x.length / c.sampleRate <= 0 || start >= length) return
          if (expected ? Math.abs(expected - at) > 0.12 : start > 2048 / c.sampleRate)
            return interrupted()
          expected = at + x.length / c.sampleRate
          if (this.clip) copyInput(this.clip, x, c.sampleRate, start)
          for (let i = 0; i < x.length; i += 1024) {
            const part = x.subarray(i, i + 1024)
            const centre = start + (i + part.length - size / 2) / c.sampleRate
            window.copyWithin(0, part.length)
            window.set(part, size - part.length)
            if (centre < 0 || centre > length) continue
            live.push(window, o.start + centre)
          }
        }
        const outsideTake = (from: number, to: number) =>
          !ready || to <= origin + lag || from >= origin + lag + length
        const detach = await tapInput(c, stream, consume, interrupted, outsideTake)
        if (this.closed) {
          detach()
          return
        }
        this.detach = detach
      }
      const start = c.currentTime + 0.085
      origin = start + (o.action === 'echo' ? length : 0) + (input ? 2 * period : 0)
      const trackBegin = o.steps[o.left].start
      const begin = o.start / period - trackBegin
      const output = c.createGain()
      output.gain.value = 0.85
      output.connect(c.destination)
      if (o.action === 'replay') {
        if (!o.take) return this.fail(tr('vocalTransport.recordingNotFound'))
        const data = sliceAudio(o.take.data, o.take.start, o.start, o.end)
        if (!data.length) return this.fail(tr('vocalTransport.noSavedRecordingForThisPhrase'))
        const buffer = c.createBuffer(1, data.length, rate)
        const samples = buffer.getChannelData(0)
        for (let i = 0; i < data.length; i++) samples[i] = data[i] / 32768
        const source = c.createBufferSource()
        source.buffer = buffer
        source.connect(c.destination)
        source.start(start)
      }
      last = performance.now()
      ready = true
      let queued = begin,
        prior = last
      const tick = () => {
        if (this.closed) return
        try {
          const now = performance.now()
          // During singing the input stream supplies timing. A delayed paint
          // alone cannot invalidate an otherwise contiguous performance.
          const playing = !input || (listen && c.currentTime - start < length)
          if (c.state !== 'running' || (playing && now - prior > 1200) || (input && now - last > 1700))
            return this.fail(tr('vocalTransport.audioInputOrTimingWasInterrupted'))
          prior = now
          const t = c.currentTime - start,
            elapsed = c.currentTime - origin
          // Wait for the input clock, even when singing without saving a clip.
          // A late block is recoverable. A missing tail must not count as silence.
          const pending = input && expected + 1e-7 < origin + length + lag
          if (pending && elapsed >= length + lag + 1.7)
            return this.fail(tr('vocalTransport.theEndOfThePhraseWas'))
          if (!pending && elapsed >= length + (input ? lag + 0.11 : 0)) {
            this.live?.flush()
            if (this.closed) return
            const audio = this.clip
            this.stop()
            this.events.finish(audio)
            return
          }
          if (voice && t < length) {
            const until = begin + Math.min(length, t + 0.22) / period
            voice.schedule(queued, until, start - begin * period, period, output, queued === begin)
            queued = until
            this.events.move('listen', o.start + Math.max(0, t), 0)
          } else if (input && elapsed < 0) {
            output.gain.value = 0
            this.events.move('prepare', o.start, Math.min(2, Math.ceil(-elapsed / period)))
          } else
            this.events.move(
              input ? 'sing' : 'replay',
              o.start + Math.min(length, Math.max(0, elapsed)),
              0,
            )
          if (!this.closed) this.raf = requestAnimationFrame(tick)
        } catch {
          this.fail(tr('vocalTransport.audioProcessingFailedStartAgain'))
        }
      }
      tick()
    } catch (e) {
      this.fail(
        (e as Error).name === 'NotAllowedError'
          ? tr('vocalTransport.micAccessDeniedAllowScorealongTo')
          : input
            ? tr('vocalTransport.couldnTConnectToTheMic')
            : tr('vocalTransport.playbackFailedCheckYourAudioAnd'),
      )
    }
  }
}
