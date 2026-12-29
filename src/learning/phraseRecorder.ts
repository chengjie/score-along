import { tr } from '../i18n'
import { copyInput, limit, rate, tapInput, waitForUnmute } from './tape'
import { latency } from './studio'

// One take spans all passes. Pausing closes the input, but the same take
// can resume on a fresh audio context at the score player's new anchor.
export class PhraseRecorder {
  private generation = 0
  private stream?: MediaStream
  private detach?: () => void
  private origin?: number
  private data?: Int16Array
  private firstSample = 0
  private lastSample = 0
  private length = 0
  private timer?: number
  private readonly lag: number
  limited = false

  constructor(
    private device: string,
    private segmented = false,
  ) {
    this.lag = latency(device) / 1000
  }
  get pendingTail() {
    // Rendering can reach the final beat before queued microphone blocks arrive.
    if (this.origin === undefined || this.length >= this.lastSample) return 0
    return this.lag + 1.7
  }
  get audio() {
    return this.length >= rate * 0.25 ? this.data?.subarray(0, this.length) : undefined
  }
  get elapsed() {
    return this.length / rate
  }
  async connect(context: AudioContext, fail: (message: string) => void) {
    const id = ++this.generation
    const current = () => id === this.generation
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: this.device ? { exact: this.device } : undefined,
          autoGainControl: false,
          noiseSuppression: false,
          echoCancellation: false,
        },
      })
      if (!current()) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      this.stream = stream
      const track = stream.getAudioTracks()[0]
      const actual = track?.getSettings?.().deviceId
      if (!track || track.readyState === 'ended' || (this.device && actual && this.device !== actual))
        return fail(tr('phraseRecorder.recordingDeviceUnavailableCheckYourMic'))
      track.onended = () => {
        if (current()) fail(tr('phraseRecorder.recordingDeviceDisconnected'))
      }
      if (track.muted) {
        const warmup = waitForUnmute(track)
        this.detach = warmup.cancel
        await warmup.ready
        if (!current()) return
        if (track.muted) return fail(tr('recorder.theMicIsMutedUnmuteIt'))
      }
      track.onmute = () => {
        if (current()) fail(tr('phraseRecorder.micMutedRecordingStopped'))
      }
      let expected = 0,
        last = performance.now()
      const interrupted = () => {
        if (current()) fail(tr('phraseRecorder.micInputInterruptedRecordingStopped'))
      }
      const consume = (block: Float32Array, time: number) => {
        if (!current() || this.origin === undefined || !this.data) return
        last = performance.now()
        const from = time - this.origin
        const until = time + block.length / context.sampleRate
        const end = Math.ceil((until - this.origin) * rate - 1e-7)
        if (end <= this.firstSample || this.length >= this.lastSample) return
        // Joining mid-phrase has no count-in. Allow one block for the input to start.
        const lateStart = from - this.firstSample / rate > 2048 / context.sampleRate
        if (expected ? Math.abs(time - expected) > 0.12 : lateStart) return interrupted()
        expected = until
        copyInput(
          this.data.subarray(0, this.lastSample),
          block,
          context.sampleRate,
          from,
          this.firstSample,
        )
        this.length = Math.max(this.length, Math.min(end, this.lastSample))
      }
      const outsideTake = (from: number, to: number) =>
        this.origin === undefined ||
        to <= this.origin + this.firstSample / rate ||
        from >= this.origin + this.lastSample / rate
      const detach = await tapInput(context, stream, consume, interrupted, outsideTake)
      if (!current()) return detach()
      this.detach = detach
      last = performance.now()
      this.timer = window.setInterval(() => {
        if (current() && performance.now() - last > 1700)
          fail(tr('phraseRecorder.noAudioReceivedCheckYourMic'))
      }, 300)
      return true
    } catch {
      if (current()) fail(tr('recorder.couldnTRecordCheckMicrophoneAccess'))
    }
  }
  align(origin: number, offset: number, duration: number, mode: 'start' | 'running' | 'join') {
    let at: number
    if (mode === 'running' && this.origin !== undefined) {
      // A tempo change moves future beats, but cannot move the microphone's
      // start or discard input still in flight from before the change.
      this.segmented = true
      at = origin + this.lag - this.origin
    } else {
      this.segmented ||= mode === 'join'
      at = this.segmented ? this.elapsed : offset
      this.origin = origin + this.lag - at
      // A block straddling the resumed downbeat must not overwrite the prior pass.
      this.firstSample = Math.round(at * rate)
    }
    const remaining = Math.max(0, duration - offset)
    this.limited = at + remaining > limit
    this.lastSample = Math.ceil(Math.min(limit, at + remaining) * rate - 1e-7)
    if (!this.data || this.data.length < this.lastSample) {
      const next = new Int16Array(this.lastSample)
      if (this.data) next.set(this.data)
      this.data = next
    }
    return offset + Math.min(remaining, limit - at)
  }
  pause() {
    this.stop()
    this.limited = false
    this.segmented = true
  }
  stop() {
    this.generation++
    this.origin = undefined
    clearInterval(this.timer)
    this.detach?.()
    this.detach = undefined
    this.stream?.getTracks().forEach((t) => {
      t.onended = t.onmute = null
      t.stop()
    })
    this.stream = undefined
  }
}
