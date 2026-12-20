import { describe, expect, it } from 'vitest'
import { makeSteps } from '../src/learning/phrasing'
import type { Step } from '../src/learning/score'
import { gradePhrase, parseLyrics, vocalPhrases, type VocalFrame } from '../src/learning/vocal'

// Calibration points only. No device, audio file or clock is required.
function trace(end: number, fn: (t: number) => number | null, start = 0): VocalFrame[] {
  return Array.from({ length: Math.round(50 * (end - start)) + 1 }, (_, i) => {
    const time = (Math.round(50 * start) + i) / 50
    return { time, midi: fn(time) }
  })
}
const held = makeSteps([[60, 2]])
const line = vocalPhrases(held, 60)[0]
function grade(f: VocalFrame[], shift = 0, free = false) {
  return gradePhrase(held, 60, line, f, shift, free)
}
function whole(steps: Step[], frames: VocalFrame[]) {
  return gradePhrase(
    steps,
    60,
    {
      start: 0,
      end: steps.at(-1)!.start + steps.at(-1)!.length,
      left: 0,
      right: steps.length - 1,
      text: '',
    },
    frames,
    0,
    false,
  )
}

describe('演唱歌词时间轴', () => {
  it('读取中英文 LRC，重复标签排序去重，毫秒偏移对所有行生效', () => {
    expect(
      parseLyrics(
        '\uFEFF[ti:练习]\r\n[00:06.25][01:02.456]第二句\n[00:01.3]第一句\r[00:01.3]第一句\n[offset:+300]',
      ),
    ).toEqual([
      { start: 1, text: '第一句' },
      { start: 5.95, text: '第二句' },
      { start: 62.156, text: '第二句' },
    ])
    expect(parseLyrics('[offset:-125]\n[0:02]拍点')[0].start).toBe(2.125)
  })
  it('增强 LRC 继承词间距及相对时间，普通歌词不虚构逐字时间', () => {
    const lines = parseLyrics(
      '[00:01.00][00:11.00]<00:01.00>第<00:01.20>一<00:01.65>句<00:02.3>\n[00:03]one two',
    )
    expect(lines[0]).toMatchObject({
      text: '第一句',
      words: [
        { start: 1, text: '第' },
        { start: 1.2, text: '一' },
        { start: 1.65, text: '句' },
      ],
    })
    expect(lines[1]).toEqual({ start: 3, text: 'one two' })
    expect(lines[2].words?.map((w) => w.start)).toEqual([11, 11.2, 11.65])
    const spaced = parseLyrics('[00:00]<00:00>one <00:00.6>two')[0]
    expect(spaced.words?.map((w) => w.text).join('')).toBe('one two')
  })
  it('拒绝非法时间、错序的逐字标记和大规模重复标签', () => {
    for (const data of [
      '',
      '[ar:未知]\n[00:00]',
      '[00:61.00]无效',
      '[00:00]<00:01>甲<00:00.2>乙',
      '[00:00]'.repeat(5001) + '甲',
      '[00:00]' + '甲'.repeat(520000),
    ]) {
      expect(() => parseLyrics(data)).toThrow()
    }
  })
  it('歌词可以延后、提前或越过片尾，内部单词和音符索引同时更新', () => {
    const notes = makeSteps([
      [60, 1],
      [null, 1],
      [60, 1],
      [60, 1],
    ])
    const lines = parseLyrics('[00:00.5]<00:00.5>开<00:00.8>始\n[00:01.5]继续\n[00:03.5]结束')
    const result = vocalPhrases(notes, 60, lines, 0.5)
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ start: 2, end: 4, left: 2, right: 3, text: '继续' })
    const clipped = vocalPhrases(notes, 60, lines, -0.6)
    expect(clipped[0].start).toBe(0)
    expect(clipped[0].words?.[1].start).toBeCloseTo(0.2)
    expect(vocalPhrases(notes, 60, lines, 5)).toEqual([])
    expect(lines[0].start).toBe(0.5)
  })
  it('按谱内音节、标点和长休止分句，纯休止不作为演唱乐句', () => {
    const steps = makeSteps([
      [null, 1],
      [60, 1],
      [60, 1],
      [60, 1],
      [null, 1],
      [60, 1],
    ])
    steps[1].lyric = '练'
    steps[2].lyric = '习。'
    const lines = vocalPhrases(steps, 120)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatchObject({
      left: 1,
      right: 2,
      start: 0.5,
      end: 1.5,
      text: '练习。',
      words: [
        { start: 0.5, text: '练' },
        { start: 1, text: '习。' },
      ],
    })
    expect(lines[1]).toMatchObject({ left: 3, right: 3 })
    expect(lines[2]).toMatchObject({ left: 5, start: 2.5 })
    expect(vocalPhrases(makeSteps([[null, 4]]), 60)).toHaveLength(0)
  })
  it('没有歌词时约两小节分句，跨小节的延音保留在一起', () => {
    const notes = makeSteps(Array.from({ length: 16 }, () => [60, 1]))
    expect(vocalPhrases(notes, 120).map((s) => [s.left, s.right])).toEqual([
      [0, 7],
      [8, 15],
    ])
    notes[7].tieOut = true
    notes[8].tieIn = true
    expect(vocalPhrases(notes, 120)[0].right).toBeGreaterThanOrEqual(8)
  })
})

