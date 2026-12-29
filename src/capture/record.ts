import { tr } from '../i18n'
import { maxLength, type Monitor } from './monitor'
import { length, minimumFrames, quiet } from './process'
import { scriptInputClock } from '../inputClock'
export type Progress = (seconds: number, peak: number, device: string) => void
type Processor = AudioWorkletNode | ScriptProcessorNode

function microphone(deviceId: string) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw Error(tr('record.microphoneUnavailableInThisEnvironment'))
  return navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      autoGainControl: false,
      noiseSuppression: false,
      echoCancellation: false,
      ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    },
  })
}

async function processor(ctx: AudioContext, signal: AbortSignal): Promise<Processor> {
  let timer = 0
  try {
    // A custom app scheme may neither load the module nor reject addModule.
    await Promise.race([
      ctx.audioWorklet.addModule('/reed-input.js'),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error()), 500)
      }),
    ])
    return new AudioWorkletNode(ctx, 'reed-input', {
      channelCount: 1,
      channelCountMode: 'explicit',
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    })
  } catch (error) {
    if (signal.aborted) throw error
    return ctx.createScriptProcessor(2048, 1, 1)
  } finally {
    clearTimeout(timer)
  }
}

function disconnect(node: Processor) {
  if ('port' in node) {
    node.onprocessorerror = null
    node.port.onmessage = null
    node.port.close()
  } else node.onaudioprocess = null
  node.disconnect()
}

async function collect(
  ctx: AudioContext,
  stream: MediaStream,
  track: MediaStreamTrack,
  signal: AbortSignal,
  progress: Progress,
  monitor?: Monitor,
) {
  const source = ctx.createMediaStreamSource(stream)
  const rate = ctx.sampleRate
  const data = new Float32Array(rate * (monitor ? maxLength : length))
  let node = await processor(ctx, signal)
  let offset = 0,
    idle = 0,
    limit = 0
  let nextFrame: number | undefined
  let abort = () => {}
  try {
    signal.throwIfAborted()
    const endReason = await new Promise<string>((resolve, reject) => {
      let finished = false
      abort = () => {
        finished = true
        reject(new DOMException(tr('captureStudio.cancelRecording'), 'AbortError'))
      }
      signal.addEventListener('abort', abort, { once: true })
      function finish(reason = '') {
        if (finished) return
        finished = true
        if (reason && offset < minimumFrames(rate))
          reject(Error(reason + tr('record.notEnoughUsableAudioRecordAgain')))
        else resolve(reason)
      }
      function waiting() {
        if (track.muted) return tr('record.micTemporarilyMuted')
        if (ctx.state !== 'running') return tr('record.audioInputPausedByTheSystem')
        return ''
      }
      // Once the play cue is visible, restarting the lead-in would measure an
      // ongoing note as room noise. Keep only a usable prefix or ask for a retry.
      function interrupted(reason: string) {
        if (finished) return
        if (offset >= minimumFrames(rate) || (monitor && offset / rate >= quiet)) return finish(reason)
        if (offset > 0) {
          monitor?.reset()
          offset = 0
          nextFrame = undefined
          progress(0, 0, reason + tr('record.stayQuietAndWaitForRecording'))
          arm()
        }
      }
      function fallback() {
        if (finished || !('port' in node)) return
        interrupted(tr('record.recorderChanged'))
        if (finished) return
        try {
          source.disconnect()
          disconnect(node)
          node = ctx.createScriptProcessor(2048, 1, 1)
          connect()
        } catch {
          finish(tr('record.recorderFailedToStart'))
        }
      }
      function arm() {
        clearTimeout(idle)
        const switching = 'port' in node && offset === 0
        idle = window.setTimeout(
          () => {
            if (track.readyState === 'ended') finish(tr('record.inputDeviceDisconnected'))
            else if (switching) fallback()
            else
              finish(
                waiting() ||
                  (offset ? tr('record.micStoppedSendingAudio') : tr('record.noMicDataReceived')),
              )
          },
          switching ? 1200 : offset ? 2200 : 4500,
        )
      }
      function receive(block: Float32Array, frame?: number) {
        if (finished || signal.aborted) return
        if (track.readyState === 'ended') return finish(tr('record.inputDeviceDisconnected'))
        const reason = waiting()
        if (reason) return interrupted(reason)
        // Compare audio frame positions. WebView message delivery may be batched
        // or delayed without any loss on the audio thread.
        if (frame !== undefined && nextFrame !== undefined && Math.abs(frame - nextFrame) > 1) {
          interrupted(tr('native.gapInAudioFrames'))
          if (finished) return
        }
        nextFrame = frame === undefined ? undefined : frame + block.length
        const part = block.subarray(0, data.length - offset)
        data.set(part, offset)
        monitor?.condition(data.subarray(offset, offset + part.length), rate)
        offset += part.length
        let peak = 0
        for (const x of part) peak = Math.max(peak, Math.abs(x))
        const complete = monitor?.inspect(data.subarray(0, offset), rate)
        progress(offset / rate, peak, track.label || tr('inputDevice.systemDefault'))
        if (complete || offset === data.length) finish()
        else arm()
      }
      function connect() {
        if ('port' in node) {
          node.onprocessorerror = fallback
          node.port.onmessage = ({ data }) => receive(data.block, data.frame)
        } else {
          const position = scriptInputClock(ctx)
          node.onaudioprocess = (e) => {
            const block = e.inputBuffer.getChannelData(0)
            receive(block, position(e.playbackTime, block.length))
          }
        }
        source.connect(node).connect(ctx.destination)
        arm()
      }
      track.onended = () => finish(tr('record.inputDeviceDisconnected'))
      track.onmute = () => interrupted(tr('record.micTemporarilyMuted'))
      ctx.onstatechange = () => {
        if (finished || signal.aborted || ctx.state === 'running') return
        interrupted(tr('record.audioInputPausedByTheSystem'))
        if (!finished && ctx.state !== 'closed') void ctx.resume().catch(() => {})
      }
      limit = window.setTimeout(() => finish(tr('record.recordingTooLong')), 12000)
      connect()
      if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    })
    return { data: data.subarray(0, offset), rate, endReason }
  } finally {
    clearTimeout(idle)
    clearTimeout(limit)
    signal.removeEventListener('abort', abort)
    ctx.onstatechange = null
    track.onended = track.onmute = null
    disconnect(node)
  }
}

