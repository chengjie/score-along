// The worklet sends mono input only. The output stays silent.
class ReedInput extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frames = new Float32Array(2048)
    this.offset = 0
  }
  process(inputs) {
    const mono = inputs[0][0]
    if (!mono) return true
    if (this.nextFrame !== currentFrame) this.offset = 0
    this.nextFrame = currentFrame + mono.length
    let frame = currentFrame
    for (const x of mono) {
      if (!this.offset) this.start = frame
      frame++
      this.frames[this.offset++] = x
      if (this.offset === this.frames.length) {
        this.port.postMessage({ block: this.frames, frame: this.start })
        this.offset = 0
      }
    }
    return true
  }
}
registerProcessor('reed-input', ReedInput)
