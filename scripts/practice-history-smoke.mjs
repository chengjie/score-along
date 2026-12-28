import assert from 'node:assert/strict'
import { practiceLayout } from './practice-tools-smoke.mjs'
import { installScoreInput, recordedTapes } from './score-test-input.mjs'

// This database lives only inside the isolated browser context. Keep the two
// live assessments intact and simulate two earlier days with the same issue.
function historyRows(page, extend = false) {
  return page.evaluate(async (extend) => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await read(indexedDB.open('studio-learning'))
    try {
      const rows = await read(
        db.transaction('items').objectStore('items').index('kind').getAll('practiceReview'),
      )
      rows.sort((a, b) => a.time - b.time)
      if (extend) {
        const tx = db.transaction('items', 'readwrite')
        const store = tx.objectStore('items')
        const { tape, ...earlier } = rows[0]
        store.add({ ...earlier, id: 'different-speed', time: earlier.time - 60000, bpm: 190 })
        for (const days of [1, 2]) {
          const date = new Date(earlier.time)
          date.setDate(date.getDate() - days)
          store.add({ ...earlier, id: crypto.randomUUID(), time: date.getTime() })
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
        })
      }
      return rows.map(({ id, score, sheet, bpm, tape, harmonicaShift }) => ({
        id,
        score,
        sheet,
        bpm,
        tape,
        harmonicaShift,
      }))
    } finally {
      db.close()
    }
  }, extend)
}

// Inspect the WAV delivered to the player. A label swap, duplicate clip or
// stale blob should fail even if both play buttons react to clicks.
async function monitorClips(page) {
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play
    window.reviewClips = []
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:')) {
        window.reviewClips.push(
          fetch(this.src).then(async (response) => {
            const bytes = await response.arrayBuffer()
            const pcm = new Int16Array(bytes, 44)
            const rate = new DataView(bytes).getUint32(24, true)
            let cycles = 0
            for (let i = 1; i < pcm.length; i++) if (pcm[i - 1] <= 0 && pcm[i] > 0) cycles++
            const first = pcm.findIndex((v) => v !== 0)
            const last = pcm.findLastIndex((v) => v !== 0)
            return { samples: pcm.length, hz: (cycles * rate) / (last - first + 1) }
          }),
        )
      }
      return play.call(this)
    }
  })
}

