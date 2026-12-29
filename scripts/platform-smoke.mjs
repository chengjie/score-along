import assert from 'node:assert/strict'
export async function platformSmoke(page, click, shot) {
  await click('打开入门谱例')
  await click('自由看谱')
  await click('选段与书签')
  await page.getByLabel('书签名').fill('恢复测试')
  await page.getByLabel('标记难点').check()
  await page.getByLabel('选段批注').fill('慢练')
  await page.locator('.bookmarks').getByRole('button', { name: '保存这段练习' }).click()
  await page.locator('.bookmark-row').waitFor()
  await click('返回跟谱控制')
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.evaluate(() => {
    window.isTauri = true
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === 'check_update') return { version: '1.0.1', folder: 'Releases' }
        if (cmd === 'install_update') throw Error('签名无效')
        if (cmd === 'history') return []
        if (cmd === 'save_document') {
          window.archive = args.source
          return 'archive.json'
        }
        if (cmd === 'restore_backup') return [0, JSON.parse(args.source).preferences]
        throw Error(cmd)
      },
    }
  })
  await click('偏好设置')
  await click('检查本地更新')
  await click('安装 1.0.1')
  await click('确认安装并重启')
  await page.getByText(/更新未完成/).waitFor()
  await page.evaluate(() =>
    localStorage.setItem('studio.languages.v1', JSON.stringify({ active: 'zh-Hans', packs: [] })),
  )
  await click('导出完整备份')
  await page
    .locator('.full')
    .getByText(/已保存到下载/)
    .waitFor()
  const source = await page.evaluate(() => window.archive)
  const data = JSON.parse(JSON.parse(source).payload)
  assert.equal(data.items.length, 1)
  assert.equal(data.items[0].marks[0].memo, '慢练')
  assert.equal(data.items[0].marks[0].difficult, true)
  assert.deepEqual(data.core.attempts, [])
  assert(!('studio.score.resume' in data.local))
  assert(!('studio.updates' in data.local))
  assert(!('studio.languages.v1' in data.local))
  const put = (buffer) =>
    page
      .locator('.full input[type=file]')
      .setInputFiles({ name: 'full.json', mimeType: 'application/json', buffer: Buffer.from(buffer) })
  await put(source.slice(0, -1))
  await click('确认完整恢复')
  await page.getByText(/恢复未完成/).waitFor()
  await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const db = indexedDB.open('studio-learning')
      db.onsuccess = () => {
        const tx = db.result.transaction('items', 'readwrite')
        tx.objectStore('items').clear()
        tx.oncomplete = () => {
          db.result.close()
          resolve()
        }
        tx.onabort = reject
      }
    })
  })
  await put(source)
  page.once('dialog', (d) => d.accept())
  await Promise.all([page.waitForEvent('load', { timeout: 15000 }), click('确认完整恢复')])
  await page.locator('.score-list li.local').waitFor()
  await click('打开全曲')
  await page.locator('.bookmark-flag.difficult').waitFor()
  await click('选段与书签')
  await page.locator('.bookmark-row').filter({ hasText: '慢练' }).waitFor()
  await shot('restored-mark')
}
