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
    if (permission !== 1) throw new DOMException('权限不足', 'NotAllowedError')
    await invoke('capture_open', { token, device })
    signal.throwIfAborted()
    signal.addEventListener('abort', close, { once: true })
    let last = performance.now()
    while (offset < data.length) {
      signal.throwIfAborted()
      let read: [number[], boolean]
      try {
        read = await invoke<[number[], boolean]>('capture_read', { token, offset })
      } catch (e) {
        signal.throwIfAborted()
        if (offset < minimumFrames(rate)) throw e
        // A late IPC failure or queue timeout must not throw away validated
        // frames already in this session. Do not retry across a discontinuity.
        endReason = 'Core Audio 输入已中断'
        break
      }
      const [chunk, gap] = read
      signal.throwIfAborted()
      if (chunk.length === 0) {
        if (gap || performance.now() - last > (offset ? 1800 : 3500)) {
          endReason = gap ? '音频帧不连续' : 'Core Audio 停止传送数据'
          if (offset < minimumFrames(rate)) throw Error(endReason + '，请检查设备后重试。')
          break
        }
        await delay(22)
        continue
      }
      last = performance.now()
      let peak = 0
      const start = offset
      for (const value of chunk) {
        peak = Math.max(peak, Math.abs(value / 32768))
        data[offset++] = value / 32768
      }
      monitor.condition(data.subarray(start, offset), rate)
      const complete = monitor.inspect(data.subarray(0, offset), rate)
      progress(offset / rate, peak, name)
      if (complete) break
    }
    return { rate, data: data.subarray(0, offset), endReason }
  } catch (e) {
    throw e instanceof Error ? e : Error(String(e))
  } finally {
    signal.removeEventListener('abort', close)
    await close()
  }
}
