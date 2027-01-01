import { expect, it } from 'vitest'
import { decode, encode } from '../src/learning/archive'
import { makeTape, type Tape } from '../src/learning/tape'

function backup(song: Tape['song']) {
  return encode({
    core: {
      version: 1,
      attempts: [],
      preferences: {
        a4: 440,
        topD: false,
        tolerance: 25,
        low: 48,
        high: 72,
        minutes: 5,
        tone: 'auto',
        dynamics: 'normal',
      },
    },
    local: {},
    items: [{ ...makeTape(new Int16Array(16), '模拟录音', 80), song }],
    banks: [],
  })
}

it('完整备份保留歌曲录音关联，仍兼容无关联的旧录音', async () => {
  const song = { id: 'b'.repeat(64), start: 10, end: 11, speed: 0.85, shift: 1, freeOctave: true }
  expect((await decode(backup(song))).items[0]).toMatchObject({ kind: 'tape', song })
  expect((await decode(backup(undefined))).items[0]).not.toHaveProperty('song')
  await expect(decode(backup({ ...song, id: 'invalid' }))).rejects.toThrow()
  await expect(decode(backup({ ...song, end: 9 }))).rejects.toThrow()
  await expect(decode(backup({ ...song, speed: 0 }))).rejects.toThrow()
})
