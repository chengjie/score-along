import { invoke, isTauri } from '@tauri-apps/api/core'
import { PitchDetector } from 'pitchy'
import type { VocalFrame } from './vocal'

export type VocalLiveEvents = {
  frame: (point: VocalFrame, db: number) => void
  detector?: (name: 'tiny' | 'pitchy') => void
}

type Estimate = { time: number; db: number; hz: number | null; deadline: number }
const liveBudget = 70
const coldBudget = 1000
const inRange = (hz: number) => hz >= 60 && hz <= 1600

// Only combine compatible estimates in log-frequency space. A competing
// harmonic (especially an octave) must not pull a clear pitch off target.
function mergePitch(pitchy: number | null, hz: number, confidence: number) {
  if (!inRange(hz) || confidence < 0.65) return pitchy
  if (pitchy === null) return confidence >= 0.9 ? hz : null
  return Math.abs(1200 * Math.log2(hz / pitchy)) < 50 ? Math.sqrt(hz * pitchy) : pitchy
}

export class VocalLive {
  readonly size: number
  private readonly pitchy: PitchDetector<Float32Array>
  private enabled: boolean
  private cold = true
  private busy = false
  private closed = false
  private last = -Infinity
  private timer?: ReturnType<typeof setTimeout>
  private release?: () => void
  private pending: Estimate[] = []
  private next?: Float32Array

  constructor(
    private rate: number,
    private a4: number,
    neural: boolean,
    private events: VocalLiveEvents,
  ) {
    this.size = rate >= 80000 ? 4096 : 2048
    this.pitchy = PitchDetector.forFloat32Array(this.size)
    this.enabled = neural && Number.isInteger(rate) && rate >= 16000 && rate <= 192000 && isTauri()
    this.events.detector?.(this.enabled ? 'tiny' : 'pitchy')
  }

  push(samples: Float32Array, time: number) {
    if (this.closed || !Number.isFinite(time) || time < 0 || time <= this.last) return
    this.last = time
    let power = 0
    for (const v of samples) {
      if (Math.abs(v) > 16) {
        power = NaN
        break
      }
      power += v * v
    }
    const db =
      samples.length === this.size && Number.isFinite(power)
        ? Math.round(10 * Math.log10(Math.max(1e-10, power / this.size)))
        : -100
    const voiced = db >= -48
    const [hz, clarity] = voiced ? this.pitchy.findPitch(samples, this.rate) : [0, 0]
    const point: Estimate = {
      time,
      db,
      hz: clarity >= 0.88 && inRange(hz) ? hz : null,
      deadline: performance.now() + liveBudget,
    }
    if (!this.enabled || (this.busy && !this.pending.length)) return this.emit(point)
    if (this.busy) {
      // A worklet packet often contains two hops. Keep scalar fallbacks in
      // capture order and just one extra window, even on slow machines.
      this.pending.push(point)
      if (this.pending.length >= 8 || time - this.pending[0].time >= liveBudget / 1000) {
        this.flush()
      } else {
        this.next = voiced ? samples.slice() : undefined
      }
    } else if (voiced) {
      void this.detect(samples, point)
    } else {
      this.emit(point)
    }
  }

  private emit({ time, db, hz }: Estimate) {
    if (this.closed) return
    const midi = hz === null ? null : 69 + 12 * Math.log2(hz / this.a4)
    this.events.frame({ time, midi }, db)
  }

  // Flush Pitchy estimates before scoring, including a pending last syllable.
  flush() {
    this.next = undefined
    const rows = this.pending
    this.pending = []
    for (const row of rows) this.emit(row)
  }

  stop() {
    this.closed = true
    this.cancelRequest()
    this.pending = []
    this.next = undefined
  }

  private fallback() {
    if (this.closed || !this.enabled) return
    this.cancelRequest()
    this.enabled = false
    this.events.detector?.('pitchy')
    this.flush()
  }

  private cancelRequest() {
    clearTimeout(this.timer)
    this.release?.()
    this.release = undefined
  }

  private async detect(samples: Float32Array, point: Estimate) {
    const wait = point.deadline - performance.now()
    if (wait <= 0) return this.emit(point)
    this.busy = true
    this.pending.push(point)
    this.timer = setTimeout(() => {
      if (!this.cold) return this.fallback()
      // Cold model initialization can take longer than one display frame.
      // Keep emitting Pitchy while it loads, without issuing further calls.
      this.timer = setTimeout(() => this.fallback(), coldBudget - liveBudget)
      this.flush()
    }, wait)
    // IPC itself cannot be aborted. Detach the session from an unresponsive
    // command on timeout or stop, so it cannot retain the recording callbacks.
    const cancelled = new Promise<undefined>((resolve) => {
      this.release = () => resolve(undefined)
    })
    let result: number[] | undefined
    try {
      result = await Promise.race([
        invoke<number[]>('vocal_live', { samples: Array.from(samples), rate: this.rate }),
        cancelled,
      ])
    } catch {
      return this.fallback()
    }
    if (this.closed || !this.enabled) return
    clearTimeout(this.timer)
    this.release = undefined
    const late = performance.now() - point.deadline
    if (
      !Array.isArray(result) ||
      result.length !== 2 ||
      !result.every(Number.isFinite) ||
      result[0] < 0 ||
      result[1] < 0 ||
      result[1] > 1 ||
      late > (this.cold ? coldBudget - liveBudget : 0)
    )
      return this.fallback()
    this.busy = false
    this.cold = false
    if (late > 0 || !this.pending.length) return this.flush()
    point.hz = mergePitch(point.hz, result[0], result[1])
    const next = this.next
    const newest = next && this.pending.pop()
    this.flush()
    if (next && newest && !this.closed) void this.detect(next, newest)
  }
}
