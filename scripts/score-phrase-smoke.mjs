import assert from 'node:assert/strict'

export async function scorePhraseSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const note = (index) => page.locator(`.paper [data-note="${index}"]`)
  const guide = page.getByRole('region', { name: '分句慢练' })
  const action = (name) => guide.getByRole('button', { name, exact: true })
  const summaryText = () => guide.locator('.practice-summary').getAttribute('title')
  const savedMark = page.getByRole('button', { name: '已存为书签' })
  const previous = action('上一句')
  const next = action('下一句')
  const card = page.locator('.launch')
  const resume = card.getByRole('button', { name: '继续慢练', exact: true })
  const full = card.getByRole('button', { name: '打开全曲', exact: true })
  const range = async (left, right) => {
    await note(left).waitFor()
    const selected = await page
      .locator('.paper [data-note]:not(.outside)')
      .evaluateAll((notes) => notes.map((note) => Number(note.dataset.note)))
    assert.deepEqual(
      selected,
      Array.from({ length: right - left + 1 }, (_, i) => left + i),
    )
  }
  const fit = async () => {
    const overflow = await page
      .locator('main, .launch, .score-head, .phrase-practice, .range-row')
      .evaluateAll((nodes) =>
        nodes.filter((node) => node.scrollWidth > node.clientWidth + 2).map((node) => node.className),
      )
    assert.deepEqual(overflow, [])
  }
  const ready = async (left, right, bpm) => {
    await action('直接跟练').waitFor()
    await range(left, right)
    assert.equal(await note(left).getAttribute('aria-current'), 'true')
    assert.match(await guide.innerText(), new RegExp(bpm + '\\s*BPM'))
    await fit()
  }
  const enter = async (left, right, bpm) => {
    await click('分句慢练')
    await ready(left, right, bpm)
  }
  const exit = async (speed) => {
    await action('自由练习').click()
    assert(await guide.isHidden())
    assert.equal(await field('跟谱速度').inputValue(), String(speed))
  }
  const checkLoop = async (loop, count, rest) => {
    assert.equal(await field('循环').isChecked(), loop)
    await click('循环设置')
    assert.equal(await field('循环遍数').inputValue(), count)
    assert.equal(await field('每遍间隔').inputValue(), rest)
    await page.keyboard.press('Escape')
  }

  function observeInput() {
    window.inputRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.inputRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
  }
  function observeAudio() {
    window.demoNotes = 0
    window.clickTimes = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (at, ...args) {
      if (this.buffer.duration < 0.08) window.clickTimes.push(at)
      else window.demoNotes++
      return start.call(this, at, ...args)
    }
  }
  const expectSilent = async () => {
    assert.deepEqual(
      await page.evaluate(() => [window.inputRequests, window.demoNotes, window.clickTimes.length]),
      [0, 0, 0],
    )
  }
  // The built-in theme has six two-bar phrases of seven notes each.
  const switchPhrase = async (button, number, bpm, plan) => {
    await button.click()
    await ready((number - 1) * 7, number * 7 - 1, bpm)
    const text = await guide.innerText()
    assert.match(text, new RegExp('第\\s*' + number + '\\s*/\\s*6\\s*句'))
    assert.match(await summaryText(), plan)
    assert.equal(await previous.isDisabled(), number === 1)
    assert.equal(await next.isDisabled(), number === 6)
    assert(await action('听本句示范').isVisible())
    await expectSilent()
  }
  const reopenLibrary = async () => {
    assert.equal(await page.evaluate(() => window.inputRequests), 0)
    await page.reload()
    await page.evaluate(observeInput)
    await page.evaluate(observeAudio)
    await resume.waitFor()
    assert(await full.isVisible())
    await fit()
  }

  // Enter the ordinary reader on the built-in public-domain score, bypassing onboarding.
  await page.evaluate(observeInput)
  await click('演奏练习')
  await note(10).click()
  assert.equal(await field('跟谱速度').inputValue(), '72')
  await field('跟谱速度').fill('90')
  await fit()
  await enter(7, 13, 54)
  await shot('phrase-current')
  // A preview uses the same playhead. It must not replace a live or paused phrase.
  const demo = guide.locator('.demo')
  const progress = page.locator('progress[aria-label="跟谱进度"]')
  assert(await demo.isEnabled())
  const demoBox = await demo.boundingBox()
  await field('跟谱速度').fill('200')
  await action('直接跟练').click()
  await action('暂停跟练').waitFor()
  assert(await previous.isDisabled())
  assert(await next.isDisabled())
  await page.waitForFunction(
    () => document.querySelector('progress[aria-label="跟谱进度"]').value > 0.5,
  )
  assert(await demo.isDisabled())
  assert.deepEqual(await demo.boundingBox(), demoBox)
  await action('暂停跟练').click()
  const pausedAt = await progress.evaluate((el) => el.value)
  assert(await demo.isDisabled())
  await page.mouse.click(demoBox.x + demoBox.width / 2, demoBox.y + demoBox.height / 2)
  assert.equal(await progress.evaluate((el) => el.value), pausedAt)
  await action('继续慢练').click()
  await page.waitForFunction(
    (beat) => document.querySelector('progress[aria-label="跟谱进度"]').value > beat,
    pausedAt,
  )
  await action('结束本轮').click()
  assert(await demo.isEnabled())
  assert.deepEqual(await demo.boundingBox(), demoBox)
  assert.equal(await progress.evaluate((el) => el.value), 0)
  await exit(90)
  await page.getByRole('button', { name: '全曲', exact: true }).waitFor()
  assert.equal(await note(10).getAttribute('aria-current'), 'true')

  // Three notes straddling two phrases. Inspect only Web Audio scheduling in the muted browser.
  await page.setViewportSize({ width: 940, height: 660 })
  await click('点谱选段')
  await note(5).click()
  await note(7).click()
  await range(5, 7)
  await fit()
  await enter(5, 7, 54)
  assert.match(await guide.innerText(), /第 6–8 音/)
  await page.evaluate(observeAudio)
  await action(/^听(本句|选段)示范$/).click()
  await action('开始慢练').waitFor({ timeout: 12000 })
  assert(await action('再听一遍').isVisible())
  assert.equal(await page.evaluate(() => window.demoNotes), 3)
  await action('开始慢练').click()
  await action('再练一次').waitFor({ timeout: 24000 })
  const beats = await page.evaluate(() => window.clickTimes)
  // One bar of count-in, then two four-beat passes at 75% of the original 72 BPM.
  assert.equal(beats.length, 4 + 2 * 4)
  assert(Math.abs(beats[8] - beats[4] - (4 * 60) / 54) < 0.01)
  assert.match(await guide.innerText(), /2\s*遍/)
  await fit()
  await shot('phrase-selection-complete-compact')
  await click('保存这段练习')
  await savedMark.waitFor()
  // The selection ends inside phrase two, so the next complete phrase is number three.
  await action('下一句').click()
  await action('听本句示范').waitFor()
  await range(14, 20)
  assert.equal(await note(14).getAttribute('aria-current'), 'true')
  await exit(90)
  await range(5, 7)
  await checkLoop(true, '0', '0')

  // One saved segment should go straight to the guide, even after a full reload.
  await reopenLibrary()
  assert.match(await card.innerText(), /54\s*BPM.*2\s*遍/s)
  await shot('resume-one-compact')
  await resume.click()
  await ready(5, 7, 54)
  assert(await page.getByRole('dialog').isHidden())
  assert.match(await summaryText(), /沿用书签.*2\s*遍/s)
  assert(await previous.isDisabled())
  await expectSilent()
  // Move past the entire saved selection without replaying it.
  await switchPhrase(next, 3, 54, /2\s*遍/)
  await switchPhrase(previous, 2, 54, /2\s*遍/)
  await switchPhrase(previous, 1, 54, /2\s*遍/)
  await shot('phrase-first-compact')
  // Opening the whole score must also work with a guide still open in this window.
  await click('曲谱库')
  await full.click()
  await page.getByRole('button', { name: '全曲', exact: true }).waitFor()
  assert(await guide.isHidden())
  assert.equal(await note(0).getAttribute('aria-current'), 'true')
  assert.equal(await field('跟谱速度').inputValue(), '72')
  await checkLoop(true, '0', '0')
  await expectSilent()

  // Save distinct settings and explicitly restore each mark before starting the guided exercise.
  await page.setViewportSize({ width: 1220, height: 806 })
  await field('跟谱速度').fill('90')
  await click('点谱选段')
  await note(5).click()
  await note(7).click()
  const marks = [
    { name: '有限', loop: true, count: '3', rest: '5', summary: /3\s*遍.*5\s*秒/ },
    { name: '一次', loop: false, count: '3', rest: '5', summary: /不循环|1\s*遍/ },
    { name: '不限', loop: true, count: '0', rest: '2', summary: /(无限|不限).*2\s*秒/ },
  ]
  for (const { name, loop, count, rest } of marks) {
    await click('循环设置')
    await field('循环遍数').selectOption(count)
    await field('每遍间隔').selectOption(rest)
    await page.keyboard.press('Escape')
    await field('循环').setChecked(loop)
    await click('选段与书签')
    await field('书签名').fill(name)
    await page.locator('.bookmarks').getByRole('button', { name: '保存这段练习' }).click()
    await page.getByRole('button', { name: name + ' · 90', exact: true }).waitFor()
    await click('返回跟谱控制')
  }
  await click('恢复全曲')
  await click('从书签恢复练习')
  await page.getByRole('button', { name: / · 54$/ }).click()
  await range(5, 7)
  assert.equal(await field('跟谱速度').inputValue(), '54')
  await checkLoop(true, '2', '0')
  for (const { name, loop, count, rest, summary } of marks) {
    await click('从书签恢复练习')
    await click(name + ' · 90')
    await enter(5, 7, 90)
    assert.match(await summaryText(), summary)
    if (!loop) {
      await action('直接跟练').click()
      await action('再练一次').waitFor({ timeout: 10000 })
      assert.match(await guide.innerText(), /已练习 1 遍/)
      assert(await savedMark.isVisible())
    }
    await exit(90)
    await range(5, 7)
    await checkLoop(loop, count, rest)
  }
  // A whole-score bookmark is an explicit selection. Clearing it returns to cursor mode.
  await click('恢复全曲')
  await click('保存这段练习')
  await savedMark.waitFor()
  await click('从书签恢复练习')
  await click('全曲 · 90')
  await note(10).click()
  await click('分句慢练')
  assert.match(await guide.innerText(), /全曲.*90 BPM/)
  assert.match(await summaryText(), /无限循环.*2 秒/)
  await exit(90)
  await click('取消选段')
  await note(10).click()
  await enter(7, 13, 54)
  await exit(90)

  // Several bookmarks require a choice. Pick a non-default pace and interval.
  await reopenLibrary()
  await shot('resume-many')
  await resume.click()
  const picker = page.getByRole('dialog', { name: '选择要慢练的书签', exact: true })
  await picker.waitFor()
  const bookmarks = picker.locator('.jump-mark')
  const originalBookmarks = await bookmarks.allTextContents()
  assert(await guide.isHidden())
  await expectSilent()
  await shot('resume-choose')
  await page.keyboard.press('Escape')
  await resume.waitFor()
  assert(await picker.isHidden())
  await resume.click()
  await picker.getByRole('button', { name: '有限 · 90', exact: true }).click()
  await ready(5, 7, 90)
  assert(await picker.isHidden())
  assert.match(await summaryText(), /沿用书签.*3\s*遍.*5\s*秒/s)
  await shot('resume-selected')
  await expectSilent()
  // Listening first must not lock the user into playing the bookmarked phrase.
  await action('听选段示范').click()
  await action('开始慢练').waitFor({ timeout: 10000 })
  assert.equal(await page.evaluate(() => window.demoNotes), 3)
  await page.evaluate(() => {
    window.demoNotes = 0
  })
  const plan = /3\s*遍.*5\s*秒/
  for (let number = 3; number <= 6; number++) await switchPhrase(next, number, 90, plan)
  await shot('phrase-last-bookmark')
  await switchPhrase(previous, 5, 90, plan)
  // Adjust on the preparation page. This round can diverge from the bookmark.
  await action('速度设置').click()
  await action('75% 慢练').click()
  await action('循环设置').click()
  await field('循环遍数').selectOption('2')
  await field('每遍间隔').selectOption('2')
  await page.keyboard.press('Escape')
  assert.doesNotMatch(await summaryText(), /沿用书签设置/)
  await switchPhrase(previous, 4, 54, /2\s*遍.*2\s*秒/)
  await exit(90)
  await range(5, 7)
  await checkLoop(true, '3', '5')
  await expectSilent()

  // Verify the persisted bookmark separately from the in-window return position.
  await reopenLibrary()
  await resume.click()
  await picker.waitFor()
  assert.deepEqual(await bookmarks.allTextContents(), originalBookmarks)
  await picker.getByRole('button', { name: '有限 · 90', exact: true }).click()
  await ready(5, 7, 90)
  assert.match(await summaryText(), plan)
  await expectSilent()

  // Score the phrase on screen, not the bookmark that opened the guide.
  await page.setViewportSize({ width: 940, height: 660 })
  await switchPhrase(next, 3, 90, plan)
  await action('速度设置').click()
  await action('75% 慢练').click()
  const mode = field('曲谱练习模式')
  const record = field('录下本次练习')
  const scoringReady = async (armed) => {
    await page.getByRole('button', { name: '开始评分', exact: true }).waitFor()
    assert(await guide.isHidden())
    assert.equal(await mode.inputValue(), 'beat')
    assert(await page.getByRole('button', { name: '开麦评分', pressed: true }).isVisible())
    await range(14, 20)
    assert.equal(await note(14).getAttribute('aria-current'), 'true')
    assert.equal(await field('跟谱速度').inputValue(), '54')
    assert.equal(await record.isChecked(), armed)
    await fit()
    await expectSilent()
  }
  assert.equal(await record.isChecked(), false)
  await click('本句评分')
  await scoringReady(false)
  await shot('phrase-score-ready-compact')

  // Leaving scoring must not enable recording in ordinary practice.
  await click('开麦评分')
  assert.equal(await record.isChecked(), false)
  await mode.selectOption('free')
  assert.equal(await record.and(page.locator(':enabled')).count(), 0)
  assert(await page.getByRole('button', { name: '开麦评分', exact: true }).isDisabled())
  await note(16).click()
  await mode.selectOption('beat')
  await click('开麦评分')
  await scoringReady(false)

  // Scoring uses the explicit recording choice. It suppresses the guide voice
  // for this take without changing the user's mode or selection.
  await click('开麦评分')
  await click('示范音')
  await note(16).click()
  await record.check()
  await click('开麦评分')
  await scoringReady(true)
  assert(await page.getByRole('button', { name: '示范音', exact: true }).isDisabled())
  await click('开始评分')
  await page
    .locator('.judge')
    .getByText(/麦克风未获授权/)
    .waitFor()
  assert.equal(await page.evaluate(() => window.inputRequests), 1)
  assert(await record.isChecked())
}
