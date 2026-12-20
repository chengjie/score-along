import assert from 'node:assert/strict'

export async function scoreRegisterSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const actor = field('跟谱对象')
  const mode = field('曲谱练习模式')
  const note = page.locator('.paper [data-note="0"]')
  const register = field('演唱八度')
  const transpose = field('人声移调')
  const grade = page.locator('.judge')
  const line = grade.locator('.voice-line')
  const trace = grade.getByRole('img', { name: '最近 2 秒音准偏差' })
  const recent = grade.locator(':scope > .marks')
  const sheet = '八度校验.musicxml'
  // A4 on paper. A3 from an isolated microphone stream, never from the speakers.
  await field('选择 MusicXML').setInputFiles({
    name: sheet,
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure><attributes><divisions>1</divisions></attributes><note><pitch><step>A</step><octave>4</octave></pitch><duration>2</duration></note></measure></part></score-partwise>',
    ),
  })
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await click('节拍器设置')
  await field('预备拍').selectOption('off')
  await click('关闭节拍设置')
  await field('跟谱速度').fill('120')
  assert.equal(await register.count(), 0)
  await actor.selectOption('voice')
  await click('开麦评分')
  assert.equal(await field('跟谱速度').inputValue(), '120')
  assert.equal(await register.inputValue(), 'original')
  await register.selectOption('lower')
  await line.getByText('A3', { exact: true }).waitFor()
  await page.evaluate(() => {
    window.testPitch = 220
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      await ctx.resume()
      const tone = ctx.createOscillator(),
        bus = ctx.createMediaStreamDestination()
      tone.frequency.value = window.testPitch
      tone.connect(bus)
      tone.start()
      window.mic = bus.stream.getAudioTracks()[0]
      window.sourceContext = ctx
      return bus.stream
    }
  })
  const release = async () => {
    assert.equal(await page.evaluate(() => window.mic.readyState), 'ended')
    await page.evaluate(() => window.sourceContext.close())
  }
  async function testTake(wantLabel, pass) {
    await click('开始评分')
    await line.getByText(new RegExp('实唱\\s*' + wantLabel)).waitFor()
    assert(await register.isDisabled())
    const marker = trace.locator('circle')
    await marker.waitFor()
    const offset = Math.abs(16 - Number(await marker.getAttribute('cy')))
    assert(pass ? offset < 4 : offset === 13, 'unexpected pitch trace offset ' + offset)
    if (wantLabel === 'B3') {
      await page.waitForFunction(
        () => document.querySelector('.pitch-trace path[d*="L"]')?.getTotalLength() >= 16,
      )
      assert(
        await grade.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= 42),
      )
      assert((await trace.boundingBox()).width >= 100)
      await shot('voice-live-trace')
    }
    await page.waitForFunction(
      () =>
        document.querySelector('.judge .report') &&
        !document.querySelector('.transport .start').disabled,
    )
    await release()
    assert.equal(await trace.count(), 0)
    const score = Number((await grade.locator('.report').innerText()).match(/本段\s*(\d+)\s*分/)[1])
    assert(pass ? score >= 85 : score < 50, 'unexpected score ' + score)
  }
  await testTake('A3', true)
  assert.equal(await recent.count(), 0)
  assert.equal(await note.getAttribute('data-grade'), 'good')
  assert.match(await note.getAttribute('aria-label'), /实唱 A3/)
  await shot('voice-lower')
  await register.selectOption('original')
  assert.equal(await recent.count(), 0)
  await testTake('A3', false)
  assert.equal(await note.getAttribute('data-grade'), 'miss')
  await note.click()
  const selectedError = grade.locator('.status.issue')
  assert.match(await selectedError.innerText(), /错音/)
  await selectedError.click()
  const dialog = page.getByRole('dialog', { name: '本次反馈' })
  assert.equal(await dialog.locator('.note-tip').count(), 0)
  assert.match(await dialog.locator('.commentary').innerText(), /偏低约一个八度/)
  await shot('commentary-octave')
  assert.match(await dialog.locator('.mistakes').innerText(), /错音/)
  await dialog.locator('.mistakes button').first().click()
  assert.equal(await dialog.count(), 0)
  assert.equal(await note.getAttribute('aria-current'), 'true')
  await click('演奏点评')
  await dialog.getByText('仅显示本次反馈，关闭后不保存。').waitFor()
  await click('关闭反馈')
  assert.equal(await page.getByRole('button', { name: '最近成绩' }).count(), 0)
  await click('收起评分')
  assert.equal(await note.getAttribute('data-grade'), null)
  await register.selectOption('free')
  assert.equal(await recent.count(), 0)
  await testTake('A3', true)
  await register.selectOption('lower')
  await transpose.selectOption('2')
  assert.equal(await recent.count(), 0)
  await line.getByText('B3', { exact: true }).waitFor()
  await page.evaluate(() => (window.testPitch = 220 * Math.pow(2, 2 / 12)))
  await page.setViewportSize({ width: 940, height: 660 })
  await testTake('B3', true)
  await shot('voice-lower-transposed')
  assert(await grade.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.match(await note.getAttribute('aria-label'), /实唱 B3/)
  await mode.selectOption('wait')
  await click('开始等音')
  await grade.getByText(/等音完成 · 1 音 · 0 处曾偏离目标/).waitFor()
  await release()
  await transpose.selectOption('0')
  await mode.selectOption('ramp')
  await click('提速设置')
  await field('起始速度').fill('80')
  await field('起始速度').press('Enter')
  await click('关闭提速设置')
  await page.evaluate(() => (window.testPitch = 440))
  await testTake('A4', false)
  assert(await grade.evaluate((el) => el.scrollWidth <= el.clientWidth + 1 && el.clientHeight <= 42))
  assert((await selectedError.boundingBox()).width > 90)
  assert(await selectedError.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  assert.match(await selectedError.innerText(), /错音 .+ ¢/)
  await shot('voice-ramp-feedback')
  await click('演奏点评')
  await dialog.waitFor()
  assert.match(await dialog.locator('.commentary').innerText(), /唱名和八度/)
  await click('纠错慢练 60 BPM')
  assert.equal(await mode.inputValue(), 'beat')
  assert.equal(await field('跟谱速度').inputValue(), '60')
  assert.equal(await dialog.count(), 0)
  assert.equal(await note.getAttribute('data-grade'), null)
  // Switching away from a running take must release the input and must
  // not promote an incomplete take to an assessment or save it.
  assert.equal(await mode.locator('option[value=memory]').count(), 0)
  await click('开始评分')
  await trace.locator('circle').waitFor()
  await click('我的曲谱')
  await release()
  await click('返回看谱')
  await actor.selectOption('piano')
  assert.match(await note.getAttribute('aria-label'), /第 49 键/)
  assert.equal(await note.getAttribute('data-grade'), null)
  assert.equal(await register.count(), 0)
  assert.equal(await recent.count(), 0)
  await page.reload()
  await click('打开曲谱')
  assert.equal(await actor.inputValue(), 'piano')
  await actor.selectOption('voice')
  assert.equal(await grade.count(), 0)
  await click('开麦评分')
  assert.equal(await register.inputValue(), 'original')
  assert.equal(await transpose.inputValue(), '0')
  assert.equal(await grade.locator('.report').count(), 0)
  assert.equal(await note.getAttribute('data-grade'), null)
  const saved = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('studio-learning')
      req.onerror = () => reject(req.error)
      req.onsuccess = () => resolve(req.result)
    })
    const rows = await new Promise((resolve, reject) => {
      const req = db.transaction('items').objectStore('items').getAll()
      req.onerror = () => reject(req.error)
      req.onsuccess = () => resolve(req.result)
    })
    db.close()
    return rows.map((row) => [row.kind, row.name])
  })
  assert.deepEqual(saved, [['sheet', sheet]])
}
