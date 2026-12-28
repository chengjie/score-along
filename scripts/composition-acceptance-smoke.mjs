import assert from 'node:assert/strict'

async function sheets(page, changeCategory = false) {
  return page.evaluate(async (change) => {
    const read = (req) =>
      new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const db = await read(indexedDB.open('studio-learning'))
    try {
      const store = db.transaction('items', change ? 'readwrite' : 'readonly').objectStore('items')
      const saved = await read(store.index('kind').getAll('sheet'))
      // Simulate a prior app build which updated the category without changing the timestamp.
      if (change) await read(store.put({ ...saved[0], category: '其他分类' }))
      return saved
    } finally {
      db.close()
    }
  }, changeCategory)
}

export async function acceptanceSmoke(page, click, shot) {
  const screen = page.viewportSize()
  const composer = page.getByRole('region', { name: '曲谱编辑器' })
  const paper = composer.getByRole('region', { name: '创作谱面' })
  const note = (i) => paper.locator('button[data-note="' + i + '"]')
  const button = (name) => composer.getByRole('button', { name, exact: true })
  const files = page.locator('dialog.composition-files[open]')
  const fileButton = (name) => files.getByRole('button', { name, exact: true })
  const press = (key) => page.keyboard.press(key)
  const drafts = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('studio.composition.v1.'))
        .map((k) => JSON.parse(localStorage[k]))
        .sort((a, b) => b.modified - a.modified),
    )
  const music = async () => (await drafts())[0].music
  const canUnload = () =>
    page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
  const settle = () =>
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const withinWindow = async () => {
    await settle()
    assert(
      await composer.evaluate((el) =>
        [el, ...el.querySelectorAll('.tools-row,.compose-head,.input-panel')].every(
          (row) => row.scrollWidth <= row.clientWidth + 1,
        ),
      ),
    )
    assert(
      await composer
        .locator('.composition-piano')
        .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
    )
  }

  // Trying notes and changing instruments should not create a draft.
  await click('新建曲谱')
  await paper.focus()
  await press('Enter')
  await composer.getByText('先试一个音').waitFor()
  for (let i = 0; i < 5; i++) await button('C4').click()
  assert.equal(await paper.locator('button[data-note]').count(), 0)
  assert.equal((await drafts()).length, 0)
  const positions = async () => {
    await withinWindow()
    return Promise.all(['试听', '写入', '练习'].map((n) => button(n).boundingBox()))
  }
  const original = await positions()
  await click('吉他')
  await button('2 弦 1 品 C4').click()
  await composer.getByText('试音 C4', { exact: true }).waitFor()
  assert.deepEqual(await positions(), original)
  await click('口琴')
  await button('1 孔吹').click()
  await composer.getByText('谱面 C3', { exact: true }).waitFor()
  assert.match(await composer.locator('.piano-head > span').innerText(), /实奏 C4/)
  assert.deepEqual(await positions(), original)
  assert.equal((await drafts()).length, 0)
  await press('Enter')
  await click('写入')
  await click('½ 拍')
  await button('1 孔吹').click()
  await button('1 孔吹').click()
  assert.deepEqual(
    (await music()).notes.map((n) => [n.midi, n.length]),
    [
      [48, 1],
      [48, 0.5],
      [48, 0.5],
    ],
  )
  await note(0).click()
  await click('电脑键盘')
  await press('q')
  await button('替换此音').waitFor()
  await press('Escape')
  assert.equal(await button('替换此音').count(), 0)
  await press('Enter')
  assert.equal((await music()).notes[0].midi, 48)
  const head = paper.locator('.vf-notehead').first()
  const beforePitch = (await head.boundingBox()).y
  await button('1 孔吸').click()
  await click('替换此音')
  await settle()
  assert.deepEqual((await music()).notes[0], { midi: 50, length: 1 })
  assert.equal(await note(0).locator('.digit').textContent(), '2')
  assert((await head.boundingBox()).y < beforePitch)
  await click('撤销')
  await settle()
  assert.equal(await note(0).locator('.digit').textContent(), '1')
  assert.equal((await head.boundingBox()).y, beforePitch)
  await note(1).click()

  // Small window, keyboard-only replacement, undo/redo, playback and library save.
  await page.setViewportSize({ width: 940, height: 660 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // An unmarked degree 2 uses hole 5, one octave above the physical hole 1 draw.
  await press('2')
  await button('替换此音').waitFor()
  await withinWindow()
  await shot('composition-acceptance-compact')
  await press('Enter')
  assert.deepEqual((await music()).notes[1], { midi: 62, length: 0.5 })
  await press('Meta+z')
  assert.equal((await music()).notes[1].midi, 48)
  await press('Meta+Shift+z')
  assert.equal((await music()).notes[1].midi, 62)
  await press('Space')
  await button('暂停').waitFor()
  await press('Space')
  await button('继续').waitFor()
  await press('Escape')
  await press('Meta+s')
  await files.getByLabel('曲名').fill('键盘校验')
  await press('Enter')
  await composer.getByText('曲谱已保存', { exact: true }).first().waitFor()
  await press('Space')
  await button('暂停').waitFor()
  await press('Escape')
  await composer.getByLabel('简谱主音').selectOption('62')
  await press('1')
  await composer.getByText('音高相同 D4').waitFor()
  await press('Escape')
  await composer.getByLabel('试听范围').selectOption('all')
  await press('Space')
  await button('继续').waitFor()
  await press('Escape')
  await composer.getByLabel('简谱主音').selectOption('60')
  await click('按下推键')
  assert.match(await button('12 孔吸').getAttribute('title'), /C7/)
  await button('12 孔吸').click()
  await composer.getByText('谱面 C6', { exact: true }).waitFor()
  assert.match(await composer.locator('.piano-head > span').innerText(), /实奏 C7/)
  await press('Escape')
  await page.evaluate(() => localStorage.setItem('top', 'D7'))
  await page.reload()
  await click('编辑曲谱 · 键盘校验')
  await click('按下推键')
  await button('12 孔吸').click()
  await composer.getByText('谱面 D6', { exact: true }).waitFor()
  assert.match(await composer.locator('.piano-head > span').innerText(), /实奏 D7/)
  await press('Escape')
  assert.equal((await music()).notes.length, 3)
  await withinWindow()

  // A completed external edit cannot be overwritten by the open draft.
  await sheets(page, true)
  await click('练习')
  await files.getByLabel('曲名').fill('键盘校验')
  await files.getByLabel('分类').fill('测试')
  await files.getByLabel('创作练习对象').selectOption('voice')
  await fileButton('练习').click()
  await fileButton('回到草稿').waitFor()
  await shot('composition-acceptance-conflict')
  await fileButton('另存副本').click()
  assert.equal(await files.getByLabel('分类').inputValue(), '测试')
  assert.equal(await files.getByLabel('曲名').inputValue(), '键盘校验')
  assert.equal(await files.getByLabel('创作练习对象').inputValue(), 'voice')
  await fileButton('保存').click()
  await page.locator('.score.on-stand .paper button[data-note]').first().waitFor()
  await click('返回编辑')
  await paper.waitFor()
  const saved = await sheets(page)
  assert.equal(saved.length, 2)
  assert.equal(new Set(saved.map((s) => s.name)).size, 1)
  assert.deepEqual(saved.map((s) => s.category).sort(), ['其他分类', '测试'])
  assert.equal((await drafts()).length, 2)
  const current = (await drafts())[0]
  assert.equal(current.category, '测试')
  assert.equal(current.practice, 'voice')

  // A library failure keeps the same draft ID. Retry must update the same
  // sheet and must not change the other work with the same name.
  const title = composer.getByLabel('作品名称')
  await title.fill('重试入库')
  await page.evaluate(() => {
    const tx = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (name, mode, ...extra) {
      if (mode === 'readwrite') throw new DOMException('blocked', 'AbortError')
      return tx.call(this, name, mode, ...extra)
    }
    window.resumeLibrary = () => {
      IDBDatabase.prototype.transaction = tx
    }
  })
  await click('保存')
  await files.getByText(/未能存入曲库/).waitFor()
  assert.deepEqual(await sheets(page), saved)
  await page.evaluate(() => window.resumeLibrary())
  await fileButton('保存').click()
  await files.waitFor({ state: 'hidden' })
  const retried = await sheets(page)
  assert.equal(retried.length, 2)
  assert.equal(retried.find((s) => s.id === current.id).name, '重试入库')
  assert.deepEqual(
    retried.find((s) => s.id !== current.id),
    saved.find((s) => s.id !== current.id),
  )

  // The library and the local draft are independent stores. Persisting one cannot mask failure of the other.
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, v) {
      if (k.startsWith('studio.composition.v1.')) throw new DOMException('full', 'QuotaExceededError')
      return write.call(this, k, v)
    }
    window.resumeStorage = () => {
      Storage.prototype.setItem = write
    }
  })
  await title.fill('未保存的更改')
  await title.press('Enter')
  await button('草稿未保存 · 重试').waitFor()
  assert.equal(await canUnload(), false)
  await click('我的草稿')
  await fileButton('新建曲谱').click()
  await click('重试')
  await page.getByText(/仍无法保存/).waitFor()
  await click('放弃未保存更改')
  await click('取消')
  await click('留在此页')
  assert.equal(await title.inputValue(), '未保存的更改')
  await click('练习')
  await composer.getByText(/曲谱已保存，草稿未保存/).waitFor()
  assert.equal((await sheets(page)).length, 2)
  assert.equal((await drafts())[0].name, '重试入库')
  await click('返回上一页')
  await page.getByRole('button', { name: '留在此页' }).waitFor()
  await shot('composition-acceptance-retry')
  await page.evaluate(() => window.resumeStorage())
  await click('重试')
  await page.locator('.score-library').waitFor()
  await page.reload()
  await click('编辑曲谱 · 未保存的更改')
  await paper.waitFor()
  assert.equal(await title.inputValue(), '未保存的更改')
  assert.equal((await drafts())[0].id, current.id)
  assert.equal(await canUnload(), true)
  await click('我的草稿')
  await files.getByRole('button', { name: /^键盘校验/ }).click()
  assert.equal(await title.inputValue(), '键盘校验')
  assert.equal((await music()).notes.length, 3)
  assert.notEqual((await drafts())[0].id, current.id)

  // Use a real pointer drag across two engraved rows. The new phrase can be
  // edited, played and removed without touching the original bars.
  await page.setViewportSize(screen)
  await click('切换浅色')
  await click('我的草稿')
  await fileButton('新建曲谱').click()
  await click('输入简谱')
  const input = page.getByLabel('数字简谱')
  await input.fill('1:2 0:2 |\n1:2 8:2')
  await page.getByRole('button', { name: '定位错误' }).click()
  assert.equal(await input.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), '8:2')
  await press('Escape')
  await click('输入简谱')
  assert.equal(await input.inputValue(), '1:2 0:2 |\n1:2 8:2')
  await input.fill(Array(8).fill('1:2 0:2').join(' | '))
  await click('确认插入')
  await note(0).scrollIntoViewIfNeeded()
  await settle()
  const rows = paper.locator('.compose-row')
  const last = Number(await rows.nth(0).locator('button[data-note]').last().getAttribute('data-note'))
  const from = await note(last - 1).boundingBox()
  const to = await note(last + 2).boundingBox()
  assert(to.y > from.y)
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 })
  await page.mouse.up()
  const before = await music()
  assert.equal(before.cursor, last - 1)
  assert.equal(before.end, last + 2)
  await click('重复一次')
  const repeated = await music()
  assert.equal(repeated.cursor, last + 3)
  assert.equal(repeated.end, last + 6)
  assert.deepEqual(
    repeated.notes.slice(repeated.cursor, repeated.end + 1),
    before.notes.slice(before.cursor, before.end + 1),
  )
  await click('循环')
  await click('试听选段')
  await paper.locator('.playhead').waitFor()
  await click('停止试听')
  assert.deepEqual(await music(), repeated)
  await note(repeated.end - 1).click()
  await press('2')
  await press('Enter')
  const changed = await music()
  assert.equal(changed.notes[repeated.end - 1].midi, 62)
  assert.deepEqual(changed.notes.slice(0, repeated.cursor), before.notes.slice(0, repeated.cursor))
  await withinWindow()
  await shot('composition-acceptance-light')
  await press('Meta+z')
  await press('Meta+z')
  assert.deepEqual(await music(), before)
}
