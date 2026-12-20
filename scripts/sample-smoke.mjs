import assert from 'node:assert/strict'
export async function sampleSmoke(page, click) {
  await page.evaluate(() => {
    const original = AudioBufferSourceNode.prototype.start
    window.starts = []
    AudioBufferSourceNode.prototype.start = function (...args) {
      const state = {
        loop: this.loop,
        rate: this.playbackRate.value,
        ended: false,
        duration: this.buffer.duration,
      }
      window.starts.push(state)
      this.addEventListener('ended', () => (state.ended = true))
      return original.apply(this, args)
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      await ctx.resume()
      const bus = ctx.createMediaStreamDestination()
      const oscillator = ctx.createOscillator()
      oscillator.frequency.value = 440
      oscillator.connect(bus)
      oscillator.start()
      return bus.stream
    }
  })
  await click('开启麦克风')
  const meter = page.locator('.meter .row').first()
  await meter.getByText(/A4/).waitFor()
  await page.getByRole('button', { name: '1 孔吹', exact: true }).hover()
  await page.mouse.down()
  await meter.getByText('试听中').waitFor()
  await page.waitForTimeout(2600)
  assert.match(await meter.innerText(), /试听中/)
  const [state] = await page.evaluate(() => window.starts)
  assert(state.loop && !state.ended && state.duration > 2.3 && Math.abs(state.rate - 1) < 0.01)
  await page.mouse.up()
  await meter.getByText(/A4/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.starts.map((s) => s.ended)), [true])
  await click('关闭麦克风')
  await click('按下推键')
  await click('12 孔吸')
  await page.waitForFunction(() => window.starts.length === 2)
  assert(
    await page.evaluate(
      () => window.starts[1].loop && window.starts[1].rate > 0.98 && window.starts[1].rate < 1.02,
    ),
  )
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.starts.every((s) => s.ended))
  await click('偏好设置')
  await click('试听并使用半音阶口琴')
  await page.getByText('Super 64 实录', { exact: true }).waitFor()
  await click('重音')
  await page.waitForFunction(() => window.starts.length === 4)
  assert.notEqual(...(await page.evaluate(() => window.starts.slice(2).map((s) => s.rate))))
  await page.route('**/samples/nylon-69-accent.wav', (route) => route.abort(), { times: 1 })
  await click('试听并使用尼龙吉他')
  await page.getByText(/采样加载失败/).waitFor()
  await click('试听并使用尼龙吉他')
  await page.getByText('乐器实录', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  // A late decode must not start a voice after Escape.
  let unblock
  const gate = new Promise((resolve) => (unblock = resolve))
  const pending = page.waitForRequest('**/samples/violin-69-accent.wav')
  await page.route(
    '**/samples/violin-69-accent.wav',
    async (route) => {
      await gate
      await route.fallback()
    },
    { times: 1 },
  )
  const count = await page.evaluate(() => window.starts.length)
  await click('试听并使用小提琴')
  await pending
  await page.keyboard.press('Escape')
  unblock()
  await page.waitForTimeout(250)
  assert.equal(await page.evaluate(() => window.starts.length), count)
  await page.reload()
  assert.equal(await page.evaluate(() => localStorage.getItem('studio.dynamics')), 'accent')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
}
