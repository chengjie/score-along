import assert from 'node:assert/strict'
import { librarySheets } from './editor-library-smoke.mjs'

export async function scoreRevisionSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const editor = page.getByRole('region', { name: '曲谱编辑器' })
  const note = (i) => page.locator(`.paper-scroll [data-note="${i}"]:visible`)
  const selected = (i) => editor.locator(`[data-note="${i}"][aria-current="true"]`)
  const checkPractice = async () => {
    await page.getByRole('button', { name: '开始练习', exact: true }).waitFor()
    assert.equal(await field('跟谱速度').inputValue(), '65')
    assert(await field('循环').isChecked())
    await click('循环设置')
    assert.equal(await field('循环遍数').inputValue(), '3')
    assert.equal(await field('每遍间隔').inputValue(), '5')
    await page.keyboard.press('Escape')
    await click('选段与书签')
    assert.equal(await field('选段起点').inputValue(), '4')
    // The final note of the selection now spans the bar line. Both halves
    // must stay inside the loop, including after restoring the bookmark.
    assert.equal(await field('选段终点').inputValue(), '8')
    await click('返回跟谱控制')
    assert.match(await note(7).getAttribute('title'), /C5.*延音开始/)
    assert.match(await note(8).getAttribute('title'), /C5.*保持延音/)
  }

  // Repeat one calibration pitch to make the edited note unambiguous.
  const tone = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>'
  const bars = [1, 2, 3].map(
    (i) =>
      `<measure number="${i}"><attributes><divisions>1</divisions><time><beats>4</beats>` +
      '<beat-type>4</beat-type></time></attributes>' +
      tone.repeat(4) +
      '</measure>',
  )
  await field('选择 MusicXML').setInputFiles({
    name: '校音.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<score-partwise><part>' + bars.join('') + '</part></score-partwise>'),
  })
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await field('五线谱').check()
  await note(5).dblclick()
  await field('跟谱速度').fill('65')
  await click('循环设置')
  await field('循环遍数').selectOption('3')
  await field('每遍间隔').selectOption('5')
  await page.keyboard.press('Escape')
  await click('选段与书签')
  await field('书签名').fill('跨小节校对')
  await page.locator('.bookmarks').getByRole('button', { name: '保存这段练习' }).click()
  await page.getByText(/练习已存为书签/).waitFor()
  await click('返回跟谱控制')
  await note(5).click()
  await click('编辑曲谱')
  await selected(5).waitFor()
  await editor.locator('.composition-piano.collapsed').waitFor()
  await click('展开乐器')
  await editor.locator('.composition-harmonica').waitFor()
  await click('收起乐器')
  await editor.locator('[data-note="7"]').click()
  await selected(7).waitFor()
  const pitch = editor.locator('.revision-pitch')
  assert.match(await pitch.innerText(), /C4/)
  assert.match(await selected(7).getAttribute('title'), /C4，简谱 1/)
  // Replacing a rest with an unmarked degree must write the score octave.
  await page.keyboard.press('0')
  assert.equal(await pitch.innerText(), '休止')
  await page.keyboard.press('1')
  assert.match(await selected(7).getAttribute('title'), /C4，简谱 1/)
  await click('升高半音')
  assert.match(await selected(7).getAttribute('title'), /C♯4|D♭4/)
  await click('撤销')
  assert.match(await pitch.innerText(), /C4/)
  // The adjusted C5 remains written at C5 but sounds C6 on harmonica.
  const sample = page.waitForRequest('**/samples/harmonica-84-normal.flac')
  await click('升高八度')
  await sample
  assert.match(await selected(7).getAttribute('title'), /C5/)
  await click('½ 拍')
  assert.match(await editor.locator('.inputbar strong').innerText(), /0\.5 拍/)
  await click('撤销')
  assert.match(await editor.locator('.inputbar strong').innerText(), /1 拍/)
  await click('重做')
  assert.match(await editor.locator('.inputbar strong').innerText(), /0\.5 拍/)

  // Count Web Audio events in the muted browser, including fallback tones.
  await page.evaluate(() => {
    window.revisionSounds = 0
    window.revisionStops = 0
    for (const node of [AudioBufferSourceNode, OscillatorNode]) {
      const start = node.prototype.start
      node.prototype.start = function (...args) {
        window.revisionSounds++
        this.addEventListener('ended', () => window.revisionStops++, { once: true })
        return start.apply(this, args)
      }
    }
  })
  await click('试听此音')
  await page.waitForFunction(() => window.revisionStops > 0)
  assert.equal(await page.evaluate(() => window.revisionSounds), 1)
  assert.equal(await editor.getByRole('alert').count(), 0)
  await click('2 拍')
  await editor.locator('[data-note="8"].tied').waitFor()
  for (const [width, height] of [
    [1220, 806],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    assert(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    for (const name of ['撤销', '试听此音', '保存并返回练习']) {
      const box = await page.getByRole('button', { name, exact: true }).boundingBox()
      assert(box && box.y >= 0 && box.y + box.height <= height + 1, name)
    }
    await shot('score-revision-' + width)
  }
  await click('保存并返回练习')
  await editor.waitFor({ state: 'hidden' })
  await checkPractice()
  await note(5).waitFor()
  assert.equal(
    await note(5).getAttribute('aria-current'),
    'true',
    'keep the practice cursor, not the edited note',
  )
  await shot('score-revision-resumed')
  assert.equal(await page.evaluate(() => window.revisionSounds), 1, 'saving must not start playback')
  await page.reload()
  const saved = page.locator('.score-list li.local')
  await saved.first().waitFor()
  assert.equal(await saved.count(), 1)
  await saved.getByRole('button', { name: /恢复练习.*1 个书签/ }).click()
  await click('跨小节校对 · 65')
  await checkPractice()

  // The slow-practice overlay and the underlying free session have distinct settings.
  await click('分句慢练')
  const guide = page.getByRole('region', { name: '分句慢练' })
  await guide.getByRole('button', { name: '循环设置' }).click()
  await field('循环遍数').selectOption('2')
  await field('每遍间隔').selectOption('2')
  await page.keyboard.press('Escape')
  await click('编辑曲谱')
  await selected(4).waitFor()
  await page.keyboard.press('ArrowRight')
  await selected(5).waitFor()
  await page.keyboard.press('ArrowUp')
  assert.match(await pitch.innerText(), /C♯4|D♭4/)
  await page.keyboard.press('Meta+z')
  assert.equal(await pitch.innerText(), 'C4')
  await click('升高半音')
  // Back keeps an unsaved draft and the original slow-practice session.
  await click('返回练习')
  await guide.getByRole('button', { name: '直接跟练' }).waitFor()
  assert.match(await guide.locator('.practice-summary').getAttribute('title'), /2\s*遍.*2\s*秒/s)
  assert.match(await note(5).getAttribute('title'), /C4/)
  await click('编辑曲谱')
  await selected(4).waitFor()
  await editor.locator('[data-note="5"]').click()
  assert.match(await pitch.innerText(), /C♯4|D♭4/)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (args[0]?.kind === 'sheet') throw new DOMException('test', 'QuotaExceededError')
      return put.apply(this, args)
    }
    window.restorePut = () => {
      IDBObjectStore.prototype.put = put
    }
  })
  await click('保存并返回练习')
  const files = page.locator('dialog.composition-files[open]')
  await files.getByRole('alert').waitFor()
  assert.match(await pitch.innerText(), /C♯4|D♭4/)
  await page.evaluate(() => window.restorePut())
  await click('取消')
  await click('另存副本')
  await files.getByRole('button', { name: '保存', exact: true }).click()
  await guide.getByRole('button', { name: '直接跟练' }).waitFor()
  assert.match(await guide.locator('.practice-summary').getAttribute('title'), /2\s*遍.*2\s*秒/s)
  await click('自由练习')
  await checkPractice()
  assert.match(await note(5).getAttribute('title'), /C♯4|D♭4/)
  await page.reload()
  await saved.first().waitFor()
  assert.equal(await saved.count(), 2)
  await saved.filter({ hasNotText: '副本' }).locator('.book').first().click()
  await note(5).waitFor()
  assert.match(await note(5).getAttribute('title'), /C4/)

  // A not-yet-saved preview also supports editing the current note. Saving
  // repeatedly updates one new entry and does not move the practice cursor.
  const originalRows = await librarySheets(page)
  await click('曲谱库')
  await field('选择 MusicXML').setInputFiles({
    name: '临时校音.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<score-partwise><part>' + bars[0] + '</part></score-partwise>'),
  })
  await page.locator('.score-title h2[title="临时校音.xml"]').waitFor()
  await note(2).click()
  await click('选段与书签')
  await click('编辑此音')
  await selected(2).waitFor()
  await click('升高半音')
  const draftKeys = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((key) => key.startsWith('studio.composition.v1.'))
        .sort(),
    )
  const beforeReturn = await draftKeys()
  await click('返回练习')
  assert.match(await note(2).getAttribute('title'), /C4/)
  await click('编辑曲谱')
  await selected(2).waitFor()
  assert.match(await pitch.innerText(), /C♯4|D♭4/)
  assert.deepEqual(await draftKeys(), beforeReturn)
  await page.keyboard.press('Meta+s')
  await editor.getByText('曲谱已保存', { exact: true }).first().waitFor()
  const created = (await librarySheets(page)).find((s) => s.name === '临时校音.xml')
  assert.deepEqual(
    created.steps.map((n) => n.midi),
    [60, 60, 61, 60],
  )
  await click('升高半音')
  await click('保存并返回练习')
  await editor.waitFor({ state: 'hidden' })
  assert.equal(await note(2).getAttribute('aria-current'), 'true')
  assert.match(await note(2).getAttribute('title'), /D4/)
  const updatedRows = await librarySheets(page)
  assert.deepEqual(
    updatedRows.filter((s) => s.id !== created.id),
    originalRows,
  )
  assert.deepEqual(
    updatedRows.find((s) => s.id === created.id).steps.map((n) => n.midi),
    [60, 60, 62, 60],
  )
}
