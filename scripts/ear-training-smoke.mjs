import assert from 'node:assert/strict'

// Read the isolated page's real shelf, waiting for the answer transaction to
// commit. A duplicate review or an extra answer must fail, not go unnoticed.
async function reviews(page, count) {
  const handle = await page.waitForFunction(async (count) => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await read(indexedDB.open('studio-learning'))
    try {
      const store = db.transaction('items').objectStore('items')
      const rows = await read(store.index('kind').getAll('earReview'))
      if (rows.reduce((n, row) => n + row.answers.length, 0) >= count)
        return rows.sort((a, b) => a.time - b.time)
    } finally {
      db.close()
    }
  }, count)
  const rows = await handle.jsonValue()
  await handle.dispose()
  assert.equal(
    rows.reduce((n, row) => n + row.answers.length, 0),
    count,
  )
  return rows
}

async function monitor(page) {
  await page.evaluate(() => {
    window.earMicRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.earMicRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
    const connect = AudioNode.prototype.connect
    const samples = new Float32Array(2048)
    let meter, output
    AudioNode.prototype.connect = function (target, ...args) {
      if (target === this.context.destination) {
        output = this
        meter = this.context.createAnalyser()
        connect.call(this, meter)
      }
      return connect.call(this, target, ...args)
    }
    const disconnect = AudioNode.prototype.disconnect
    AudioNode.prototype.disconnect = function (...args) {
      const result = disconnect.apply(this, args)
      if (this === output && !args.length) output = undefined
      return result
    }
    window.earAudible = () => {
      if (!output || meter.context.state !== 'running') return false
      meter.getFloatTimeDomainData(samples)
      return samples.some((v) => Math.abs(v) > 0.001)
    }
    const start = AudioBufferSourceNode.prototype.start
    window.earSounds = []
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.earSounds.push({ buffer: this.buffer, rate: this.playbackRate.value })
      return start.apply(this, args)
    }
  })
}

