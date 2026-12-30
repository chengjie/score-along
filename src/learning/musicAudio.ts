import { tr } from '../i18n'
import { coerceError } from './musicState'
import { analyzeVocal, NoVocalMelody, vocalCapabilities } from './vocalNative'
import { analyzeRhythm } from './vocalRhythm'
import { isolateLead, trackMelody, vocalRate, vocalSeconds } from './vocalImport'
import { makeSession } from './musicState'
import type { Engine, Mode, Options } from './musicTypes'
import manifest from '../../src-tauri/vocal-models.json?raw'

export type Update = (fraction: number, stage: string) => void
export async function digest(bytes: Uint8Array) {
  const buffer =
    bytes.buffer instanceof ArrayBuffer &&
    !bytes.byteOffset &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (x) =>
    x.toString(16).padStart(2, '0'),
  ).join('')
}

export const signatureFor = async (engine: Engine, options: Options) =>
  [
    engine === 'native' && options.mode === 'mix' ? 'melody-5' : 'melody-4',
    options.mode,
    options.a4,
    engine,
    engine === 'native' ? await digest(new TextEncoder().encode(manifest)) : 'local',
  ].join('/')

export async function engineFor({ mode, method }: Options) {
  if (method === 'lite') return 'lite'
  const c = await vocalCapabilities()
  return (c.game || c.full) && (mode === 'dry' || c.mdx) ? 'native' : 'lite'
}

export function probeDuration(file: File) {
  return new Promise<number>((resolve, reject) => {
    const audio = new Audio(),
      url = URL.createObjectURL(file)
    const timeout = setTimeout(() => finish(0), 15000)
    function finish(time: number) {
      clearTimeout(timeout)
      audio.onloadedmetadata = audio.onerror = null
      audio.removeAttribute('src')
      audio.load()
      URL.revokeObjectURL(url)
      if (Number.isFinite(time) && time > 0) resolve(time)
      else reject(Error(tr('vocalImport.couldnTReadThisFileCheck')))
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => finish(audio.duration)
    audio.onerror = () => finish(0)
    audio.src = url
  })
}

export async function decodeMusic(bytes: Uint8Array) {
  const ctx = new OfflineAudioContext(2, 1, 44100)
  const buffer =
    bytes.buffer instanceof ArrayBuffer &&
    !bytes.byteOffset &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer
  const audio = await ctx.decodeAudioData(buffer)
  if (audio.duration > vocalSeconds || audio.numberOfChannels > 2)
    throw Error(tr('vocalImport.chooseMonoOrStereoAudioUp'))
  return audio
}

async function lightweight(
  original: AudioBuffer,
  mode: Mode,
  a4: number,
  signal: AbortSignal,
  update: Update,
): Promise<Awaited<ReturnType<typeof analyzeVocal>>> {
  const ctx = new OfflineAudioContext(
    original.numberOfChannels,
    Math.ceil(original.duration * vocalRate),
    vocalRate,
  )
  const node = ctx.createBufferSource()
  node.buffer = original
  node.connect(ctx.destination)
  node.start()
  const input = await ctx.startRendering()
  signal.throwIfAborted()
  const left = input.getChannelData(0)
  const right = input.numberOfChannels === 2 ? input.getChannelData(1) : undefined
  const separating = mode === 'mix'
  let mono = left
  let isolated: AudioBuffer | undefined
  if (separating) {
    mono = await isolateLead(left, right, signal, (p) =>
      update(p * 0.6, tr('vocalImport.separatingVocals')),
    )
    signal.throwIfAborted()
    isolated = new AudioBuffer({ length: mono.length, sampleRate: vocalRate, numberOfChannels: 1 })
    isolated.getChannelData(0).set(mono)
  } else if (right) mono = left.map((v, i) => (v + right[i]) / 2)
  const found = await trackMelody(
    mono,
    a4,
    signal,
    (p) => update(separating ? 0.6 + p * 0.4 : p, tr('vocalImport.extractingMelody')),
    mode,
    separating ? { left, right } : undefined,
  )
  const last = found.at(-1)
  if (last) last.end = Math.min(last.end, original.duration)
  return {
    notes: found,
    lead: isolated,
    detail: tr(
      separating ? 'vocalImport.basicAnalysisSpectralSeparation' : 'vocalImport.basicAnalysisSoloVoice',
    ),
  }
}

export async function analyzeSong(
  audio: AudioBuffer,
  options: Options,
  signal: AbortSignal,
  update: Update,
) {
  const { mode, a4 } = options
  let engine: Engine = await engineFor(options)
  let result: Awaited<ReturnType<typeof analyzeVocal>> | undefined
  let warning = options.method === 'auto' && engine === 'lite' ? tr('music.offlineLite') : ''
  const progress: Update = (fraction, stage) => update(0.04 + 0.89 * fraction, stage)
  if (engine === 'native') {
    try {
      result = await analyzeVocal(audio, mode, a4, signal, progress)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof NoVocalMelody) throw error
      warning = coerceError(error) + ' · ' + tr('music.offlineLite')
      engine = 'lite'
    }
  }
  result ??= await lightweight(audio, mode, a4, signal, progress)
  signal.throwIfAborted()
  const beatNotes = result.notes.length ? result.notes : result.original?.notes
  if (!beatNotes?.length) throw Error(tr('vocalImport.noClearSustainedNotesFoundSwitch'))
  if (result.notes.length > 5000 || (result.original?.notes.length ?? 0) > 5000)
    throw Error(tr('vocalImport.moreThan5000NotesShorten'))
  const rhythm =
    result.rhythm ??
    (await analyzeRhythm(audio, beatNotes, signal, (p) =>
      update(0.93 + 0.05 * p, tr('vocalImport.detectingRhythm')),
    ))
  signal.throwIfAborted()
  const session = makeSession(result, rhythm)
  const lead = result.lead
  // Store mono preview samples once per analysis. No model inference on replay.
  const pcm = lead ? new Uint8Array(lead.getChannelData(0).slice().buffer) : undefined
  return {
    engine,
    signature: await signatureFor(engine, options),
    session,
    pcm,
    leadRate: lead?.sampleRate ?? 0,
    warning,
  }
}
