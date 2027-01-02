import assert from 'node:assert/strict'
export async function vocalSmoke(page, click, shot) {
  const f = (name) => page.getByLabel(name, { exact: true })
  const b = (name) => page.getByRole('button', { name, exact: true })
  const idle = () =>
    page.waitForFunction(
      () =>
        !!document.querySelector('.vocals .sing:enabled') &&
        document.querySelector('.vocals .sing').textContent.trim() === '开始演唱',
      undefined,
      { timeout: 9000 },
    )
  const metrics = page.locator('.vocals .metrics')
  const select = f('演唱曲目')
  const clean = async () => {
    const layout = await page
      .locator('main,aside,.vocals,.controls,.songbar,.options,.voice-dialog[open]')
      .evaluateAll((els) =>
        els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className),
      )
    assert.deepEqual(layout, [])
  }
  const stored = (kind) =>
    page.evaluate(async (kind) => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open('studio-learning')
        req.onsuccess = () => resolve(req.result)
      })
      const q = db.transaction('items').objectStore('items').index('kind').getAll(kind)
      return new Promise(
        (resolve) =>
          (q.onsuccess = () => {
            resolve(
              q.result.map((r) => ({
                id: r.id,
                score: r.score,
                hasTrace: 'trace' in r || 'vocal' in r,
                audio: !!r.audio,
              })),
            )
            db.close()
          }),
      )
    }, kind)
  await click('歌唱练习')
  await idle()
  const originalActivity = await stored('activity')
  const originalVoice = await stored('singing')
  const unchangedHistory = async () => {
    assert.deepEqual(await stored('activity'), originalActivity)
    assert.deepEqual(await stored('singing'), originalVoice)
    assert.equal(await page.evaluate(() => localStorage.getItem('studio.vocal.minutes')), null)
  }
  assert.deepEqual(await f('演唱提示').locator('option').allTextContents(), [
    '音高轨道',
    '五线谱',
    '简谱',
    '只看歌词',
  ])
  assert.doesNotMatch(
    await page.locator('.vocals').innerText(),
    /试用|考核|计划|报告|历史|过关|先听一句/,
  )
  const guidance = page.locator('.vocals .guidance')
  assert.match(await guidance.innerText(), /不保存演唱成绩或音高轨迹/)
  await page.locator('.vocals .fit').click()
  await f('舒适最低音').selectOption('50')
  await f('舒适最高音').selectOption('74')
  assert.equal(await f('舒适最低音').locator('option[value="75"]').count(), 0)
  assert.equal(await f('舒适最高音').locator('option[value="49"]').count(), 0)
  await f('演唱延迟补偿').fill('999')
  await f('演唱延迟补偿').blur()
  assert.equal(await f('演唱延迟补偿').inputValue(), '500')
  await f('演唱延迟补偿').fill('0')
  await click('关闭歌唱工具')
  for (const [width, height] of [
    [1220, 806],
    [940, 660],
    [1728, 1117],
  ]) {
    await page.setViewportSize({ width, height })
    await page.locator('[data-vocal-note]').first().waitFor()
    await clean()
    await shot('vocal-' + width)
  }
  await page.setViewportSize({ width: 940, height: 660 })
  await f('演唱提示').selectOption('staff')
  await page.locator('.vocals .vf-stave').first().waitFor()
  await f('演唱提示').selectOption('numbers')
  await page.locator('.vocals .numbered').first().waitFor()
  await click('下一乐句')
  await click('上一乐句')
  await f('演唱提示').selectOption('lane')
  await click('开始演唱')
  await page.getByText(/麦克风未获授权/).waitFor()
  await idle()
  await page.evaluate(() => {
    window.inputs = 0
    window.hz = 220
    navigator.mediaDevices.getUserMedia = async () => {
      const c = (window.vctx = new AudioContext())
      await c.resume()
      const bus = c.createMediaStreamDestination()
      const osc = c.createOscillator()
      osc.frequency.value = window.hz
      osc.connect(bus)
      osc.start()
      window.line = bus.stream.getAudioTracks()[0]
      window.inputs++
      return bus.stream
    }
  })
  async function stopped() {
    await idle()
    assert.equal(await page.evaluate(() => window.line.readyState), 'ended')
    await page.evaluate(() => window.vctx.close())
  }
  // One held A4; the input is a single isolated A3 calibration tone.
  await f('导入演唱曲谱').setInputFiles({
    name: '单音验证.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure><attributes><divisions>1</divisions></attributes><sound tempo="120"/><note><pitch><step>A</step><octave>4</octave></pitch><duration>4</duration><lyric><text>单音</text></lyric></note></measure></part></score-partwise>',
    ),
  })
  await page.getByText('已保存到本机曲谱库。').waitFor()
  assert.match(await select.locator('option:checked').innerText(), /单音验证/)
  assert.equal(await f('当前歌词').innerText(), '单音')
  await f('演唱八度').selectOption('lower')
  await f('演唱移调').selectOption('2')
  await page.locator('.legend').getByText('B3', { exact: true }).waitFor()
  await f('演唱移调').selectOption('0')
  await click('歌词同步')
  await f('同步歌词').fill('bad')
  await click('应用歌词')
  await page.locator('.voice-dialog [role=alert]').waitFor()
  await f('导入歌词文件').setInputFiles({
    name: '校准.lrc',
    mimeType: 'text/plain',
    buffer: Buffer.from('[00:00.00]<00:00.00>第<00:00.30>一句\n[00:01.00]第二句'),
  })
  await page.waitForFunction(() =>
    document.querySelector('.voice-dialog textarea')?.value.includes('第二句'),
  )
  await click('应用歌词')
  assert.equal(await f('当前歌词').innerText(), '第一句')
  await click('下一乐句')
  assert.equal(await f('当前歌词').innerText(), '第二句')
  await click('上一乐句')
  await click('听示范')
  await page.locator('.lyric-band span.current').getByText('一句', { exact: true }).waitFor()
  await idle()
  assert.equal(await page.evaluate(() => window.inputs), 0)
  await f('录下演唱').check()
  assert.match(await guidance.innerText(), /确认保存后才写入录音库/)
  await click('全曲')
  await click('开始演唱')
  await page.locator('.lane-info .count').waitFor()
  await page.locator('.vocal-trace').first().waitFor({ state: 'attached' })
  await shot('vocal-live')
  await stopped()
  await metrics.waitFor()
  const grades = page.locator('.vocals .lines b')
  const firstLine = grades.first()
  assert.equal(await grades.count(), 2)
  for (const score of await grades.allTextContents()) assert(Number(score) >= 85, score)
  assert.equal(await f('演唱八度').inputValue(), 'lower')
  assert.equal(await page.locator('.vocals .metrics b').count(), 5)
  assert.equal((await stored('tape')).length, 0)
  await unchangedHistory()
  await clean()
  await shot('vocal-review')
  await click('打开演奏练习')
  await click('留在此页')
  await click('听示范')
  await idle()
  assert.equal(await page.evaluate(() => window.inputs), 1)
  const trace = page.locator('.vocal-trace').first()
  assert(await trace.evaluate((path) => path.getTotalLength() > 0))
  await click('回听这句')
  await b('停止').waitFor()
  assert(await trace.evaluate((path) => path.getTotalLength() > 0))
  await idle()
  await click('保存演唱')
  await page.getByText(/演唱已保存/).waitFor()
  const tapes = await stored('tape')
  assert.equal(tapes.length, 1)
  assert(tapes[0].audio)
  assert.equal(tapes[0].score, undefined)
  assert.equal(tapes[0].hasTrace, false)
  await unchangedHistory()
  await click('回听这句')
  await b('停止').waitFor()
  await idle()
  assert.equal(await page.evaluate(() => window.inputs), 1)
  // The current phrase replaces the previous result, without carrying over
  // other lines or a recording from the full-song take.
  await f('录下演唱').uncheck()
  await page.locator('.vocals .lines button').first().click()
  await page.evaluate(() => (window.hz = 207.65))
  await click('开始演唱')
  await page.locator('.lane-info .count').waitFor()
  await stopped()
  await metrics.waitFor()
  assert.equal(await grades.count(), 1)
  const score = await firstLine.innerText()
  assert(Number(score) >= 0 && Number(score) < 85)
  assert((await page.locator('.vocals .phrase-summary b').innerText()).includes(score + ' 分'))
  assert.equal(await b('回听这句').count(), 0)
  assert.deepEqual(await stored('tape'), tapes)
  await unchangedHistory()
  await clean()
  await shot('vocal-phrase')
  await click('打开演奏练习')
  await page.locator('.score-title h2').filter({ hasText: '单音验证' }).waitFor()
  // A specific score takes precedence over an old singing selection.
  await page.evaluate(() => localStorage.setItem('studio.vocal.last', 'edition-mozart'))
  await click('用这首谱练唱')
  await idle()
  assert.match(await select.locator('option:checked').innerText(), /单音验证/)
  assert.equal(await f('演唱八度').inputValue(), 'lower')
  assert.equal(await f('当前歌词').innerText(), '第一句')
  assert.equal(await grades.count(), 0)
  assert.equal(await metrics.count(), 0)
  assert.equal(await page.locator('.vocal-trace').count(), 0)
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('切换浅色')
  await page.locator('.vocals .fit').click()
  assert.equal(await f('舒适最低音').inputValue(), '50')
  assert.equal(await f('舒适最高音').inputValue(), '74')
  await clean()
  await shot('vocal-input')
  await click('关闭歌唱工具')
  await page.evaluate(() => (window.hz = 220))
  await click('听后跟唱')
  await page.getByText('正在示范', { exact: true }).waitFor()
  await page.locator('.lane-info .count').waitFor()
  await stopped()
  await metrics.waitFor()
  await unchangedHistory()
  await click('开始演唱')
  await page.locator('.lane-info .count').waitFor()
  await page.evaluate(() => window.line.dispatchEvent(new Event('ended')))
  await page.getByText(/设备已断开/).waitFor()
  await stopped()
  assert.equal(await grades.count(), 0)
  await unchangedHistory()
  // A connected but silent input must not present five misleading zero scores.
  await page.evaluate(() => (window.hz = 0))
  await click('开始演唱')
  await page.locator('.lane-info .count').waitFor()
  await stopped()
  await page
    .locator('.vocals .phrase-summary')
    .getByText(/未计分/)
    .waitFor()
  assert.equal(await metrics.count(), 0)
  await unchangedHistory()
  await page.evaluate(() => (window.hz = 220))
  await click('开始演唱')
  await page.locator('.lane-info .count').waitFor()
  await click('虚拟乐器')
  await page.locator('.vocals').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.line.readyState), 'ended')
  await page.evaluate(() => window.vctx.close())
  await unchangedHistory()
  await page.reload()
  await click('歌唱练习')
  await idle()
  assert.match(await select.locator('option:checked').innerText(), /单音验证/)
  assert.equal(await f('演唱八度').inputValue(), 'lower')
  assert.equal(await f('当前歌词').innerText(), '第一句')
  assert.equal(await grades.count(), 0)
  assert.equal(await metrics.count(), 0)
  assert.equal(await page.locator('.vocal-trace').count(), 0)
  assert.deepEqual(await stored('tape'), tapes)
  await unchangedHistory()
}
