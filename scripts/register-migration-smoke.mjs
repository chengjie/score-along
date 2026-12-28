import assert from 'node:assert/strict'
import { installScoreInput } from './score-test-input.mjs'

// The previous editor stored a written C5 for a middle 1, with no playing
// offset. Freeze its old version independently of today's scoreVersion().
const legacyVersion = 'b6cb750910e4f00a0685223c32341f5de9468822a92094afcc18316677c6f2cd'

async function records(page, seed) {
  return page.evaluate(async (seed) => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await read(indexedDB.open('studio-learning'))
    try {
      const tx = db.transaction('items', seed ? 'readwrite' : 'readonly')
      const store = tx.objectStore('items')
      if (!seed) return await read(store.getAll())
      for (const item of seed.rows) store.add(item)
      localStorage.setItem('studio.composition.v1.' + seed.draft.id, JSON.stringify(seed.draft))
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  }, seed)
}

export async function registerMigrationSmoke(page, click, shot) {
  const time = Date.now() - 60_000
  const bpm = 60
  const name = '旧口琴中音'
  const id = 'composition-32bdc20f-5bce-43b6-a13a-f22fb0800d92'
  const step = {
    bar: '1',
    offset: 0,
    start: 0,
    length: 1,
    unit: 1,
    beats: 4,
    fifths: 0,
    midi: 72,
    name: 'C5',
    tieIn: false,
    tieOut: false,
    slur: '',
  }
  const ordinary = {
    kind: 'sheet',
    id: 'unmarked',
    time,
    bpm,
    name: '未标记高音',
    category: '原创',
    star: false,
    marks: [],
    steps: [step],
  }
  const marks = [{ name: '慢练', left: 0, right: 0, bpm: 48, loop: true }]
  const legacy = { ...ordinary, name, id, tonicOctave: 5, marks }
  const draft = {
    id,
    name,
    category: legacy.category,
    modified: time,
    savedAt: time,
    instrument: 'harmonica',
    music: {
      notes: [{ midi: 72, length: 1 }],
      tonicOctave: 5,
      root: 60,
      beats: 4,
      bpm,
      cursor: 0,
      selected: true,
      gap: 0,
    },
  }
  const review = {
    kind: 'practiceReview',
    id: 'old-grade',
    time,
    sheet: id,
    version: legacyVersion,
    instrument: 'harmonica',
    mode: '标准跟谱',
    left: 0,
    right: 0,
    bpm,
    a4: 440,
    tolerance: 25,
    topD: false,
    score: 35,
    notes: [{ index: 0, score: 35, issues: ['错音'], cents: -1200, delay: 0, duration: 1000 }],
    tape: 'old-audio',
  }
  const tape = {
    kind: 'tape',
    id: review.tape,
    reviewId: review.id,
    sheet: id,
    time,
    bpm,
    title: name,
    start: 0,
    star: false,
    expires: 0,
    note: '',
    audio: Buffer.alloc(22050 * 2).toString('base64'),
  }
  const original = [legacy, ordinary, review, tape]
  await records(page, { rows: original, draft })
  const book = (title) => page.locator('.score-list li.local .book').filter({ hasText: title })
  const note = page.locator('.score.on-stand .paper button[data-note="0"]')
  const field = (title) => page.getByLabel(title, { exact: true })
  async function middle(button) {
    await button.waitFor()
    assert.match(await button.getAttribute('aria-label'), /C4，简谱 1/)
    assert.equal(await button.locator('.octaves i').count(), 0)
  }
  // Fail the last write once. No new score, review fingerprint or audio
  // offset should survive a failed transaction. A restart can retry safely.
  await page.addInitScript((id) => {
    if (sessionStorage.getItem('aborted') === id) return
    const update = IDBCursor.prototype.update
    IDBCursor.prototype.update = function (row) {
      const request = update.call(this, row)
      if (row.id === id) {
        request.onsuccess = () => {
          sessionStorage.setItem('aborted', id)
          request.transaction.abort()
        }
      }
      return request
    }
  }, tape.id)
  await page.reload()
  await book(name).waitFor()
  assert.equal(await page.evaluate(() => sessionStorage.getItem('aborted')), tape.id)
  const intact = await records(page)
  for (const row of original)
    assert.deepEqual(
      intact.find((r) => r.id === row.id),
      row,
    )
  await page.reload()
  await book(name).click()
  for (const instrument of ['piano', 'harmonica']) {
    await field('跟谱对象').selectOption(instrument)
    await field('五线谱').check()
    await field('简谱').check()
    await middle(note)
    assert.equal(
      await page.locator('.cursor .note-detail b').innerText(),
      instrument === 'piano' ? 'C4' : 'C5',
    )
  }
  await click('节拍器设置')
  await field('预备拍').selectOption('off')
  await click('关闭节拍设置')
  await field('跟谱速度').fill(String(bpm))
  await click('开麦评分')
  const mic = await installScoreInput(page)
  await mic.start(523.251)
  assert.equal(await mic.finish(1700), '本段 100 分')
  await mic.restore()
  await click('演奏点评')
  await click('保存本次评分')
  await page.getByRole('button', { name: '评分已保存' }).waitFor()
  await click('练习回顾')
  const history = page.getByRole('region', { name: '练习回顾', exact: true })
  const comparison = history.getByRole('group', { name: '跨次对比' })
  await comparison.waitFor()
  assert.deepEqual(await comparison.locator('.comparison b').allTextContents(), ['35', '100'])
  assert.equal(await field('选择前次评分').inputValue(), review.id)
  const playback = comparison.getByRole('button', { name: '听前次录音' })
  await playback.waitFor()
  assert(await playback.isEnabled())
  assert.match(await comparison.locator('button.spot').innerText(), /C5/)
  assert.doesNotMatch(await history.innerText(), /其他谱本|口琴演奏音区与记录不同/)
  await shot('register-migration-history')
  await click('返回跟谱控制')
  await click('我的曲谱')
  await click('编辑曲谱 · ' + name)
  const editorNote = page.locator('.composition-paper button[data-note="0"]')
  await middle(editorNote)
  assert.match(await page.locator('.piano-head > span').innerText(), /5 孔.*C5/)
  const draftKeys = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith('studio.composition.v1.')),
  )
  assert.deepEqual(draftKeys, ['studio.composition.v1.' + id])
  await click('保存')
  await page.getByText('曲谱已保存', { exact: true }).first().waitFor()
  await click('我的草稿')
  await click('另存副本')
  const copy = '旧谱另存'
  await field('曲名').fill(copy)
  await page
    .locator('dialog.composition-files[open]')
    .getByRole('button', { name: '保存', exact: true })
    .click()
  await page.locator('dialog.composition-files').waitFor({ state: 'hidden' })
  await page.reload()
  await book(ordinary.name).click()
  assert.match(await note.getAttribute('aria-label'), /C5，简谱 高1个八度 1/)
  assert.equal(await note.locator('.high i').count(), 1)
  await click('我的曲谱')
  await book(copy).click()
  await middle(note)
  await click('我的曲谱')
  await book(name).click()
  await middle(note)
  await click('练习工具')
  await click('练习回顾')
  await comparison.waitFor()
  assert.deepEqual(await comparison.locator('.comparison b').allTextContents(), ['35', '100'])
  const rows = await records(page)
  const saved = rows.find((r) => r.id === id)
  assert.equal(saved.time, time)
  assert.deepEqual(saved.marks, marks)
  assert.deepEqual(
    rows.find((r) => r.id === ordinary.id),
    ordinary,
  )
  assert.equal(rows.find((r) => r.name === copy).steps[0].midi, 60)
  assert.deepEqual(rows.find((r) => r.id === review.id).notes, review.notes)
  assert.equal(rows.find((r) => r.id === tape.id).audio, tape.audio)
}
