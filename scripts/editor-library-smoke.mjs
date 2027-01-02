import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Only the isolated test page owns this IndexedDB. Ask for sheets so a
// recording or a review can never accidentally be compared as a score.
export function librarySheets(page) {
  return page.evaluate(async () => {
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
}

export async function editorLibrarySmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const editor = page.getByRole('region', { name: '曲谱编辑器', exact: true })
  const note = editor.locator('button[data-note="0"]')
  const drafts = page.locator('.draft-list .open-draft')
  const local = page.locator('.score-list li.local')
  const original = '校音练习'
  const revised = '校音练习改稿'
  const renamed = '已改名的曲谱'
  const other = '第二份草稿'
  const fileDialog = page.locator('dialog.composition-files[open]')
  const intro = fileDialog.getByLabel('曲谱介绍', { exact: true })
  const firstIntro = '跟着节拍器数拍。\n注意起音。'
  const title = field('作品名称')
  const showDrafts = async () => {
    await click('草稿')
    await page.locator('.drafts').waitFor()
  }
  const save = async () => {
    await click('保存')
    await fileDialog.getByRole('button', { name: '保存', exact: true }).click()
    await fileDialog.waitFor({ state: 'hidden' })
    await editor.getByText('曲谱已保存', { exact: true }).first().waitFor()
  }
  const layout = async (label) => {
    for (const [width, height] of [
      [1220, 806],
      [940, 660],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const overflow = await page
        .locator(
          'main, .draft-list li, .collections, .score-library, .compose-head, .tools-row, dialog[open]',
        )
        .evaluateAll((elements) =>
          elements.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
        )
      assert.deepEqual(overflow, [], label + ' ' + width)
      await shot('editor-library-' + label + '-' + width)
    }
  }
  await showDrafts()
  await page.getByText('还没有草稿').waitFor()
  await page.locator('.drafts .empty-staff').waitFor()
  assert.equal(await page.locator('.drafts .repertoire, .drafts .empty button').count(), 0)
  await shot('library-drafts-empty')
  await click('新建曲谱')
  await title.fill(original)
  await click('写入')
  await click('C4')
  await note.waitFor()
  await click('编辑介绍')
  assert.equal(await intro.getAttribute('maxlength'), '500')
  assert.match(await intro.inputValue(), /1 小节/)
  await intro.fill(firstIntro)
  await layout('introduction')
  await click('完成')
  await editor.getByText('草稿已自动保存', { exact: true }).waitFor()
  await click('返回上一页')
  await page.reload()
  await click('全部曲谱')
  await click('继续编辑')
  assert.equal(await title.inputValue(), original)
  assert.match(await note.getAttribute('aria-label'), /C4，简谱 1/)
  await click('编辑介绍')
  assert.equal(await intro.inputValue(), firstIntro)
  await click('恢复默认')
  await click('取消')
  await save()
  const [saved] = await librarySheets(page)
  assert.equal(saved.name, original)
  assert.equal(saved.introduction, firstIntro)
  assert.equal(saved.steps[0].midi, 60)
  await click('返回上一页')
  await showDrafts()
  await page.getByText('还没有草稿').waitFor()
  await click('全部曲谱')
  await click('编辑曲谱 · ' + original)
  await click('编辑介绍')
  assert.equal(await intro.inputValue(), firstIntro)
  await intro.fill('先听，再演奏。')
  await click('完成')
  await click('保存')
  await editor.getByText('曲谱已保存', { exact: true }).first().waitFor()
  saved.introduction = '先听，再演奏。'
  assert.deepEqual(await librarySheets(page), [saved])
  await note.click()
  await click('收起乐器')
  await click('音级 2')
  assert.match(await note.getAttribute('aria-label'), /D4，简谱 2/)
  await click('撤销')
  await click('升高半音')
  await title.fill(revised)
  await click('返回上一页')
  await local.getByText('有草稿', { exact: true }).waitFor()
  assert.match(await local.locator('.melody path:last-child').getAttribute('d'), /^M[^M]+$/)
  assert.deepEqual(await librarySheets(page), [saved])
  await layout('pending')
  await click('新建曲谱')
  await title.fill(other)
  await click('输入简谱')
  await field('数字简谱').fill('1:未完成')
  await click('关闭')
  await click('返回上一页')
  await page.reload()
  await showDrafts()
  await drafts.nth(1).waitFor()
  assert.equal(await drafts.count(), 2)
  await drafts
    .first()
    .getByText(/有未插入的简谱/)
    .waitFor()
  await layout('drafts')
  await field('搜索草稿').fill('不存在的草稿')
  await page.getByText('没有匹配的草稿').waitFor()
  await click('清除筛选')
  assert.equal(await field('搜索草稿').inputValue(), '')
  assert.equal(await drafts.count(), 2)
  await field('搜索草稿').fill('未保存的修改')
  assert.equal(await drafts.count(), 1)
  await click('继续编辑 · ' + revised)
  assert.equal(await title.inputValue(), revised)
  assert.match(await note.getAttribute('aria-label'), /C♯4|D♭4/)
  await click('返回上一页')
  await showDrafts()
  await click('删除草稿 · ' + other)
  await click('取消')
  assert.equal(await drafts.count(), 2)
  await click('删除草稿 · ' + other)
  await click('删除草稿')
  assert.equal(await drafts.count(), 1)

  // Export and rename operate on the saved edition. A pending local edit
  // must survive both operations and must never overwrite a renamed sheet.
  await click('全部曲谱')
  await click('更多操作 · ' + original)
  const download = page.waitForEvent('download')
  await click('导出 MusicXML')
  const xml = await readFile(await (await download).path(), 'utf8')
  assert.match(xml, /<step>C<\/step>/)
  assert.match(xml, /<octave>4<\/octave>/)
  assert.doesNotMatch(xml, /<alter>-?1<\/alter>/)
  await click('更多操作 · ' + original)
  await click('编辑分类')
  await page.getByText(/更改分类后，旧版草稿需要另存副本/).waitFor()
  await click('取消')
  await click('更多操作 · ' + original)
  await click('重命名')
  await field('曲名').fill(renamed)
  await layout('rename')
  await click('保存曲名')
  await local.locator('.book').getByText(renamed, { exact: true }).waitFor()
  const [current] = await librarySheets(page)
  assert.deepEqual(current, { ...saved, name: renamed, time: current.time })
  assert(current.time > saved.time)
  await showDrafts()
  await field('搜索草稿').fill(renamed)
  await drafts.getByText(/原谱已更新/).waitFor()
  await click('继续编辑 · ' + revised)
  await click('保存')
  await fileDialog.getByRole('button', { name: '另存副本', exact: true }).click()
  await fileDialog.getByLabel('曲名').fill(revised)
  await intro.fill('仅用于改编版的介绍。')
  await fileDialog.getByRole('button', { name: '保存', exact: true }).click()
  await fileDialog.waitFor({ state: 'hidden' })
  const rows = await librarySheets(page)
  assert.equal(rows.length, 2)
  assert.deepEqual(
    rows.find((s) => s.id === current.id),
    current,
  )
  assert.equal(rows.find((s) => s.id !== current.id).steps[0].midi, 61)
  assert.equal(rows.find((s) => s.id !== current.id).introduction, '仅用于改编版的介绍。')
  await click('返回上一页')
  await click('全部曲谱')
  await click('更多操作 · ' + renamed)
  await click('删除曲谱')
  await click('取消')
  assert.deepEqual(await librarySheets(page), rows)
  await click('更多操作 · ' + renamed)
  await click('删除曲谱')
  await click('确认删除曲谱')
  await local.getByText(renamed, { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(
    await librarySheets(page),
    rows.filter((s) => s.id !== current.id),
  )
  await showDrafts()
  await drafts.getByText(/原谱已移除/).waitFor()
  await click('删除草稿 · ' + revised)
  await click('删除草稿')
  await page.getByText('还没有草稿').waitFor()
  assert.deepEqual(
    await librarySheets(page),
    rows.filter((s) => s.id !== current.id),
  )

  // Simulate another window saving between opening Delete and confirming.
  // The entire transaction, including any review deletions, must be aborted.
  await click('全部曲谱')
  await click('更多操作 · ' + revised)
  await click('删除曲谱')
  const newer = {
    ...rows.find((s) => s.id !== current.id),
    name: '另一窗口的新版本',
    introduction: '另一窗口更新的介绍',
    time: Date.now() + 1,
  }
  await page.evaluate(async (sheet) => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('studio-learning')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const tx = db.transaction('items', 'readwrite')
    tx.objectStore('items').put(sheet)
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve
      tx.onabort = () => reject(tx.error)
    })
    db.close()
  }, newer)
  await click('确认删除曲谱')
  await page.getByRole('alert').filter({ hasText: '未能保存更改' }).waitFor()
  assert.deepEqual(await librarySheets(page), [newer])
  await click('取消')

  // Editing the category of the stale card must not overwrite that newer edition.
  await click('更多操作 · ' + revised)
  await click('编辑分类')
  await field('曲谱分类').fill('新分类')
  await click('保存分类')
  await page.getByRole('alert').filter({ hasText: '未能保存更改' }).waitFor()
  assert.equal(await field('曲谱分类').inputValue(), '新分类')
  assert.deepEqual(await librarySheets(page), [newer])
  await click('取消')
  await click('收藏 ' + revised)
  await page.getByText('收藏状态未能保存，请重试。').waitFor()
  assert.deepEqual(await librarySheets(page), [newer])
}
