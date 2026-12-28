import assert from 'node:assert/strict'

// Simulate an upgrade without accessing a user's library or drafts.
export async function creationSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const dialog = page.locator('dialog[open]')
  const checkAdvancedLayout = async () => {
    const layout = await dialog.evaluate((el) => {
      const controls = el.querySelectorAll('select, input:not([type="checkbox"])')
      const sections = el.querySelector('.sections')
      return {
        heights: [...new Set([...controls].filter((c) => c.offsetHeight).map((c) => c.offsetHeight))],
        widthFits: sections.scrollWidth <= sections.clientWidth,
        footerFits: el.querySelector('footer').getBoundingClientRect().bottom <= innerHeight,
      }
    })
    assert.deepEqual(layout, { heights: [34], widthFits: true, footerFits: true })
  }
  const files = page.locator('dialog.composition-files[open]')
  const title = field('作品名称')
  const note = page.locator('.composition-paper button[data-note="0"]')
  const reload = async () => {
    await page.reload()
    await page.locator('.score-library').waitFor()
  }
  const drafts = () =>
    page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('studio.composition.v1.'))
        .map((k) => JSON.parse(localStorage.getItem(k))),
    )
  const sheets = () =>
    page.evaluate(async () => {
      const read = (request) =>
        new Promise((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const db = await read(indexedDB.open('studio-learning'))
      try {
        return await read(db.transaction('items').objectStore('items').index('kind').getAll('sheet'))
      } finally {
        db.close()
      }
    })
  const step = {
    midi: 60,
    length: 1,
    start: 0,
    offset: 0,
    unit: 1,
    beats: 4,
    bar: '1',
    fifths: 0,
    name: 'C4',
    tieIn: false,
    tieOut: false,
    slur: '',
  }
  const part = { name: '校对声部', bpm: 90, steps: [step] }
  const old = JSON.stringify({
    title: '旧谱草稿',
    tempo: 86,
    width: 4,
    root: 60,
    shift: 12,
    raw: '1:未完',
    other: [part],
    notes: [{ midi: 60, length: 1, chord: [64], lyric: '旧', dynamic: 'mf' }],
  })
  const v1 = {
    id: 'composition-00000000-0000-4000-8000-000000000001',
    name: '旧创作草稿',
    category: '原创',
    modified: Date.now(),
    music: {
      notes: [{ midi: 60, length: 1 }],
      cursor: 0,
      selected: true,
      gap: 0,
      bpm: 80,
      root: 60,
      beats: 4,
    },
  }
  const sheet = {
    id: 'original-sheet',
    kind: 'sheet',
    name: '原谱校对',
    category: '',
    tags: ['合奏'],
    marks: [],
    star: true,
    time: Date.now(),
    bpm: 88,
    steps: [step],
    parts: [part],
  }
  await page.evaluate(
    async ({ old, v1, sheet }) => {
      localStorage.setItem('studio.editor.draft', old)
      localStorage.setItem('studio.composition.v1.' + v1.id, JSON.stringify(v1))
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('studio-learning')
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('items', 'readwrite')
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
          tx.objectStore('items').add(sheet)
        }
      })
    },
    { old, v1, sheet },
  )
  await reload()
  await click('继续编辑')
  assert.equal(await title.inputValue(), v1.name)
  await click('我的草稿')
  assert.equal(await files.locator('li').count(), 2)
  await files.getByRole('button', { name: /^旧谱草稿/ }).click()
  await note.waitFor()
  assert.equal(await field('创作速度').inputValue(), '86')
  await click('输入简谱')
  assert.equal(await field('数字简谱').inputValue(), '1:未完')
  assert(await dialog.getByRole('button', { name: '确认插入' }).isDisabled())
  await field('数字简谱').fill('1')
  await click('确认插入')
  const imported = (await drafts()).find((d) => d.legacy)
  assert.deepEqual(
    imported.music.notes.map((n) => n.midi),
    [72, 72],
  )
  assert.deepEqual(imported.music.parts, [part])
  assert(!imported.raw)
  await note.click()
  await click('高级编辑')
  assert.equal(await field('和弦附加音').inputValue(), '76')
  assert.equal(await field('歌词').inputValue(), '旧')
  await field('歌词').fill('核对')
  await shot('creation-advanced')
  await click('替换')
  await click('撤销')
  const legacyNote = async () => (await drafts()).find((d) => d.legacy).music.notes[0]
  assert.equal((await legacyNote()).lyric, '旧')
  await click('重做')
  assert.equal((await legacyNote()).lyric, '核对')
  await click('高级编辑')
  await dialog.locator('summary').filter({ hasText: '附加声部' }).click()
  await checkAdvancedLayout()
  await click('移除声部 校对声部')
  await click('添加声部')
  await click('关闭')
  assert.equal((await drafts()).find((d) => d.legacy).music.parts[0].name, sheet.name)
  await click('撤销')
  await click('撤销')
  await reload()
  await click('继续编辑')
  assert.equal(await title.inputValue(), '旧谱草稿')
  const all = await drafts()
  assert.equal(all.length, 2)
  assert.deepEqual(all.find((d) => d.legacy).music.parts, [part])
  assert.deepEqual(
    all.find((d) => d.id === v1.id),
    v1,
  )
  assert.equal(await page.evaluate(() => localStorage.getItem('studio.editor.draft')), old)
  await click('返回上一页')
  await click('编辑曲谱 · 原谱校对')
  await note.click()
  await click('高级编辑')
  await field('歌词').fill('修订')
  await click('替换')
  await title.fill('已校对')
  assert.deepEqual(await sheets(), [sheet])
  const linked = (await drafts()).find((d) => d.sheetId === sheet.id)
  assert(linked && linked.id !== sheet.id)
  await click('练习')
  await files.getByRole('button', { name: '练习', exact: true }).click()
  await page.locator('.score.on-stand').waitFor()
  const saved = await sheets()
  assert.equal(saved.length, 1)
  for (const key of ['id', 'parts', 'category', 'tags', 'star', 'marks'])
    assert.deepEqual(saved[0][key], sheet[key])
  assert.equal(saved[0].steps[0].lyric, '修订')
  assert.equal(saved[0].name, '已校对')
  await click('返回编辑')
  assert.equal(await title.inputValue(), '已校对')
  assert.equal((await drafts()).find((d) => d.sheetId === sheet.id).id, linked.id)
  await click('我的曲谱')
  await click('快速预览 · 已校对')
  await click('另存副本')
  await click('新建副本')
  await note.waitFor()
  assert((await title.inputValue()).includes('改编'))
  await click('保存')
  await files.getByRole('button', { name: '保存', exact: true }).click()
  await files.waitFor({ state: 'hidden' })
  const copies = await sheets()
  assert.equal(copies.length, 2)
  assert.deepEqual(
    copies.find((d) => d.id === sheet.id),
    saved[0],
  )
  assert.deepEqual(copies.find((d) => d.id !== sheet.id).parts, [part])
  await click('更多操作')
  await click('导入曲谱')
  const xml =
    '<score-partwise><part><measure number="1"><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>'
  await field('导入曲谱文件').setInputFiles({
    name: '独立导入.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(xml),
  })
  await click('导入为新草稿')
  assert.equal(await title.inputValue(), '独立导入')
  assert.equal((await drafts()).length, 5)
  assert.deepEqual(await sheets(), copies)
  await note.click()
  await page.keyboard.press('Meta+c')
  await page.getByRole('button', { name: '粘贴', exact: true }).waitFor()
  await click('和弦')
  await page.setViewportSize({ width: 940, height: 660 })
  await shot('creation-compact')
  for (const bar of ['.compose-head', '.display']) {
    assert(
      await page
        .locator('.composer ' + bar)
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
        ),
      bar,
    )
  }
  await click('高级编辑')
  await checkAdvancedLayout()
  const pitch = field('编辑音高')
  const originalPitch = Number(await pitch.inputValue())
  const beats = field('拍数')
  const raise = dialog.getByRole('button', { name: '升高半音' })
  await raise.click()
  assert.equal(Number(await pitch.inputValue()), originalPitch + 1)
  await dialog.getByRole('button', { name: '降低半音' }).click()
  assert.equal(Number(await pitch.inputValue()), originalPitch)
  await dialog.getByRole('button', { name: '0.5 拍', exact: true }).click()
  assert.equal(await beats.inputValue(), '0.5')
  await beats.press('Minus')
  assert.equal(await beats.inputValue(), '1.5')
  await field('歌词').press('-')
  assert.equal(await field('歌词').inputValue(), '-')
  assert.equal(await beats.inputValue(), '1.5')
  assert.equal(await dialog.locator('.presets [aria-pressed=true]').count(), 0)
  await dialog.getByLabel('休止符', { exact: true }).check()
  assert(await pitch.isDisabled())
  assert(await raise.isDisabled())
  assert.match(await dialog.locator('.context').innerText(), /休止符 · 1.5 拍/)
  await shot('creation-compact-advanced')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await click('高级编辑')
  assert(await pitch.isEnabled())
  assert.equal(Number(await pitch.inputValue()), originalPitch)
  assert.equal(await beats.inputValue(), '1')
  await click('关闭')

  // Mac extraction is asynchronous. Existing text stays intact and a late
  // response must not land in the next draft after closing the dialog.
  await page.evaluate(() => {
    window.isTauri = true
    window.__TAURI_INTERNALS__ = {
      invoke: async (command) => {
        if (command !== 'read_pdf') throw Error(command)
        return new Promise((resolve) => {
          window.finishExtraction = resolve
        })
      },
    }
  })
  const pdf = async () => {
    await dialog.locator('input[type=file]').setInputFiles({
      name: '模拟校对.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('placeholder'),
    })
    await page.waitForFunction(() => !!window.finishExtraction)
  }
  const resolve = () =>
    page.evaluate(() => {
      window.finishExtraction('页眉\n0 0')
      delete window.finishExtraction
    })
  await click('输入简谱')
  await field('数字简谱').fill('0')
  await pdf()
  await resolve()
  await page.waitForFunction(
    () => document.querySelector('textarea[aria-label="数字简谱"]').value === '0\n0 0',
  )
  await pdf()
  await click('关闭')
  await click('我的草稿')
  await click('新建曲谱')
  await click('输入简谱')
  await resolve()
  assert.equal(await field('数字简谱').inputValue(), '')
  await page.evaluate(() => {
    window.isTauri = false
    delete window.__TAURI_INTERNALS__
  })
  await click('关闭')
  assert.equal((await drafts()).find((d) => d.name === '独立导入').raw, '0\n0 0')
}
