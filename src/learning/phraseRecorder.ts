import { copyInput, limit, rate, tapInput } from './tape'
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
  get tail() {
    // Allow the final 2048-sample worklet block to reach the main thread.
    return this.origin === undefined ? 0 : this.lag + 0.11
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
        return fail('录音设备不可用，请检查麦克风。')
      track.onended = () => {
        if (current()) fail('录音设备已断开。')
      }
      track.onmute = () => {
        if (current()) fail('麦克风已静音，录音已停止。')
      }
      let expected = 0,
        last = performance.now()
      const detach = await tapInput(context, stream, (block, time) => {
        if (!current() || this.origin === undefined || !this.data) return
        last = performance.now()
        if (expected && Math.abs(time - expected) > 0.12) return fail('麦克风输入中断，录音已停止。')
        expected = time + block.length / context.sampleRate
        const from = time - this.origin
        const end = Math.ceil((expected - this.origin) * rate)
        if (end <= this.firstSample) return
        copyInput(
          this.data.subarray(0, this.lastSample),
          block,
          context.sampleRate,
          from,
          this.firstSample,
        )
        this.length = Math.max(this.length, Math.min(end, this.lastSample))
      })
      if (!current()) return detach()
      this.detach = detach
      last = performance.now()
      this.timer = window.setInterval(() => {
        if (current() && performance.now() - last > 1700) fail('没有收到声音数据，请检查麦克风。')
      }, 300)
      return true
    } catch {
      if (current()) fail('无法录音，请检查麦克风权限和输入设备。')
    }
  }
  align(origin: number, offset: number, duration: number, join = false) {
    // Once a take is started or resumed mid-phrase its clock no longer matches
    // the score. Append at the last captured sample even across player restarts.
    this.segmented ||= join
    const at = this.segmented ? this.elapsed : offset
    this.origin = origin + this.lag - at
    // A block straddling the resumed downbeat must not overwrite the prior pass.
    this.firstSample = Math.round(at * rate)
    const remaining = Math.max(0, duration - offset)
    this.limited = at + remaining > limit
    this.lastSample = Math.ceil(Math.min(limit, at + remaining) * rate)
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
