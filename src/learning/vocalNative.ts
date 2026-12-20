import { invoke, isTauri } from '@tauri-apps/api/core'
import { type VocalNote, vocalSeconds } from './vocalImport'
import { refineNotes } from './vocalRefine'

export type Capabilities = { mdx: boolean; game: boolean; full: boolean; tiny: boolean; reason: string }
const absent = (reason: string): Capabilities => ({
  mdx: false,
  game: false,
  full: false,
  tiny: false,
  reason,
})
export async function vocalCapabilities(): Promise<Capabilities> {
  if (!isTauri()) return absent('浏览器预览使用轻量分析')
  try {
    return await invoke<Capabilities>('vocal_capabilities')
  } catch {
    return absent('未能检查本机模型')
  }
}
type Result = {
  notes: VocalNote[]
  track: [number, number, number][]
  leadFrames: number
  detail: string
  failed?: [number, number][]
}
// Keep all successful note boundaries. A sustained pitch may cross the
// boundaries of failed pieces, so clip it to the missing intervals only.
function recoverPieces(notes: VocalNote[], fill: VocalNote[], failed: [number, number][]) {
  const gaps: [number, number][] = []
  for (const [a, b] of [...failed].sort((x, y) => x[0] - y[0])) {
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue
    const prior = gaps.at(-1)
    if (prior && a <= prior[1]) prior[1] = Math.max(b, prior[1])
    else gaps.push([a, b])
  }
  const recovered: VocalNote[] = []
  let kept = 0,
    candidate = 0,
    cursor = 0
  for (const [a, b] of gaps) {
    cursor = Math.max(cursor, a)
    while (cursor < b && candidate < fill.length) {
      const original = notes[kept]
      if (original && original.start <= cursor) {
        cursor = Math.max(cursor, original.end)
        kept++
        continue
      }
      const note = fill[candidate]
      if (note.end <= cursor) {
        candidate++
        continue
      }
      const start = Math.max(cursor, note.start)
      const end = Math.min(b, note.end, original?.start ?? b)
      if (end - start >= 0.02 - 1e-8)
        recovered.push({
          start,
          end,
          midi: note.midi,
          confidence: Math.min(0.5, note.confidence ?? 0.5),
        })
      cursor = end
    }
  }
  return [...notes, ...recovered].sort((a, b) => a.start - b.start)
}

// WKWebView serializes JS numbers as text. Send PCM chunks as little-endian
// float32, never as a song-sized JSON array, file path or temporary file.
export async function analyzeVocal(
  source: AudioBuffer,
  mode: 'mix' | 'dry',
  a4: number,
  signal: AbortSignal,
  progress: (fraction: number, stage: string) => void,
): Promise<{ notes: VocalNote[]; lead?: AudioBuffer; detail: string }> {
  signal.throwIfAborted()
  if (
    source.sampleRate !== 44100 ||
    source.numberOfChannels < 1 ||
    source.numberOfChannels > 2 ||
    !source.length ||
    source.length > 44100 * vocalSeconds
  )
    throw Error('分析需要 44.1 kHz 单声道或立体声输入。')
  const id = crypto.randomUUID()
  const stop = () => invoke('vocal_cancel', { id }).catch(() => {})
  let polling = false
  let timer: ReturnType<typeof setInterval> | undefined
  const left = source.getChannelData(0),
    right = source.numberOfChannels === 2 ? source.getChannelData(1) : left
  try {
    progress(0, '准备本地分析')
    await invoke('vocal_begin', { id, mode, frames: source.length })
    signal.addEventListener('abort', stop, { once: true })
    const chunk = 131072
    for (let pos = 0; pos < left.length; pos += chunk) {
      signal.throwIfAborted()
      const count = Math.min(chunk, left.length - pos)
      const stereo = new Float32Array(2 * count)
      for (let i = 0; i < count; i++) {
        stereo[2 * i] = left[pos + i]
        stereo[2 * i + 1] = right[pos + i]
      }
      await invoke('vocal_chunk', new Uint8Array(stereo.buffer), {
        headers: { 'x-vocal-id': id, 'x-vocal-offset': String(pos) },
      })
      signal.throwIfAborted()
      progress((0.08 * (pos + count)) / left.length, '准备本地分析')
    }
    signal.throwIfAborted()
    timer = setInterval(async () => {
      if (polling || signal.aborted) return
      polling = true
      try {
        const [fraction, stage] = await invoke<[number, string]>('vocal_progress', { id })
        if (!signal.aborted && timer !== undefined) progress(0.08 + 0.86 * fraction, stage)
      } catch {
        /* Completion and cancellation can race a status request. */
      } finally {
        polling = false
      }
    }, 250)
    const result = await invoke<Result>('vocal_analyze', { id })
    clearInterval(timer)
    timer = undefined
    signal.throwIfAborted()
    progress(0.94, '核对音符')
    // With partial failures, even a piece that returned zero notes may
    // have heard a real rest. Restrict fallback to the failed pieces.
    const partial = result.failed?.length && result.track.length
    let notes =
      partial && !result.notes.length
        ? []
        : refineNotes(result.notes, result.track, source.duration, a4, mode)
    if (partial && result.failed) {
      notes = recoverPieces(notes, refineNotes([], result.track, source.duration, a4), result.failed)
    }
    if (!notes.length) throw Error('增强分析未检出稳定旋律。')
    let lead: AudioBuffer | undefined
    if (mode === 'mix' && result.leadFrames > 0) {
      if (Math.abs(result.leadFrames - source.duration * 16000) > 2) throw Error('人声时间轴不完整。')
      lead = new AudioBuffer({ numberOfChannels: 1, sampleRate: 16000, length: result.leadFrames })
      const pcm = lead.getChannelData(0)
      for (let start = 0; start < pcm.length; start += chunk) {
        signal.throwIfAborted()
        const frames = Math.min(chunk, pcm.length - start)
        const bytes = await invoke<ArrayBuffer>('vocal_preview', { id, start, frames })
        signal.throwIfAborted()
        const data = new Float32Array(bytes)
        if (data.length !== frames) throw Error('人声片段不完整。')
        pcm.set(data, start)
        progress(0.94 + (0.06 * (start + frames)) / pcm.length, '准备人声试听')
      }
    }
    signal.throwIfAborted()
    return { notes, lead, detail: result.detail }
  } finally {
    clearInterval(timer)
    timer = undefined
    signal.removeEventListener('abort', stop)
    await stop()
  }
}
