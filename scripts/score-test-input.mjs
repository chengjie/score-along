// Runs inside one isolated Playwright page.
export function installTestInput(hz) {
  window.inputHz = hz
  // Count-in is off. Supply a full calibration frame from the first read
  // instead of timing a new oscillator's startup across two audio contexts.
  // Keep the real track lifecycle, pitch detector and grading path.
  window.readFrame = AnalyserNode.prototype.getFloatTimeDomainData
  AnalyserNode.prototype.getFloatTimeDomainData = function (data) {
    const step = (2 * Math.PI * window.inputHz) / this.context.sampleRate
    for (let i = 0; i < data.length; i++) data[i] = 0.25 * Math.sin(i * step)
  }
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext()
    await ctx.resume()
    const bus = ctx.createMediaStreamDestination()
    window.line = bus.stream.getAudioTracks()[0]
    window.inputContext = ctx
    return bus.stream
  }
}
