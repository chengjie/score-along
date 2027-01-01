import { validate } from './musicState'
import { musicRead } from './musicStore'
import type { Song, SongStems } from './musicTypes'

const pair = ['vocals', 'instrumental'] as const
export const stemParts = [...pair, 'harmony'] as const
export type StemPart = (typeof stemParts)[number]
export const stemPartsFor = (stems: Pick<SongStems, 'engine'>): readonly StemPart[] =>
  stems.engine === 'trio' ? stemParts : pair
export const stemLength = (stems: SongStems, part: StemPart) => stems[`${part}Bytes`]
export const stemKey = (stems: SongStems, part: StemPart) => stems.id + '.' + part + '.flac'
const rate = 44100

// Check the first metadata block (STREAMINFO) before allocating a decoder.
// All library tracks use stereo signed 16-bit PCM on the original 44.1 kHz clock.
export function checkStem(bytes: Uint8Array, stems: SongStems, part: StemPart) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  validate(
    stemPartsFor(stems).includes(part) &&
      bytes.length === stemLength(stems, part) &&
      bytes.length > 42 &&
      header.getUint32(0) === 0x664c6143 &&
      (header.getUint32(4) & 0x7fffffff) === 34 &&
      header.getUint32(18) === ((rate << 12) | (1 << 9) | (15 << 4)) &&
      header.getUint32(22) === stems.frames,
  )
}

export async function readStemFile(
  song: Song,
  part: StemPart,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
) {
  validate(song.stems)
  const data = await musicRead(song.id, stemKey(song.stems, part), onProgress, signal)
  signal?.throwIfAborted()
  checkStem(data, song.stems, part)
  return data
}
