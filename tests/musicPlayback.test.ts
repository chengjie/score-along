import { afterEach, describe, expect, it, vi } from 'vitest'
import { MusicPlayback } from '../src/learning/musicPlayback'

function playback() {
  const start = vi.fn()
  vi.stubGlobal(
    'AudioBuffer',
    function ({ numberOfChannels = 1, length, sampleRate }: AudioBufferOptions) {
      const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
      return {
        length,
        sampleRate,
        numberOfChannels,
        duration: length / sampleRate,
        getChannelData: (i: number) => data[i],
      }
    },
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('AudioContext', function () {
    return {
      state: 'running',
      currentTime: 0,
      async close() {},
      createBufferSource() {
        return {
          connect() {},
          disconnect() {},
          stop() {},
          start(this: AudioBufferSourceNode) {
            start(this.buffer)
          },
        }
      },
    }
  })
  const files: Blob[] = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
    files.push(file as Blob)
    return 'blob:' + files.length
  })
  const player = new MusicPlayback()
  const options = {
    buffer: new AudioBuffer({ sampleRate: 44100, length: 44100 * 5, numberOfChannels: 2 }),
    subtract: new AudioBuffer({ sampleRate: 16000, length: 16000 * 5 }),
    a4: 440,
    start: 0,
    finish: vi.fn(),
    move: vi.fn(),
    failure: vi.fn(),
  }
  const play = (audition: 'voice' | 'backing', rate: number, end = 1) =>
    player.start({
      ...options,
      end,
      melody: { audition, rate, notes: [], timing: { bpm: 120, meter: '4/4', downbeat: 0, fifths: 0 } },
    })
  return { player, play, options, start, files }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('分离声源播放', () => {
  it('慢放生成原采样率的单声道人声，循环复用同一范围，切换伴奏时更换成立体声', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.stubGlobal('Audio', function () {
      return { async play() {}, pause() {}, removeAttribute() {}, load() {} }
    })
    const { player, play, options, files } = playback()
    await play('voice', 0.75)
    await play('voice', 0.5)
    expect(files).toHaveLength(1)
    await play('backing', 0.75)
    expect(files).toHaveLength(2)
    for (const [i, file] of files.entries()) {
      const view = new DataView(await file.arrayBuffer())
      expect(view.getUint16(22, true)).toBe(i + 1)
      expect(view.getUint32(24, true)).toBe(44100)
      expect(view.getUint32(40, true)).toBe(44100 * (i + 1) * 2)
    }
    expect(revoke).toHaveBeenCalledWith('blob:1')
    expect(options.failure).not.toHaveBeenCalled()
    player.close()
    expect(revoke).toHaveBeenCalledWith('blob:2')
  })

  it('原速人声分块预取可中断，切换时旧慢放请求不会创建媒体文件', async () => {
    const { player, play, options, start, files } = playback()
    const first = play('voice', 1, 5)
    const slow = play('voice', 0.75, 5)
    await play('backing', 1)
    await Promise.all([first, slow])
    expect(start).toHaveBeenCalledTimes(2)
    expect(start.mock.calls[0][0]).toMatchObject({
      sampleRate: 44100,
      numberOfChannels: 1,
      length: 4 * 44100,
    })
    expect(start.mock.calls[1][0]).toMatchObject({ numberOfChannels: 2 })
    expect(files).toHaveLength(0)
    expect(options.failure).not.toHaveBeenCalled()
    expect(options.finish).not.toHaveBeenCalled()
    player.close()
  })
})