export async function earTrainingSmoke(page, click, shot) {
  const trainer = page.locator('.ear-training')
  const play = trainer.locator('.ear-play')
  const choices = trainer.locator('.ear-answers button')
  const ready = trainer.locator('.ear-answers[data-ready="true"]')
  const feedback = trainer.locator('.ear-feedback')
  const history = page.locator('.ear-history')
  const hear = () => page.waitForFunction(() => window.earAudible())
  const silence = () => page.waitForFunction(() => !window.earAudible(), undefined, { timeout: 350 })
  const noMic = async () => assert.equal(await page.evaluate(() => window.earMicRequests), 0)
  const fits = async () => {
    const overflow = await page
      .locator('main,.ear-training,.ear-answers,.ear-history')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
      )
    assert.deepEqual(overflow, [])
  }
  const answer = async () => {
    await play.click()
    await ready.waitFor()
    await choices.first().click()
    await feedback.waitFor()
  }

  await monitor(page)
  await click('练耳')
  await choices.first().waitFor()
  assert.deepEqual(await choices.evaluateAll((els) => els.map((el) => +el.dataset.value)), [0, 4, 7])
  const instructions = trainer.locator('.ear-instructions')
  assert.equal(await instructions.innerText(), '点选项试音，播放题目后再作答。')
  assert.equal(await trainer.locator('.ear-foot button').count(), 0)
  assert.match(await trainer.locator('.ear-foot').innerText(), /首次选择自动记录在本机/)
  await fits()
  await shot('ear-training-1220')
  await choices.first().click()
  await hear()
  await page.keyboard.press('Escape')
  await silence()
  assert.equal(await ready.count(), 0)
  assert.deepEqual(await reviews(page, 0), [])

  // Always select Do. A balanced round must exercise the contrast action even
  // when its first question is Do. Replaying never adds another answer.
  await play.click()
  let compared = false
  for (let i = 1; i <= 5; i++) {
    await ready.waitFor()
    if (i === 1) {
      assert.equal(await instructions.innerText(), '请选择答案，可重复听题。')
      await play.click()
      await hear()
      await ready.waitFor()
      assert.deepEqual(await reviews(page, 0), [])
    }
    await trainer.locator('.ear-answers button[data-value="0"]').click()
    await feedback.waitFor()
    const rows = await reviews(page, i)
    assert.equal(rows.length, 1)
    const [row] = rows
    assert.equal(row.config.mode, 'degree')
    assert.equal(row.source, 'free')
    assert.equal(row.answers.at(-1).choice, 0)
    if (!compared && row.answers.at(-1).answer !== 0) {
      await shot('ear-contrast-1220')
      await page.evaluate(() => {
        window.earSounds = []
      })
      await click('对比听')
      await hear()
      await page.waitForFunction(() => window.earSounds.length >= 4)
      assert(
        await page.evaluate(() => {
          const [a, b, c, d] = window.earSounds
          return (
            a.buffer === c.buffer && a.rate === c.rate && (b.buffer !== d.buffer || b.rate !== d.rate)
          )
        }),
      )
      await page.keyboard.press('Escape')
      await silence()
      assert.deepEqual(await reviews(page, i), rows)
      compared = true
    }
    await trainer.locator('.ear-next').click()
  }
  assert(compared)
  await trainer.locator('.ear-summary').waitFor()
  const [first] = await reviews(page, 5)
  await trainer.locator('.ear-drill').click()
  assert.equal(await choices.count(), 2)
  await answer()
  const rows = await reviews(page, 6)
  assert.equal(rows.length, 2)
  assert.deepEqual(rows[0], first)
  assert.equal(rows[1].source, 'weak')
  await noMic()

  await page.setViewportSize({ width: 940, height: 660 })
  await page.reload()
  await page.locator('.score-library').waitFor()
  await monitor(page)
  await click('练耳')
  await choices.first().waitFor()
  await click('历史统计')
  await history.locator('.pair').first().waitFor()
  assert.deepEqual(await reviews(page, 6), rows)
  const counts = await history.locator('.overview dd').allTextContents()
  assert.equal(counts[1], '6 题')
  assert.equal(counts[2], first.answers.filter((a) => a.answer === a.choice).length * 20 + '%')
  assert.equal(counts[3], rows[1].answers[0].choice === rows[1].answers[0].answer ? '100%' : '0%')
  await fits()
  await shot('ear-history-940')
  await history.locator('.pair button').first().click()
  await choices.first().waitFor()
  assert.equal(await choices.count(), 2)
  await click('更换专项')
  await trainer.locator('.ear-weak .row button').first().click()
  assert.equal(await choices.count(), 2)

  await click('每日练耳')
  await answer()
  const daily = (await reviews(page, 7)).at(-1)
  assert.equal(daily.source, 'daily')
  assert.equal(daily.config.mode, 'degree')
  await click('自由练习')
  await click('听高低')
  await page.getByLabel('练耳音色', { exact: true }).selectOption('harmonica')
  await answer()
  const height = (await reviews(page, 8)).at(-1)
  assert.equal(height.config.mode, 'height')
  assert.equal(height.tone, 'harmonica')
  await click('辨音程')
  await page.getByLabel('练耳难度', { exact: true }).selectOption({ index: 3 })
  assert.equal(await choices.count(), 12)
  await answer()
  const interval = (await reviews(page, 9)).at(-1)
  assert.equal(interval.config.mode, 'interval')
  assert.equal(interval.config.level, 3)
  await fits()
  await shot('ear-interval-940')
  await play.click()
  await hear()
  await click('我的曲谱')
  await page.locator('.score-library').waitFor()
  await silence()

  // The old preferences shortcut and the new page shortcut work independently.
  await page.keyboard.press('Meta+6')
  await page.locator('.preferences').waitFor()
  await page.keyboard.press('Meta+7')
  await choices.first().waitFor()
  await click('听唱名')
  await click('切换浅色')
  await click('范围')
  const dialog = page.getByRole('dialog', { name: '练耳范围' })
  await dialog.getByLabel('主音').selectOption('2')
  await dialog.getByLabel('基础音区').selectOption('5')
  await dialog.getByRole('button', { name: '1', exact: true }).click()
  await dialog.getByRole('button', { name: '5', exact: true }).click()
  const apply = dialog.getByRole('button', { name: '应用并开始新一轮' })
  assert(await apply.isDisabled())
  await dialog.getByRole('button', { name: '1', exact: true }).click()
  await apply.click()
  assert.equal(await choices.count(), 2)
  await play.click()
  await ready.waitFor()
  // A temporary disk failure must keep the first answer available for retry.
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (value.kind === 'earReview') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('test', 'QuotaExceededError')
      }
      return put.call(this, value, ...args)
    }
  })
  await page.keyboard.press('3')
  await trainer.getByRole('alert').waitFor()
  await feedback.waitFor()
  await reviews(page, 9)
  await trainer.getByRole('button', { name: '重试' }).click()
  await trainer.getByRole('alert').waitFor({ state: 'hidden' })
  const custom = (await reviews(page, 10)).at(-1)
  assert.deepEqual(custom.config.choices, [0, 4])
  assert.equal(custom.answers[0].root, 74)
  assert.equal(custom.answers[0].choice, 4)
  await fits()
  await shot('ear-custom-940')

  await page.getByLabel('练耳难度', { exact: true }).selectOption('6')
  await page.evaluate(() => {
    window.earSounds = []
  })
  await play.click()
  await ready.waitFor()
  assert.equal(await page.evaluate(() => window.earSounds.length), 1)
  await page.keyboard.press('Meta+k')
  await page.getByLabel('全局搜索', { exact: true }).fill('听辨')
  await page.locator('dialog .hit').filter({ hasText: '练耳' }).click()
  await choices.first().waitFor()
  await noMic()
}
