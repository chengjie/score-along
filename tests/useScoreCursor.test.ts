import { expect, it } from 'vitest'
import { nextTick, ref, shallowRef, watchEffect } from 'vue'
import { makeSteps } from '../src/learning/phrasing'
import { locate } from '../src/learning/scorePlayback'
import { useScoreCursor } from '../src/learning/useScoreCursor'

function cursor() {
  const steps = shallowRef(
    makeSteps([
      [null, 1],
      [60, 2],
      [60, 1],
      [62, 1],
    ]),
  )
  const waiting = ref(false)
  const c = useScoreCursor(steps, ref(1), ref(3), () => waiting.value)
  return { ...c, waiting }
}

it('连续音频帧保持精确位置，同一拍内不重复更新读谱控件', async () => {
  const c = cursor()
  const updates: number[] = []
  function move(position: number) {
    c.timing.value = locate(c.meter.value, 0, 0, position, false)
    c.beat.value = c.from.value + position
  }
  move(0)
  const stop = watchEffect(() => {
    updates.push(c.pulse.value.beat)
    void c.current.value
    void c.clockReady.value
    void c.silent.value
    void c.pulseLit.value
  })
  try {
    for (let i = 1; i < 60; i++) {
      move(i / 60)
      await nextTick()
      expect(c.beat.value).toBe(1 + i / 60)
    }
    expect(updates).toEqual([2])
    move(1)
    await nextTick()
    expect(c.current.value).toBe(1)
    move(2 - 1e-10)
    await nextTick()
    expect(c.current.value).toBe(2)
    expect(updates).toEqual([2, 3, 4])
  } finally {
    stop()
  }
})

it('预备、循环间休息和停止时显示正确拍点，评分游标可独立移动', () => {
  const c = cursor()
  const meter = c.meter.value
  c.waiting.value = true
  expect(c.beforeFirstTick.value).toBe(true)
  expect(c.pulseLit.value).toBe(0)
  c.timing.value = locate(meter, 0, 2, -1.5, false)
  expect(c.starting.value).toBe(2)
  expect(c.pulseLit.value).toBe(1)
  c.timing.value = locate(meter, 0, 0, 0, false)
  c.beat.value = c.to.value
  expect(c.current.value).toBe(3)
  expect(c.pulse.value.beat).toBe(2)
  c.timing.value = locate(meter, 0, 0, 4.25, false, 0, 6)
  expect(c.resting.value).toBe(2)
  expect(c.pulseLit.value).toBe(0)
  c.timing.value = undefined
  c.waiting.value = false
  expect(c.clockReady.value).toBe(false)
  expect(c.pulseLit.value).toBe(1)
})
