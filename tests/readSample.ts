import { readFileSync } from 'node:fs'
import libflac from 'libflacjs'
import { Decoder } from 'libflacjs/lib/decoder.js'
import { beforeAll, expect } from 'vitest'

const flac = libflac('release.asmjs')
beforeAll(async () => {
  if (!flac.isReady()) await new Promise<void>((resolve) => flac.on('ready', () => resolve()))
})

export function readSample(file: string) {
  const decoder = new Decoder(flac, { verify: true })
  try {
    expect(decoder.decode(readFileSync('public/samples/' + file)), file).toBe(true)
    expect(decoder.metadata, file).toMatchObject({ sampleRate: 44100, channels: 1, bitsPerSample: 16 })
    const pcm = decoder.getSamples(true)
    expect(pcm.length, file).toBe(decoder.metadata!.total_samples * 2)
    return Float32Array.from(
      new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2),
      (x) => x / 32768,
    )
  } finally {
    decoder.destroy()
  }
}
