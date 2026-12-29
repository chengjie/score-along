import { tr } from '../i18n'
import { nativeError } from '../i18n/native'
import { invoke } from '@tauri-apps/api/core'
import { maxLength, type Monitor } from './monitor'
import { minimumFrames } from './process'
import type { Progress } from './record'
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
// Keep the native queue independent of rendering, then drain each block once.
export async function nativeCapture(
  signal: AbortSignal,
  progress: Progress,
  device: number,
  name: string,
  monitor: Monitor,
) {
  const token = crypto.randomUUID()
  const rate = 48000
  const data = new Float32Array(rate * maxLength)
  let offset = 0,
    endReason = ''
  const close = () => invoke('capture_close', { token }).catch(() => {})
  try {
    signal.throwIfAborted()
    let permission = await invoke<number>('capture_permission', { request: true })
    while (permission === 0) {
      await delay(100)
      signal.throwIfAborted()
      permission = await invoke<number>('capture_permission', { request: false })
    }
    signal.throwIfAborted()
    if (permission !== 1)
      throw new DOMException(tr('native.insufficientPermissions'), 'NotAllowedError')
    await invoke('capture_open', { token, device })
    signal.throwIfAborted()
    signal.addEventListener('abort', close, { once: true })
    let last = performance.now()
    let complete = false
    while (!complete && offset < data.length) {
      signal.throwIfAborted()
      const requestedAt = performance.now()
      let read: [number[], boolean]
      try {
        read = await invoke<[number[], boolean]>('capture_read', { token, offset })
      } catch (e) {
        signal.throwIfAborted()
        if (offset < minimumFrames(rate)) throw e
        // A late IPC failure or queue timeout must not throw away validated
        // frames already in this session. Do not retry across a discontinuity.
        endReason = tr('native.coreAudioInputInterrupted')
        break
      }
      const [chunk, gap] = read
      signal.throwIfAborted()
      if (chunk.length === 0) {
        // An empty reply can wait in the WebView while the audio queue fills.
        // Confirm a stall with a read requested after the timeout.
        if (gap || requestedAt - last > (offset ? 1800 : 3500)) {
          endReason = gap ? tr('native.gapInAudioFrames') : tr('native.coreAudioStoppedSendingData')
          if (offset < minimumFrames(rate))
            throw Error(endReason + tr('native.checkTheDeviceAndTryAgain'))
          break
        }
        await delay(22)
        continue
      }
      last = performance.now()
      // IPC can batch four audio buffers. Monitor measures the last 2048
      // frames, so inspect each buffer before counting it as sound or silence.
      const count = Math.min(chunk.length, data.length - offset)
      for (let i = 0; i < count && !complete;) {
        const start = offset
        const end = Math.min(i + 2048, count)
        let peak = 0
        while (i < end) {
          const value = chunk[i++] / 32768
          peak = Math.max(peak, Math.abs(value))
          data[offset++] = value
        }
        monitor.condition(data.subarray(start, offset), rate)
        complete = monitor.inspect(data.subarray(0, offset), rate)
        progress(offset / rate, peak, name)
      }
    }
    return { rate, data: data.subarray(0, offset), endReason }
  } catch (e) {
    throw nativeError(e)
  } finally {
    signal.removeEventListener('abort', close)
    await close()
  }
}
