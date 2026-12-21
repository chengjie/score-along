// ScriptProcessor reports when the *output* will play, not when input started.
// Use it only to check the cadence. Anchor the first input buffer to the audio
// clock and advance by samples so callback jitter cannot move the recording.
export function scriptInputClock(ctx: AudioContext) {
  let next = 0
  let previous: number | undefined
  let previousOutput = 0
  return (playbackTime: number, length: number) => {
    const now = ctx.currentTime
    if (previous === undefined) {
      next = Math.max(0, Math.round(now * ctx.sampleRate) - length)
    } else {
      // Some engines omit playbackTime on startup. Never subtract timestamps
      // from different clocks when switching to or from this fallback.
      const elapsed =
        playbackTime > 0 && previousOutput > 0 ? playbackTime - previousOutput : now - previous
      const delta = Math.round(elapsed * ctx.sampleRate) - length
      if (Math.abs(delta) >= length / 2) next += delta
    }
    const frame = next
    next += length
    previous = now
    previousOutput = playbackTime
    return frame
  }
}