export async function practiceHistorySmoke(page, click, shot) {
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  const dialog = page.getByRole('dialog', { name: '本次反馈' })
  const history = page.getByRole('region', { name: '练习回顾', exact: true })
  const action = (root, name) => root.getByRole('button', { name, exact: true })
  const automatic = history.getByLabel('自动记录本曲评分', { exact: true })
  const saved = action(dialog, '评分已保存')
  async function saveRecording() {
    await action(dialog, '保存到录音库').click()
    await dialog.getByText(/已保存到录音库/).waitFor()
  }
  async function openHistory() {
    await action(dialog, '练习回顾').click()
    await dialog.waitFor({ state: 'hidden' })
    await history.waitFor()
  }
  async function fits() {
    const overflow = await page
      .locator(
        'main,.tool-dock,.tool-scroll,.tool-bottom,.practice-area,[aria-label="练习回顾"],[aria-label="跨次对比"]',
      )
      .evaluateAll((nodes) =>
        nodes.filter((n) => n.scrollWidth > n.clientWidth + 2).map((n) => n.className),
      )
    assert.deepEqual(overflow, [])
  }

  // One beat of rest, then a single held C4 across the barline.
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '跨次校准.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from([
      77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 9, 96, 144, 60, 90,
      131, 0, 128, 60, 0,
    ]),
  })
  const title = page.getByRole('heading', { name: '跨次校准', exact: true })
  await title.waitFor()
  assert.equal(await title.getAttribute('title'), '跨次校准.mid')
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  const instrument = page.getByLabel('跟谱对象', { exact: true })
  for (const id of ['piano', 'harmonica']) {
    await instrument.selectOption(id)
    await page.getByLabel('五线谱', { exact: true }).check()
    await page.getByLabel('简谱', { exact: true }).check()
    await page.locator('.paper .vf-stavenote').first().waitFor()
    const written = page.locator('.paper button[data-note="1"]')
    assert.match(await written.getAttribute('aria-label'), /C4，简谱 1/)
    assert.equal(await written.locator('.octaves i').count(), 0)
  }
  await page.getByLabel('跟谱速度', { exact: true }).fill('200')
  await click('开麦评分')
  await page.getByLabel('录下本次练习', { exact: true }).check()
  const mic = await installScoreInput(page)
  assert.equal(await instrument.inputValue(), 'harmonica')
  // The written C4 must fail. The same pitch class in the actual middle register passes.
  await mic.start(261.626, { onset: 1500 })
  assert.equal(await mic.finish(3000), '本段 35 分')
  const gradedLayout = await practiceLayout(page)
  await click('演奏点评')
  assert.match(await dialog.locator('.mistakes').innerText(), /C5 → C4 · 错音/)
  await action(dialog, '保存本次评分').waitFor()
  assert.deepEqual(await historyRows(page), [])
  await action(dialog, '保存本次评分').click()
  await saved.waitFor()
  assert(await saved.isDisabled())
  const first = await historyRows(page)
  assert.equal(first.length, 1)
  assert.equal(first[0].score, 35)
  assert.equal(first[0].tape, undefined)
  assert.deepEqual(await recordedTapes(page), [])
  await saveRecording()
  await openHistory()
  assert.deepEqual(await practiceLayout(page), gradedLayout)
  assert(!(await automatic.isChecked()))
  await automatic.check()
  assert(await automatic.isChecked())
  await click('返回跟谱控制')
  assert.deepEqual(await practiceLayout(page), gradedLayout)

  await mic.start(523.251, { onset: 1500 })
  assert.equal(await mic.finish(3000), '本段 100 分')
  await click('演奏点评')
  await saved.waitFor()
  assert(await saved.isDisabled())
  assert.equal((await historyRows(page)).length, 2)
  assert.equal((await recordedTapes(page)).length, 1)
  await saveRecording()
  await openHistory()
  const comparison = history.getByRole('group', { name: '跨次对比' })
  await comparison.waitFor()
  assert.match(await comparison.innerText(), /35/)
  assert.match(await comparison.innerText(), /100/)
  const audio = history.getByRole('group', { name: '对照回听' })
  await action(audio, '听本次录音').waitFor()
  const rows = await historyRows(page)
  assert.deepEqual(
    rows.map((r) => r.bpm),
    [200, 200],
  )
  assert.deepEqual(
    rows.map((r) => r.score),
    [35, 100],
  )
  assert.deepEqual(
    rows.map((r) => r.harmonicaShift),
    [12, 12],
  )
  assert.deepEqual(
    (await recordedTapes(page)).map((r) => r.harmonicaShift),
    [12, 12],
  )
  assert.equal(rows[0].id, first[0].id)
  assert.equal(rows[0].sheet, rows[1].sheet)
  assert.deepEqual(rows.map((r) => r.tape).sort(), (await recordedTapes(page)).map((t) => t.id).sort())
  await fits()
  await page.clock.runFor(320)
  await shot('practice-history-1220')
  await monitorClips(page)
  await action(audio, '听前次录音').click()
  await action(audio, '停止前次录音').waitFor()
  await action(audio, '听本次录音').click()
  await action(audio, '听前次录音').waitFor()
  await action(audio, '停止本次录音').click()
  const clips = await page.evaluate(() => Promise.all(window.reviewClips))
  assert.equal(clips.length, 2)
  assert.equal(clips[0].samples, clips[1].samples)
  assert(
    Math.abs(clips[0].hz - 261.626) < 18 && Math.abs(clips[1].hz - 523.251) < 18,
    JSON.stringify(clips),
  )
  const scoredNote = page.locator('.paper button[data-note="1"]')
  const current = history.getByLabel('选择本次评分')
  await current.selectOption(rows[0].id)
  assert.equal(await scoredNote.getAttribute('data-grade'), 'miss')
  await current.selectOption(rows[1].id)
  assert.equal(await scoredNote.getAttribute('data-grade'), 'good')
  await comparison.locator('button.spot').click()
  await audio.getByText(/同一拍位/).waitFor()
  assert.deepEqual(await practiceLayout(page), gradedLayout)
  assert.equal(await page.locator('.paper button[data-practice="target"]').count(), 2)
  await fits()
  await action(history, '回到整段').click()
  assert.deepEqual(await practiceLayout(page), gradedLayout)
  await action(history, '长期弱点').click()
  assert.equal(await scoredNote.getAttribute('data-grade'), null)
  assert.equal(await history.locator('.weak-spot').count(), 0)
  assert.equal(await mic.requests(), 2)
  await mic.restore()

  await historyRows(page, true)
  await page.reload()
  await page.setViewportSize({ width: 940, height: 660 })
  await page.locator('.score-list li.local .book').filter({ hasText: '跨次校准' }).click()
  await page.evaluate(() => {
    window.drillRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.drillRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
  })
  await page.getByLabel('五线谱', { exact: true }).check()
  await page.locator('.paper .vf-stavenote').first().waitFor()
  const compactLayout = await practiceLayout(page)
  await click('练习工具')
  await click('练习回顾')
  await history.waitFor()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  assert(await automatic.isChecked())
  await comparison.waitFor()
  await history.getByLabel('选择前次评分').selectOption('different-speed')
  await history.getByText(/速度不同，/).waitFor()
  assert.equal(await comparison.count(), 0)
  assert.equal(await audio.count(), 0)
  await action(history, '长期弱点').click()
  const spot = history.locator('button.weak-spot,.weak-spot button')
  await spot.first().waitFor()
  assert.equal(await spot.count(), 1, 'a tied attack must appear only once')
  assert.match(await history.innerText(), /错音/)
  await fits()
  assert.equal(await spot.locator('.observations .hit').count(), 3)
  assert.equal(await spot.locator('.observations > span').count(), 4)
  await shot('practice-history-940')
  await spot.first().click()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  await click('开始局部练')
  const drill = page.getByRole('region', { name: '专项练习', exact: true })
  await action(drill, '暂停练习').waitFor()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  assert.equal(await page.locator('.paper button[data-practice="target"]').count(), 2)
  await action(drill, '回原位置').click()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  assert.equal(await page.evaluate(() => window.drillRequests), 0)
  assert.equal((await historyRows(page)).length, 5, 'a silent drill must not create a grade')
  await click('练习工具')
  await click('练习回顾')
  await history.getByText(/本曲已存 5 遍/).waitFor()
  // Editing in place keeps the document id, but an old feedback overlay
  // or a link to a different version would point to the wrong pitch.
  await click('返回跟谱控制')
  await click('编辑曲谱')
  await page.getByRole('region', { name: '曲谱编辑器' }).locator('[data-note="1"]').click()
  await click('升高半音')
  await click('保存并返回练习')
  await click('确认更新原谱')
  await click('练习工具')
  await click('练习回顾')
  await history.getByText(/这条记录来自其他谱本/).waitFor()
  assert.equal(await comparison.count(), 0)
  assert.equal(await scoredNote.getAttribute('data-grade'), null)
  await action(history, '管理记录').click()
  await action(history, '删除选中记录').click()
  await action(history, '确认删除').click()
  await history.getByText(/本曲已存 4 遍/).waitFor()
  assert.equal((await historyRows(page)).length, 4)
  await action(history, '管理记录').click()
  await action(history, '清空本曲记录').click()
  await action(history, '确认删除').click()
  await history.getByText(/本曲已存 0 遍/).waitFor()
  assert(!(await automatic.isChecked()))
  assert.deepEqual(await historyRows(page), [])
  assert.equal((await recordedTapes(page)).length, 2)
  assert.deepEqual(errors, [])
}
