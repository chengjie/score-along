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
  })
  const field = (name) => page.getByLabel(name, { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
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
  await field('曲谱练习模式').selectOption('demo')
  await silentStart()
  await click('恢复示范声')
  await hear()
  assert.equal(await button('节拍器').getAttribute('aria-pressed'), 'false')
  await click('结束本轮')
  await click('试听选段示范')
  await hear()
  await click('停止示范')
  assert.deepEqual(await page.locator('.practice-area').boundingBox(), before)
  await field('曲谱练习模式').selectOption('beat')
  await click('练习工具')
  await click('伴奏与回听')
  await page.locator('.paper-scroll').focus()
  await page.keyboard.press('Space')
  await button('暂停').waitFor()
  await click('结束本轮')
}
