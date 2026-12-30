// Offline evaluation. Run through vocal::tests::paired_benchmark, not directly.
// stdout/stdin are a private binary pipe to the test process. Neither notes
// nor waveforms are logged, played, cached, or included in benchmark results.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createServer } from 'vite'
import {
  protectedOnsets,
  melodyIntegrity,
  contourMetrics,
  noteMetrics,
  separationMetrics,
} from './vocal-metrics.mjs'

if (process.stdout.isTTY || process.stdin.isTTY || !process.env.SCOREALONG_VOICE_CASES)
  throw Error('Run inside the native benchmark harness')
const manifest = resolve(process.argv[2])
const dir = dirname(manifest)
const entries = JSON.parse(readFileSync(manifest, 'utf8'))
const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
const { isolateLead, trackMelody } = await server.ssrLoadModule('/src/learning/vocalImport.ts')
const { refineNotes } = await server.ssrLoadModule('/src/learning/vocalRefine.ts')
const { analyzeRhythm } = await server.ssrLoadModule('/src/learning/vocalRhythm.ts')
const { recheckMix } = await server.ssrLoadModule('/src/learning/vocalRecheck.ts')
const { confirmMelody } = await server.ssrLoadModule('/src/learning/vocalConsensus.ts')
const { reviewRisk, reviewPhrases } = await server.ssrLoadModule('/src/learning/vocalReview.ts')
// Optionally compare a previous snapshot of just the two TS modules on
// identical model outputs. The Rust models must match across versions.
const base = process.env.SCOREALONG_VOICE_BASE
const previous = base ? await server.ssrLoadModule(base + '/vocalImport.ts') : null
const prevRef = base ? await server.ssrLoadModule(base + '/vocalRefine.ts') : null
const signal = new AbortController().signal
const stream = process.stdin[Symbol.asyncIterator]()
let pending = Buffer.alloc(0)
async function read(n) {
  const out = Buffer.allocUnsafe(n)
  for (let i = 0; i < n;) {
    if (!pending.length) {
      const { value, done } = await stream.next()
      if (done) throw Error('Native benchmark ended early')
      pending = value
    }
    const count = pending.copy(out, i, 0, Math.min(n - i, pending.length))
    pending = pending.subarray(count)
    i += count
  }
  return out
}
const bytes = (x) => Buffer.from(x.buffer, x.byteOffset, x.byteLength)
const floats = (b) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
function pcm(input, to, from = 44100, channel) {
  if (from === to && typeof input !== 'string') return input
  const file = typeof input === 'string'
  const args = file
    ? ['-i', resolve(dir, input)]
    : ['-f', 'f32le', '-ar', String(from), '-ac', '1', '-i', 'pipe:0']
  return floats(
    execFileSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-nostdin',
        ...args,
        ...(channel === undefined ? [] : ['-af', 'pan=mono|c0=c' + channel]),
        '-t',
        '600',
        '-ac',
        '1',
        '-ar',
        String(to),
        '-f',
        'f32le',
        'pipe:1',
      ],
      { input: file ? undefined : bytes(input), maxBuffer: 120 * 1024 * 1024 },
    ),
  )
}
function rms(x) {
  let power = 0
  for (const s of x) power += s * s
  return Math.sqrt(power / x.length)
}
function reference(row) {
  if (!row.labels) return null
  const data = row.member
    ? execFileSync('unzip', ['-p', resolve(dir, row.labels), row.member], { encoding: 'utf8' })
    : readFileSync(resolve(dir, row.labels), 'utf8')
  if (!data.trim()) return null
  return data
    .trim()
    .split(/\r?\n/)
    .map((l) => {
      const [start, hz, length] = l.split(',').map(Number)
      return { start, end: start + length, midi: 69 + 12 * Math.log2(hz / 440) }
    })
}
async function witness(ticks) {
  const request = Buffer.alloc(8 + 4 * ticks.length)
  request.writeUInt32LE(0xffffffff)
  request.writeUInt32LE(ticks.length, 4)
  ticks.forEach((t, i) => request.writeUInt32LE(t, 8 + i * 4))
  process.stdout.write(request)
  const len = (await read(4)).readUInt32LE()
  return JSON.parse((await read(len)).toString())
}
async function native(input, mix) {
  const frame = Buffer.alloc(5)
  frame.writeUInt32LE(input.length)
  frame[4] = +mix
  process.stdout.write(frame)
  const stereo = new Float32Array(input.length * 2)
  for (let i = 0; i < input.length; i++) stereo[i * 2] = stereo[i * 2 + 1] = input[i]
  process.stdout.write(bytes(stereo))
  const len = (await read(4)).readUInt32LE()
  const result = JSON.parse((await read(len)).toString())
  const lead = floats(await read(result.leadFrames * 4))
  if (
    result.failed.length ||
    !result.detail.includes('GAME Small') ||
    !result.detail.includes('CREPE Full')
  )
    throw Error('Incomplete model run')
  if (mix && (!result.detail.includes('UVR') || !lead.length)) throw Error('Missing separation')
  const initial = refineNotes(
    result.notes,
    result.track,
    input.length / 44100,
    440,
    mix ? 'mix' : 'dry',
    mix ? { lead, left: input, deferOctaves: true } : { left: input },
  )
  let beforeReduction
  const {
    notes,
    original,
    rhythm: grid,
  } = mix
    ? await recheckMix(
        initial,
        result.track,
        lead,
        440,
        signal,
        { left: input },
        (events) => {
          return analyzeRhythm(
            {
              sampleRate: 44100,
              numberOfChannels: 1,
              length: input.length,
              duration: input.length / 44100,
              getChannelData: () => input,
            },
            events,
            signal,
          )
        },
        (events) => {
          beforeReduction = events.map((n) => ({ ...n }))
        },
      )
    : { notes: initial }
  if (!notes.length) throw Error('Enhanced analysis would fall back')
  const checked = original
    ? await confirmMelody(notes, lead, { left: input }, 440, signal, witness)
    : notes
  return {
    lead,
    notes: checked,
    beforeConsensus: notes,
    original,
    beforeReduction,
    grid,
    detail: result.detail,
    raw: result.notes,
    track: result.track,
  }
}
function evaluate(notes, refNotes, truth, mix, lead, paired) {
  if (!notes.length) throw Error('No estimated notes')
  const output = {
    pred: notes.length,
    uncertain: notes.filter((n) => reviewRisk(n) !== 'pass').length,
    urgent: notes.filter((n) => reviewRisk(n) === 'high').length,
    phrases: reviewPhrases(notes).length,
  }
  if (refNotes) Object.assign(output, noteMetrics(refNotes, notes))
  if (lead?.length) {
    const n = Math.min(truth.length, mix.length, lead.length)
    if (Math.max(truth.length, mix.length, lead.length) - n > 2) throw Error('Unaligned output')
    Object.assign(
      output,
      separationMetrics(truth.subarray(0, n), lead.subarray(0, n), mix.subarray(0, n)),
    )
    if (!paired) {
      output.mixSiSdr = null
      output.siSdri = null
    }
  }
  return output
}
try {
  for (const row of entries) {
    if (row.karaoke && (row.paired || row.voice || row.mode === 'dry' || row.proxy || !row.contour))
      throw Error('Expected a paired karaoke recording and semitone contour')
    const paired = !!(row.karaoke || row.paired)
    const ref = row.karaoke ? pcm(row.karaoke, 44100, 44100, 1) : pcm(row.voice, 44100)
    const input = ref.slice()
    // Two synchronous channels from the SAME take. Equal-RMS mono observation,
    // both estimators get the identical samples and no ground-truth side channel.
    if (paired) {
      const side = row.karaoke ? pcm(row.karaoke, 44100, 44100, 0) : pcm(row.paired, 44100)
      if (Math.abs(side.length - ref.length) > 2 || !rms(side) || !rms(ref))
        throw Error('Unpaired reference')
      const k = rms(ref) / rms(side)
      let peak = 0
      for (let i = 0; i < input.length; i++) {
        input[i] += k * (side[i] ?? 0)
        peak = Math.max(peak, Math.abs(input[i]))
      }
      if (peak > 0.95) for (let i = 0; i < input.length; i++) input[i] *= 0.95 / peak
    }
    const mix = paired || row.mode === 'mix'
    if (row.paired && row.mode === 'dry') throw Error('Unexpected accompaniment for dry input')
    const truth = pcm(ref, 16000),
      observation = pcm(input, 16000)
    const refNotes = reference(row)
    const lite = pcm(input, 22050)
    async function light(api) {
      const cleaned = mix ? await api.isolateLead(lite, undefined, signal) : lite
      const estimate = await api.trackMelody(
        cleaned,
        440,
        signal,
        undefined,
        mix ? 'mix' : 'dry',
        mix ? { left: lite } : undefined,
      )
      return [
        estimate,
        evaluate(
          estimate,
          refNotes,
          truth,
          observation,
          mix ? pcm(cleaned, 16000, 22050) : null,
          paired,
        ),
      ]
    }
    const [estimate, current] = await light({ isolateLead, trackMelody })
    const { lead, notes, original, beforeReduction, beforeConsensus, grid, detail, raw, track } =
      await native(input, mix)
    const enhanced = evaluate(notes, refNotes, truth, observation, lead, paired)
    const result = { id: row.id, seconds: ref.length / 44100, detail, lite: current, enhanced }
    const outputs = { lite: estimate, enhanced: notes }
    if (beforeReduction) {
      const graded = (events) => events.map((n) => ({ ...n, risk: reviewRisk(n) }))
      result.beforeConsensus = evaluate(beforeConsensus, refNotes, truth, observation, lead, paired)
      result.consensusIntegrity = melodyIntegrity(graded(beforeConsensus), graded(notes), refNotes)
      result.integrity = melodyIntegrity(graded(beforeReduction), graded(notes), refNotes)
      result.onsets = protectedOnsets(beforeReduction, notes, lead, grid)
      result.detailOnsets = protectedOnsets(original.notes, notes, lead, grid)
      result.beforeReduction = evaluate(beforeReduction, refNotes, truth, observation, lead, paired)
      outputs.beforeReduction = beforeReduction
    }
    if (original) {
      result.vocalDetail = evaluate(original.notes, refNotes, truth, observation, lead, paired)
      outputs.vocalDetail = original.notes
    }
    if (previous) {
      const [old, summary] = await light(previous)
      const oldNotes = prevRef.refineNotes(
        raw,
        track,
        input.length / 44100,
        440,
        mix ? 'mix' : 'dry',
        mix ? { lead, left: input } : { left: input },
      )
      result.beforeLite = summary
      result.beforeEnhanced = evaluate(oldNotes, refNotes, truth, observation, lead, paired)
      Object.assign(outputs, { beforeLite: old, beforeEnhanced: oldNotes })
    }
    if (row.contour) {
      const contour = readFileSync(resolve(dir, row.contour), 'utf8').trim().split(/\s+/).map(Number)
      if (Math.abs((contour.length + 1) * 0.02 - result.seconds) > 0.0201)
        throw Error('Contour does not align')
      for (const [name, list] of Object.entries(outputs)) {
        result[name].contour = contourMetrics(
          contour,
          list,
          name.toLowerCase().includes('enhanced') ? track : null,
        )
      }
    }
    if (row.proxy) {
      if (row.labels) throw Error('Cannot mix automatic and manual references')
      result.proxy = JSON.parse(
        execFileSync(
          process.env.SCOREALONG_PRAAT_PYTHON ?? 'python3',
          ['scripts/vocal-praat.py', resolve(dir, row.voice)],
          { input: JSON.stringify(outputs), encoding: 'utf8' },
        ),
      )
    }
    console.error('VOCAL_METRICS ' + JSON.stringify(result))
  }
  process.stdout.write(Buffer.alloc(4))
} finally {
  await server.close()
  process.stdin.destroy()
}
