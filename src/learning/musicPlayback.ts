import { reference } from '../music'
import { clickSound } from './studio'
import { backingBlocks, type Stem } from './musicBacking'
import { yieldAudioWork } from './vocalYield'
import type { Melody } from './musicTypes'

type PlayerOptions = {
  melody: Pick<Melody, 'rate' | 'timing' | 'notes' | 'hearBeat' | 'audition'>
  buffer?: AudioBuffer
  subtract?: AudioBuffer
  a4: number
  start: number
  end: number
  move: (time: number) => void
  finish: () => void
  failure: () => void
}

// The native media player time-stretches audio. Slowing a buffer source
// directly would transpose the very pitch that the user is checking.
// Keep only one URL, and only construct it after choosing slow playback.
function waveFile(buffer: AudioBuffer, length: number) {
  const channels = buffer.numberOfChannels,
    bytes = channels * 2,
    size = bytes * length
  const file = new ArrayBuffer(44 + size)
  const d = new DataView(file)
  const u = new Uint8Array(file)
  u.set(new TextEncoder().encode('RIFF'))
  u.set(new TextEncoder().encode('WAVEfmt '), 8)
  u.set(new TextEncoder().encode('data'), 36)
  d.setUint32(4, size + 36, true)
  d.setUint32(16, 16, true)
  d.setUint16(20, 1, true)
  d.setUint16(22, channels, true)
  d.setUint32(24, buffer.sampleRate, true)
  d.setUint32(28, bytes * buffer.sampleRate, true)
  d.setUint16(32, bytes, true)
  d.setUint16(34, 16, true)
  d.setUint32(40, size, true)
  return file
}

function writeWave(file: ArrayBuffer, buffer: AudioBuffer, first: number, last: number, offset = 0) {
  const d = new DataView(file)
  const channels = buffer.numberOfChannels,
    bytes = channels * 2
  for (let ch = 0; ch < channels; ch++) {
    const data = buffer.getChannelData(ch)
    for (let j = first; j < last; j++) {
      const sample = Math.max(-1, Math.min(1, data[j]))
      d.setInt16(44 + bytes * (offset + j - first) + ch * 2, Math.round(sample * 32767), true)
    }
  }
}

export function pcmWave(buffer: AudioBuffer, first = 0, last = buffer.length) {
  const file = waveFile(buffer, last - first)
  writeWave(file, buffer, first, last)
  return file
}

// Time-stretch the mixed result once. Separate media clocks would drift.
export async function backingWave(
  song: AudioBuffer,
  lead: AudioBuffer,
  first: number,
  last: number,
  current: () => boolean,
  stem: Stem = 'backing',
) {
  // The voice stem is mono even when the original song is stereo.
  let file: ArrayBuffer | undefined
  for (const { start, block } of backingBlocks(song, lead, first, last, stem)) {
    file ??= waveFile(block, last - first)
    writeWave(file, block, 0, block.length, start - first)
    if (start + block.length < last) {
      await yieldAudioWork()
      if (!current()) return
    }
  }
  return file
}

export class MusicPlayback {
  private audio?: AudioContext
  private frame = 0
  private bufferNode?: AudioBufferSourceNode
  private media?: HTMLAudioElement
  private cached?: {
    url: string
    buffer: AudioBuffer
    lead?: AudioBuffer
    stem?: Stem
    first: number
    last: number
  }
  private scheduled = new Set<AudioScheduledSourceNode>()
  private ticket = 0

  stop() {
    this.ticket++
    cancelAnimationFrame(this.frame)
    if (this.bufferNode) {
      this.bufferNode.onended = null
      this.bufferNode.stop()
      this.bufferNode.disconnect()
      this.bufferNode = undefined
    }
    if (this.media) {
      this.media.onended = this.media.onerror = null
      this.media.pause()
      this.media.removeAttribute('src')
      this.media.load()
      this.media = undefined
    }
    for (const node of this.scheduled) {
      node.onended = null
      node.stop()
      node.disconnect()
    }
    this.scheduled.clear()
  }

  close() {
    this.stop()
    if (this.cached) URL.revokeObjectURL(this.cached.url)
    this.cached = undefined
    void this.audio?.close().catch(() => {})
    this.audio = undefined
  }

