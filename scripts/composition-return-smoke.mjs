import assert from 'node:assert/strict'

// The fixture and its earlier review live only inside this isolated test page.
function library(page, seed = false) {
  return page.evaluate(async (seed) => {
    const wait = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await wait(indexedDB.open('studio-learning'))
    try {
      const store = db.transaction('items', seed ? 'readwrite' : 'readonly').objectStore('items')
      const sheets = await wait(store.index('kind').getAll('sheet'))
      if (seed)
        await wait(
          store.add({
            kind: 'practiceReview',
            id: 'previous-score',
            sheet: sheets[0].id,
            time: Date.now(),
            version: 'a'.repeat(64),
            instrument: 'piano',
            mode: '标准跟谱',
            left: 10,
            right: 10,
            bpm: 72,
            a4: 440,
            tolerance: 30,
            topD: false,
            score: 95,
            notes: [{ index: 10, score: 95, issues: [], delay: 5, cents: 1, duration: 1600 }],
          }),
        )
      return { sheets, reviews: await wait(store.index('kind').getAll('practiceReview')) }
    } finally {
      db.close()
    }
  }, seed)
}

export async function returnSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const speed = field('跟谱速度')
  const dock = page.locator('.tool-dock')
  const sheet = page.locator('.score.on-stand .paper')
  const note = (i) => sheet.locator('button[data-note="' + i + '"]')
  const files = page.locator('dialog.composition-files[open]')
  const source = page.locator('dialog.compose-source[open]')
  const paper = page.getByRole('region', { name: '创作谱面' })
  const indices = (selector) =>
    sheet
      .locator('button[data-note]' + selector)
      .evaluateAll((nodes) => nodes.map((el) => Number(el.dataset.note)))
  const practice = async () => {
    await click('练习')
    await files.getByRole('button', { name: '练习', exact: true }).click()
    await note(0).waitFor()
  }
  await page.evaluate(() => {
    window.inputRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.inputRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
  })
  await click('新建曲谱')
  await field('作品名称').fill('选段往返')
  await field('创作速度').fill('96')
  await click('输入简谱')
  await field('数字简谱').fill(Array(8).fill('1:2 0:2').join(' | '))
  await click('确认插入')
  await practice()
  const [saved] = (await library(page)).sheets
  assert.equal(saved.bpm, 96)
  await click('曲谱选项')
  await click('☆ 收藏')
  await page
    .getByText(/已收藏曲谱/)
    .first()
    .waitFor()
  await click('返回跟谱控制')
  await speed.fill('72')
  await click('循环设置')
  await field('循环遍数').selectOption('3')
  await field('每遍间隔').selectOption('5')
  await page.keyboard.press('Escape')
  await click('选段与书签')
  await field('选段起点').selectOption('9')
  await field('选段终点').selectOption('10')
  await field('书签名').fill('原谱断点')
  await page.locator('.bookmarks').getByRole('button', { name: '保存这段练习' }).click()
  await page
    .getByText(/练习已存为书签/)
    .first()
    .waitFor()
  await click('返回跟谱控制')
  await note(10).click()
  const before = await library(page, true)
  const [original] = before.sheets
  assert.equal(original.time, saved.time)
  assert.equal(original.star, true)
  assert.equal(original.marks.length, 1)
  assert.equal(original.marks[0].bpm, 72)
  await click('练习工具')
  await click('用选段创作')
  await source.getByText(/将扩展至第 5–6 小节/).waitFor()
  await source.getByText(/96 BPM/).waitFor()
  await shot('composition-source-extension')
  await click('取消')
  assert.deepEqual(await indices(':not(.outside)'), [9, 10])
  assert.deepEqual(await indices('[aria-current="true"]'), [10])
  // A manual tool choice and its temporary transport must not rewrite
  // the narrower range and loop kept on the underlying stand.
  await click('分段练习')
  await field('查看范围').selectOption({ label: '全曲' })
  await field('分句长度').selectOption('2')
  await click('第 3 段 · 小节 5')
  await speed.fill('61')
  await field('专项遍数').selectOption('twice')
  await click('用选段创作')
  await source.getByText(/第 5–6 小节.*96 BPM/).waitFor()
  assert.equal(await source.locator('.extent').count(), 0)
  await click('新建副本')
  await paper.waitFor()
  assert.equal(await paper.locator('button[data-note]').count(), 4)
  assert.equal(await field('创作速度').inputValue(), '96')
  await click('写入')
  await click('C4')
  await field('创作速度').fill('110')
  await practice()
  assert.equal(await speed.inputValue(), '110')
  const copy = (await library(page)).sheets.find((s) => s.id !== original.id)
  assert.equal(copy.steps.length, 5)
  assert.equal(copy.star, false)
  assert.equal(copy.marks.length, 0)
  await click('曲谱库')
  await click('更多操作 · ' + copy.name)
  await click('编辑分类')
  await field('曲谱分类').fill('另一分类')
  await click('保存分类')
  await field('曲谱分类').waitFor({ state: 'detached' })
  await click('返回看谱')
  await click('返回编辑')
  await paper.waitFor()
  // A saved composition must still be writable after changing its library category.
  await field('创作速度').fill('112')
  await click('保存')
  await page.getByText('曲谱已保存', { exact: true }).first().waitFor()
  assert(await files.isHidden())
  await click('返回上一页')
  await note(10).waitFor()
  await dock.waitFor()
  assert.deepEqual(await indices('[data-practice="target"]'), [8, 9, 10, 11])
  assert.equal(await speed.inputValue(), '61')
  assert.equal(await field('分句长度').inputValue(), '2')
  assert.equal(await field('专项遍数').inputValue(), 'twice')
  await shot('composition-return')
  await click('返回跟谱控制')
  assert.deepEqual(await indices(':not(.outside)'), [9, 10])
  assert.deepEqual(await indices('[aria-current="true"]'), [10])
  assert.equal(await speed.inputValue(), '72')
  assert(await field('循环').isChecked())
  await click('循环设置')
  assert.equal(await field('循环遍数').inputValue(), '3')
  assert.equal(await field('每遍间隔').inputValue(), '5')
  await page.keyboard.press('Escape')
  const after = await library(page)
  assert.deepEqual(
    after.sheets.find((s) => s.id === original.id),
    original,
  )
  assert.deepEqual(after.reviews, before.reviews)
  const recategorized = after.sheets.find((s) => s.id === copy.id)
  assert.equal(recategorized.category, '另一分类')
  assert.equal(recategorized.bpm, 112)
  assert(recategorized.time > copy.time)

  // Reclassifying the original must preserve the bookmark, rating and active practice.
  await click('曲谱库')
  await click('更多操作 · ' + original.name)
  await click('编辑分类')
  await field('曲谱分类').fill('每日复习')
  await click('保存分类')
  await field('曲谱分类').waitFor({ state: 'detached' })
  const savedAgain = await library(page)
  const changed = savedAgain.sheets.find((s) => s.id === original.id)
  assert.deepEqual(changed, { ...original, category: '每日复习', time: changed.time })
  assert.deepEqual(savedAgain.reviews, before.reviews)
  await page.locator('.score-list .book').filter({ hasText: '每日复习' }).click()
  await note(10).waitFor()
  assert.deepEqual(await indices('[aria-current="true"]'), [10])
  assert.deepEqual(await indices(':not(.outside)'), [9, 10])
  assert.equal(await speed.inputValue(), '72')
  assert.equal(await page.evaluate(() => window.inputRequests), 0)
}
