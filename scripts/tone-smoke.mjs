import assert from 'node:assert/strict'
export async function toneSmoke(page, click, shot) {
  // Exercise the real Web Audio wiring, keeping only hashes of single-note buffers.
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    window.toneChecks = []
    window.tonePlaying = 0
    AudioBufferSourceNode.prototype.start = function (...args) {
      const samples = this.buffer.getChannelData(0)
      let hash = 0
      for (let i = 0; i < samples.length; i += 7)
        hash = (Math.imul(hash, 31) + Math.round(samples[i] * 1e5)) | 0
      window.toneChecks.push(hash)
      window.tonePlaying++
      this.addEventListener('ended', () => window.tonePlaying--, { once: true })
      return start.apply(this, args)
    }
  })
  const picker = page.getByLabel('试听音色', { exact: true })
  const current = () => picker.locator('option:checked').innerText()
  async function play(fn) {
    const count = await page.evaluate(() => window.toneChecks.length)
    await fn()
    await page.waitForFunction((n) => window.toneChecks.length === n + 1, count)
    return page.evaluate(() => window.toneChecks.at(-1))
  }
  assert.match(await current(), /自动 · 半音阶口琴/)
  const harp = await play(() => click('1 孔吹'))
  await click('钢琴')
  assert.match(await current(), /自动 · 钢琴/)
  const piano = await play(() => click('试听'))
  await click('吉他')
  assert.match(await current(), /自动 · 钢弦吉他/)
  const guitar = await play(() => click('试听'))
  assert.equal(new Set([harp, piano, guitar]).size, 3)
  assert.equal(await play(() => picker.selectOption('harmonica')), harp)
  await click('乐理百科')
  assert.equal(await play(() => click('试听 C4')), harp)
  await picker.selectOption('auto')
  await click('吉他')
  assert.equal(await play(() => click('试听 C4')), guitar)
  await click('钢琴')
  assert.equal(await play(() => click('试听 C4')), piano)
  await click('偏好设置')
  const outputs = new Set()
  for (const name of ['半音阶口琴', '钢琴', '钢弦吉他', '尼龙吉他', '纯音', '小提琴', '长笛']) {
    outputs.add(await play(() => click('试听并使用' + name)))
  }
  assert.equal(outputs.size, 7)
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => window.tonePlaying === 0)
  await shot('tones')
  await page.setViewportSize({ width: 940, height: 660 })
  await page.locator('.tones').evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot('tones-compact')
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.neck').waitFor()
  assert.equal(await page.locator('.instruments [aria-pressed=true]').innerText(), '吉他')
  assert.equal(await picker.inputValue(), 'flute')
  assert(await page.locator('main').evaluate((el) => el.scrollWidth === el.clientWidth))
  await shot('tones-override')
  await click('偏好设置')
  await click('自动跟随乐器')
  await click('虚拟乐器')
  assert.equal(await picker.inputValue(), 'auto')
  await page.evaluate(() => localStorage.clear())
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
}