  async start({
    melody,
    buffer,
    subtract: lead,
    a4,
    start,
    end,
    finish,
    failure,
    move,
  }: PlayerOptions) {
    this.stop()
    const token = this.ticket
    const rate = melody.rate ?? 1
    const stem = lead ? (melody.audition === 'voice' ? 'voice' : 'backing') : undefined
    const stopWith = (fn: () => void) => {
      if (token !== this.ticket) return
      this.stop()
      fn()
    }
    const done = () => stopWith(finish)
    const fail = () => stopWith(failure)
    try {
      const ctx = (this.audio ??= new AudioContext())
      if (ctx.state !== 'running') await ctx.resume()
      if (token !== this.ticket) return
      const until = Math.min(end, buffer?.duration ?? end)
      if (start >= until) return fail()
      let origin = ctx.currentTime
      let offset = 0
      let prefetch: (() => void) | undefined
      if (buffer && lead && rate === 1) {
        const first = Math.floor(start * buffer.sampleRate)
        const last = Math.min(buffer.length, Math.ceil(until * buffer.sampleRate))
        const chunks = backingBlocks(buffer, lead, first, last, stem)
        // Always queue the next block ahead of time on the same audio clock.
        // Do not depend on animation frames when the window is covered.
        const schedule = () => {
          if (token !== this.ticket) return
          try {
            const chunk = chunks.next()
            if (chunk.done) return
            const { start: frame, block } = chunk.value
            const node = ctx.createBufferSource()
            node.buffer = block
            node.connect(ctx.destination)
            this.scheduled.add(node)
            const more = frame + block.length < last
            node.onended = () => {
              this.scheduled.delete(node)
              node.disconnect()
              if (more) schedule()
              else done()
            }
            if (frame === first) origin = ctx.currentTime
            node.start(origin + (frame - first) / block.sampleRate)
            return more
          } catch {
            fail()
          }
        }
        if (schedule()) prefetch = schedule
        if (token !== this.ticket) return
      } else if (buffer && rate === 1) {
        const node = (this.bufferNode = ctx.createBufferSource())
        node.buffer = buffer
        node.connect(ctx.destination)
        node.onended = done
        node.start(origin, start, until - start)
      } else if (buffer) {
        // A two-second loop should never encode a ten-minute stereo file.
        const first = Math.floor(start * buffer.sampleRate)
        const last = Math.min(buffer.length, Math.ceil(until * buffer.sampleRate))
        if (
          this.cached?.buffer !== buffer ||
          this.cached.lead !== lead ||
          this.cached.stem !== stem ||
          this.cached.first > first ||
          this.cached.last < last
        ) {
          if (this.cached) URL.revokeObjectURL(this.cached.url)
          this.cached = undefined
          const wave = lead
            ? await backingWave(buffer, lead, first, last, () => token === this.ticket, stem)
            : pcmWave(buffer, first, last)
          if (!wave || token !== this.ticket) return
          this.cached = {
            buffer,
            lead,
            stem,
            first,
            last,
            url: URL.createObjectURL(new Blob([wave], { type: 'audio/wav' })),
          }
        }
        offset = this.cached.first / buffer.sampleRate
        const media = (this.media = new Audio(this.cached.url))
        media.preservesPitch = true
        media.currentTime = Math.max(0, start - offset)
        media.playbackRate = rate
        media.onended = done
        media.onerror = fail
        await media.play()
        if (token !== this.ticket) return
      }
      const { downbeat, bpm, meter } = melody.timing
      const beat = (meter === '6/8' ? 30 : 60) / bpm
      let nextBeat = Math.ceil((start - downbeat - 1e-6) / beat)
      const notes = melody.notes
      let next = 0
      const track = (node: AudioScheduledSourceNode) => {
        this.scheduled.add(node)
        node.onended = () => {
          this.scheduled.delete(node)
          node.disconnect()
        }
      }
      const update = () => {
        if (token !== this.ticket) return
        const now = ctx.currentTime
        const cursor = this.media ? offset + this.media.currentTime : start + (now - origin) * rate
        if (cursor >= until) {
          done()
          return
        }
        move(cursor)
        const at = (seconds: number) => now + Math.max(0, seconds - cursor) / rate
        const horizon = Math.min(cursor + 0.1 * rate, until)
        if (melody.hearBeat && Number.isFinite(beat) && beat > 0) {
          const n = Math.max(nextBeat, Math.ceil((cursor - downbeat - 0.015) / beat))
          const time = downbeat + n * beat
          if (time < horizon) {
            track(clickSound(ctx, at(time), n % Number(meter[0]) === 0))
            nextBeat = n + 1
          }
        }
        // Preview only the notes already supplied by the current session.
        if (!buffer) {
          while (next < notes.length && notes[next].start < horizon) {
            const note = notes[next++]
            if (note.end <= cursor) continue
            const attack = at(note.start),
              release = at(Math.min(until, note.end))
            const ramp = Math.min(0.012, (release - attack) / 2)
            const osc = ctx.createOscillator(),
              gain = ctx.createGain()
            osc.frequency.value = reference(note.midi, a4)
            gain.gain.setValueAtTime(0, attack)
            gain.gain.linearRampToValueAtTime(0.19, attack + ramp)
            gain.gain.setValueAtTime(0.19, release - ramp)
            gain.gain.linearRampToValueAtTime(0, release)
            osc.connect(gain).connect(ctx.destination)
            track(osc)
            osc.start(attack)
            osc.stop(release)
          }
        }
        this.frame = requestAnimationFrame(update)
      }
      update()
      if (prefetch) {
        // Let pause, seek and source switches interrupt the next render.
        await yieldAudioWork()
        prefetch()
      }
    } catch {
      fail()
    }
  }
}
