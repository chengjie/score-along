import { copyInput, limit, rate } from './tape'

// The judge owns the microphone and checks continuity. Retain only the
// selected bars, using its latency-compensated downbeat and sample clock.
export class ScoreRecording {
  private readonly data: Int16Array
  private length = 0
  readonly limited: boolean

  constructor(
    private readonly originMs: number,
    durationMs: number,
  ) {
    this.limited = durationMs > limit * 1000
    this.data = new Int16Array(Math.ceil(Math.min(limit, durationMs / 1000) * rate - 1e-7))
  }

  write(block: Float32Array, startMs: number, sampleRate: number) {
    if (this.length === this.data.length) return
    const offset = (startMs - this.originMs) / 1000
    if (offset >= this.data.length / rate || offset + block.length / sampleRate <= 0) return
    this.length = copyInput(this.data, block, sampleRate, offset)
  }

  get elapsed() {
    return this.length / rate
  }
  get complete() {
    return this.length === this.data.length
  }
  get audio() {
    if (!this.length || (!this.complete && this.elapsed < 0.25)) return
    return this.data.subarray(0, this.length)
  }
}
