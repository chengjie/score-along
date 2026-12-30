import { tr } from '../i18n'
import { nativeError, nativeMessage } from '../i18n/native'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { type VocalNote, vocalSeconds } from './vocalImport'
import { refineNotes } from './vocalRefine'
import { analyzeRhythm, type Rhythm } from './vocalRhythm'
import { recheckMix } from './vocalRecheck'
import { confirmMelody } from './vocalConsensus'

// A successful separation can yield silence or no stable melody. Running
// pitch detection on the full mix again would transcribe the backing instead.
export class NoVocalMelody extends Error {}

export type Capabilities = {
  source?: 'installed' | 'bundled' | 'none'
  mdx: boolean
  game: boolean
  full: boolean
  tiny: boolean
  reason: string
  preview?: boolean
}
const absent = (reason: string): Capabilities => ({
  mdx: false,
  game: false,
  full: false,
  tiny: false,
  reason,
})
export async function vocalCapabilities(): Promise<Capabilities> {
  if (!isTauri()) return { ...absent(tr('vocalNative.browserPreviewUsesBasicAnalysis')), preview: true }
  try {
    const caps = await invoke<Capabilities>('vocal_capabilities')
    return { ...caps, reason: nativeMessage(caps.reason) }
  } catch (e) {
    return absent(nativeMessage(e, tr('vocalNative.couldnTCheckLocalModels')))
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
): Promise<{
  notes: VocalNote[]
  beforeReview?: VocalNote[]
  original?: { notes: VocalNote[]; beforeReview?: VocalNote[] }
  rhythm?: Rhythm
  lead?: AudioBuffer
  detail: string
}> {
  signal.throwIfAborted()
  if (
    source.sampleRate !== 44100 ||
    source.numberOfChannels < 1 ||
    source.numberOfChannels > 2 ||
    !source.length ||
    source.length > 44100 * vocalSeconds
  )
    throw Error(tr('vocalNative.analysisRequiresMonoOrStereoAudio'))
  const id = crypto.randomUUID()
  const stop = () => invoke('vocal_cancel', { id }).catch(() => {})
  let polling = false
  let timer: ReturnType<typeof setInterval> | undefined
  const left = source.getChannelData(0),
    right = source.numberOfChannels === 2 ? source.getChannelData(1) : left
  try {
    progress(0, tr('vocalNative.preparingLocalAnalysis'))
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
      progress((0.08 * (pos + count)) / left.length, tr('vocalNative.preparingLocalAnalysis'))
    }
    signal.throwIfAborted()
    timer = setInterval(async () => {
      if (polling || signal.aborted) return
      polling = true
      try {
        const [fraction, stage] = await invoke<[number, string]>('vocal_progress', { id })
        if (!signal.aborted && timer !== undefined)
          progress(0.08 + 0.86 * fraction, nativeMessage(stage))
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
    progress(0.94, tr('vocalNative.checkingNotes'))
    if (!result.track.length && !result.notes.length)
      throw new NoVocalMelody(tr('vocalNative.enhancedAnalysisFoundNoStableMelody'))
    let lead: AudioBuffer | undefined
    if (mode === 'mix' && result.leadFrames > 0) {
      if (Math.abs(result.leadFrames - source.duration * 16000) > 2)
        throw Error(tr('vocalNative.incompleteVocalTimeline'))
      lead = new AudioBuffer({ numberOfChannels: 1, sampleRate: 16000, length: result.leadFrames })
      const pcm = lead.getChannelData(0)
      for (let start = 0; start < pcm.length; start += chunk) {
        signal.throwIfAborted()
        const frames = Math.min(chunk, pcm.length - start)
        const bytes = await invoke<ArrayBuffer>('vocal_preview', { id, start, frames })
        signal.throwIfAborted()
        const data = new Float32Array(bytes)
        if (data.length !== frames) throw Error(tr('vocalNative.incompleteVocalClip'))
        pcm.set(data, start)
        progress(0.94 + (0.05 * (start + frames)) / pcm.length, tr('vocalNative.preparingVocalPreview'))
      }
    }
    signal.throwIfAborted()
    // With partial failures, even a piece that returned zero notes may
    // have heard a real rest. Restrict fallback to the failed pieces.
    const partial = result.failed?.length && result.track.length
    const audio = {
      left,
      right: right === left ? undefined : right,
      lead: lead?.getChannelData(0),
      deferOctaves: !!lead && !partial && !!result.notes.length && !!result.track.length,
    }
    let notes =
      partial && !result.notes.length
        ? []
        : refineNotes(result.notes, result.track, source.duration, a4, mode, audio)
    if (partial && result.failed) {
      const fill = refineNotes([], result.track, source.duration, a4, mode, audio)
      notes = recoverPieces(notes, fill, result.failed)
    }
    if (!notes.length) throw new NoVocalMelody(tr('vocalNative.enhancedAnalysisFoundNoStableMelody'))
    // The native report joins method names and model warnings with " / ".
    const detail = result.detail
      .split(' / ')
      .map((method) => nativeMessage(method))
      .join(' / ')
    if (audio.deferOctaves) progress(0.99, tr('vocalNative.checkingNotes'))
    const reviewed =
      audio.deferOctaves && audio.lead
        ? await recheckMix(notes, result.track, audio.lead, a4, signal, audio, (events) =>
            analyzeRhythm(source, events, signal, (p) =>
              progress(0.99 + 0.005 * p, tr('vocalImport.detectingRhythm')),
            ),
          )
        : { notes }
    signal.throwIfAborted()
    if (audio.lead && 'original' in reviewed && reviewed.original) {
      progress(0.996, tr('vocalNative.checkingNotes'))
      const prior = reviewed.notes
      const started = performance.now()
      const checked = await confirmMelody(prior, audio.lead, audio, a4, signal, (ticks) =>
        invoke<[number, number][]>('vocal_witness', { id, ticks }).catch(() => []),
      )
      if (typeof window !== 'undefined' && '__studioMusicCheck' in window) {
        // Isolated launch checks report counts only, never notes or audio.
        const pending = (events: VocalNote[]) => events.filter((n) => n.risk !== 'pass').length
        const changed = checked.filter((n, i) => n.midi !== prior[i].midi)
        const same =
          checked.length === prior.length &&
          checked.every((n, i) => n.start === prior[i].start && n.end === prior[i].end)
        if (!same || changed.some((n) => n.risk === 'pass'))
          throw Error('Review changed protected events')
        const stats = {
          before: pending(prior),
          after: pending(checked),
          corrections: changed.length,
          retained: checked.length,
          ms: Math.round(performance.now() - started),
        }
        await invoke('mounted', { stage: 'library consensus ' + JSON.stringify(stats) })
      }
      if (!reviewed.beforeReview && checked.some((n, i) => n.midi !== prior[i].midi))
        reviewed.beforeReview = notes
      reviewed.notes = checked
    }
    signal.throwIfAborted()
    if (lead) progress(1, tr('vocalNative.checkingNotes'))
    return { ...reviewed, lead, detail }
  } catch (e) {
    if (e instanceof NoVocalMelody) throw e
    const reason = e instanceof Error ? e.message : e
    if (reason === '未检测到可分析的人声' || reason === '未识别到稳定的演唱音符')
      throw new NoVocalMelody(nativeMessage(reason))
    throw nativeError(e)
  } finally {
    clearInterval(timer)
    timer = undefined
    signal.removeEventListener('abort', stop)
    await stop()
  }
}