describe('人声逐句评分', () => {
  it('低八度、升降半音和自由八度各自判断，保持原始演唱不变', () => {
    const low = trace(2, () => 48)
    expect(grade(low, -12).score).toBe(100)
    expect(grade(low, 0, true).score).toBe(100)
    expect(grade(low, 0)).toMatchObject({ bias: -1200, pitch: 0 })
    expect(grade(low, 0).tips[0]).toContain('低了一个八度')
    expect(
      grade(
        trace(2, () => 62),
        2,
      ).score,
    ).toBe(100)
    expect(low[0].midi).toBe(48)
    const switched = trace(2, (t) => (t < 1 ? 48 : 60))
    expect(grade(switched, -12).score).toBeLessThan(80)
    expect(grade(switched, 0, true).score).toBe(100)
  })
  it('无输入、静音和中断不能补算为持音，短缺口按实际覆盖计算', () => {
    expect(grade([]).score).toBeNull()
    expect(grade(trace(2, () => null)).score).toBeNull()
    expect(grade(trace(2, (t) => (t > 0.6 ? null : 60))).score).toBeNull()
    expect(grade(trace(2, () => 60).filter((f) => f.time <= 0.5 || f.time >= 1.5))).toMatchObject({
      score: null,
      coverage: 50,
    })
    const gap = grade(trace(2, () => 60).filter((f) => f.time <= 0.9 || f.time >= 1.1))
    expect(gap.coverage).toBe(90)
    expect(gap.duration).toBeLessThan(50)
    expect(gap.earlyMs).toBeUndefined()
  })
  it('绝对时间截取，处理跨歌词边界的长音，不把持续发声判成新起音', () => {
    const lines = vocalPhrases(held, 60, parseLyrics('[00:00]甲\n[00:01]乙'))
    const take = trace(2, () => 60)
    expect(gradePhrase(held, 60, lines[1], take, 0, false).score).toBe(100)
    const partlyWrong = trace(2, (t) => (t >= 1 ? 60 : 58))
    expect(gradePhrase(held, 60, lines[1], partlyWrong, 0, false).score).toBe(100)
    expect(gradePhrase(held, 60, lines[0], partlyWrong, 0, false).pitch).toBe(0)
  })
  it('合并连音，区分同音再起，音高一致但漏掉新起音时节奏扣分', () => {
    const two = makeSteps([
      [60, 1],
      [60, 1],
    ])
    const constant = trace(2, () => 60)
    expect(whole(two, constant).rhythm).toBe(50)
    expect(
      whole(
        two,
        trace(2, (t) => (t === 0.98 ? null : 60)),
      ).rhythm,
    ).toBe(100)
    two[0].tieOut = two[1].tieIn = true
    expect(whole(two, constant).score).toBe(100)
  })
  it('音准、节奏、完整度、时值和稳定度按权重计分，提前收音给出换气建议', () => {
    const report = grade(trace(2, (t) => (t >= 0.2 && t <= 1.6 ? 60.5 : null)))
    expect(report).toMatchObject({ onsetMs: 200, earlyMs: 400, bias: 50, coverage: 70 })
    expect(report.tips.join()).toContain('换气')
    expect(report.tips.join()).toContain('起音晚')
    expect(report.rhythm).toBeLessThan(60)
    expect(report.score).toBe(
      Math.round(
        (45 * report.pitch +
          25 * report.rhythm +
          15 * report.coverage +
          10 * report.duration +
          5 * report.stability) /
          100,
      ),
    )
  })
  it('休止不进入目标时长，休止抢唱提示换气', () => {
    const steps = makeSteps([
      [60, 1],
      [null, 1],
      [60, 1],
    ])
    const clean = whole(
      steps,
      trace(3, (t) => (t > 1 && t < 2 ? null : 60)),
    )
    expect(clean).toMatchObject({ score: 100, coverage: 100 })
    expect(
      whole(
        steps,
        trace(3, () => 60),
      ).tips.join(),
    ).toContain('休止')
  })
  it('颤音按中心音高判断，滑音、突跳和随机波动分开反馈', () => {
    const wobble = grade(trace(2, (t) => 60 + 0.55 * Math.sin(2 * Math.PI * 5 * t)))
    expect(wobble.vibratoHz).toBe(5)
    expect(wobble.stability).toBeGreaterThan(90)
    expect(wobble.pitch).toBeGreaterThan(90)
    const rise = grade(trace(2, (t) => 60 - Math.max(0, 1 - t / 0.2)))
    expect(rise.slideCents).toBeGreaterThan(50)
    expect(rise.tips.join()).toContain('上滑')
    expect(grade(trace(2, (t) => (t < 0.1 ? 58 : 60))).slideCents).toBeUndefined()
    const uneven = grade(trace(2, (t) => (t < 0.5 || (t >= 1 && t < 1.8) ? 59.4 : 60.6)))
    expect(uneven.vibratoHz).toBeUndefined()
    expect(uneven.stability).toBeLessThan(65)
  })
})