export async function capture(
  signal: AbortSignal,
  progress: Progress,
  deviceId: string,
  input: (deviceId: string) => Promise<MediaStream> = microphone,
  monitor?: Monitor,
) {
  signal.throwIfAborted()
  const ctx = new AudioContext()
  let stream: MediaStream | undefined
  let raw: Awaited<ReturnType<typeof collect>>
  function close() {
    stream?.getTracks().forEach((t) => t.stop())
    stream = undefined
    if (ctx.state !== 'closed') void ctx.close().catch(() => {})
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    // Request activation in the click handler. A pending resume must not
    // prevent the microphone permission prompt.
    void ctx.resume().catch(() => {})
    stream = await input(deviceId)
    signal.throwIfAborted()
    const track = stream.getAudioTracks()[0]
    if (!track || track.readyState === 'ended') throw Error(tr('record.inputDeviceDisconnected2'))
    if (deviceId && track.getSettings?.().deviceId && track.getSettings().deviceId !== deviceId)
      throw Error(tr('record.selectedDeviceUnavailableChooseAMic'))
    raw = await collect(ctx, stream, track, signal, progress, monitor)
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
  signal.throwIfAborted()
  const { rate, data, endReason } = raw
  if (rate <= 48000 && rate >= 22050) return raw
  const target = new OfflineAudioContext(1, Math.round((data.length * 48000) / rate), 48000)
  const source = target.createBufferSource()
  source.buffer = target.createBuffer(1, data.length, rate)
  source.buffer.copyToChannel(data, 0)
  source.connect(target.destination)
  source.start()
  const rendered = await target.startRendering()
  signal.throwIfAborted()
  return { data: rendered.getChannelData(0), rate: 48000, endReason }
}
