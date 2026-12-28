import assert from 'node:assert/strict'

// Measure the mixed level after the player's gains. A scheduled attack can
// still be inaudible, and the audio clock can advance while both buses are muted.
export async function practiceSoundSmoke(page, click, shot) {
  await page.setViewportSize({ width: 940, height: 660 })
  await page.evaluate(() => {
    localStorage.setItem(
      'studio.score.rhythm.v1',
      JSON.stringify({
        mode: 'beat',
        audible: false,
        volume: 65,
        demoVolume: 0,
        lead: 'off',
      }),
    )
  })
  await page.reload()
  await page.evaluate(() => {
    window.micRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.micRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
    const connect = AudioNode.prototype.connect
    const meters = []
    const samples = new Float32Array(4096)
    AudioNode.prototype.connect = function (target, ...rest) {
      if (target === this.context.destination) {
        const meter = this.context.createAnalyser()
        meter.fftSize = samples.length
        connect.call(this, meter)
        meters.push(meter)
      }
      return connect.call(this, target, ...rest)
    }
    window.heardOutput = () =>
      meters.some((meter) => {
        if (meter.context.state !== 'running') return false
        meter.getFloatTimeDomainData(samples)
        return samples.some((s) => Math.abs(s) > 0.001)
      })
    window.outputClock = () => meters.findLast((meter) => meter.context.state === 'running')?.context
  })
  const field = (name) => page.getByLabel(name, { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const pressed = (name) => button(name).getAttribute('aria-pressed')
  const mode = field('曲谱练习模式')
  const progress = () => page.locator('.session progress').evaluate((el) => el.value)
  const hear = () => page.waitForFunction(() => window.heardOutput())
  const silentStart = async () => {
    await click('开始练习')
    await page.waitForFunction(() => document.querySelector('.session progress').value > 1)
    assert.equal(await page.evaluate(() => window.heardOutput()), false)
  }
  await click('演奏练习')
  await field('跟谱对象').selectOption('piano')
  await field('跟谱速度').fill('180')
  const before = await page.locator('.practice-area').boundingBox()
  await silentStart()
  await button('开启节拍声').waitFor()
  await shot('practice-sound-muted')
  await click('节拍器设置')
  const at = await progress()
  await field('节拍音量').fill('70')
  await hear()
  assert((await progress()) > at)
  await page.keyboard.press('Escape')
  assert.equal(await button('节拍器').getAttribute('aria-pressed'), 'true')
  await click('结束本轮')
  await click('节拍器')
  await click('分句慢练')
  await field('跟谱速度').fill('180')
  await click('直接跟练')
  await page.locator('.count-in-spotlight').waitFor()
  await click('开启节拍声')
  await hear()
  await page.waitForFunction(() => document.querySelector('.session progress').value > 0.5)
  assert.equal(await button('节拍器').getAttribute('aria-pressed'), 'true')
  await click('结束本轮')
  await click('自由练习')
  await click('节拍器')
  assert.equal(await mode.inputValue(), 'beat')
  assert.equal(await pressed('示范音'), 'false')
  await silentStart()
  // Start with both buses muted. Restoring the guide from zero volume must
  // use the running clock and leave both the metronome and the playhead alone.
  const initial = await progress()
  await page.evaluate(() => {
    window.followClock = window.outputClock()
  })
  await click('示范音')
  await hear()
  assert.equal(await pressed('示范音'), 'true')
  assert.equal(await pressed('节拍器'), 'false')
  assert((await progress()) > initial)
  const sounding = await progress()
  await click('示范音')
  await page.waitForFunction(
    (start) => document.querySelector('.session progress').value > start + 1 && !window.heardOutput(),
    sounding,
  )
  assert.equal(await pressed('示范音'), 'false')
  await click('示范音')
  await hear()
  assert.equal(await mode.inputValue(), 'beat')
  assert(await page.evaluate(() => !!window.followClock && window.followClock === window.outputClock()))
  await click('示范音')
  await click('结束本轮')
  await click('试听选段示范')
  await hear()
  await click('停止示范')
  assert.equal(await pressed('示范音'), 'false')
  assert.deepEqual(await page.locator('.practice-area').boundingBox(), before)
  for (const [value, action] of [
    ['free', '下一音'],
    ['wait', '开始逐音'],
    ['ramp', '开始评分'],
    ['beat', '开始练习'],
  ]) {
    await mode.selectOption(value)
    await button(action).waitFor()
    assert.equal(await button('开麦评分').isEnabled(), value === 'beat')
    assert.equal(await pressed('开麦评分'), String(value === 'ramp'))
    assert.equal(await button('示范音').isEnabled(), value === 'beat')
    assert.equal(await button('节拍器').isEnabled(), value === 'beat' || value === 'ramp')
    assert.deepEqual(await page.locator('.practice-area').boundingBox(), before)
  }
  // The headphone metronome is separate from ordinary click preferences.
  await click('示范音')
  await click('开麦评分')
  assert.equal(await pressed('示范音'), 'false')
  assert.equal(await pressed('节拍器'), 'false')
  await click('节拍器')
  assert.equal(await pressed('节拍器'), 'true')
  await mode.selectOption('wait')
  assert.equal(await pressed('节拍器'), 'false')
  await mode.selectOption('beat')
  assert.equal(await pressed('节拍器'), 'true')
  await click('开麦评分')
  assert.equal(await pressed('示范音'), 'true')
  assert.equal(await pressed('节拍器'), 'false')
  await click('示范音')
  const armed = field('录下本次练习')
  await armed.check()
  await click('曲谱库')
  await click('演奏练习')
  assert.equal(await armed.isChecked(), false, 'reopening the same score must disarm recording')
  assert.equal(await page.evaluate(() => window.micRequests), 0)
  await click('伴奏')
  await field('选择伴奏音频').waitFor()
  await page.locator('.paper-scroll').focus()
  await page.keyboard.press('Space')
  await button('暂停').waitFor()
  await click('结束本轮')

  // A saved 1.0.2 demonstration with a zero gain must still offer the
  // recovery action. Changing the gain should also persist the new mode.
  await page.evaluate(() => {
    localStorage.setItem(
      'studio.score.rhythm.v1',
      JSON.stringify({ mode: 'demo', audible: false, demoVolume: 0 }),
    )
  })
  await page.reload()
  await click('演奏练习')
  assert.equal(await mode.inputValue(), 'beat')
  await click('恢复示范声')
  assert.equal(await pressed('示范音'), 'true')
  assert.equal(await pressed('节拍器'), 'false')
  await click('节拍器设置')
  assert(Number(await field('示范音量').inputValue()) > 0)
  await field('示范音量').fill('62')
  await click('关闭节拍设置')
  await page.reload()
  await click('演奏练习')
  assert.equal(await mode.inputValue(), 'beat')
  assert.equal(await pressed('示范音'), 'true')
  assert.equal(await pressed('节拍器'), 'false')
  await click('节拍器设置')
  assert.equal(await field('示范音量').inputValue(), '62')
}
