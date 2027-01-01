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
    window.installs = []
    const releases = [
      { version: null, published: false, manual: false },
      { version: '2.0.0', arch: 'x86_64', published: true, manual: false },
      { version: '2.0.1', arch: 'arm64', published: true, manual: true },
      { version: null, published: true, manual: false },
    ]
    window.__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      invoke: async (cmd, args) => {
        if (cmd === 'check_github_update') return releases.shift()
        if (cmd === 'open_github_releases') {
          window.releasePageArgs = args
          return
        }
        if (cmd === 'install_github_update') {
          window.installs.push(args.version)
          args.progress.onmessage(42)
          await new Promise((resolve) => {
            window.finishDownload = resolve
          })
          args.progress.onmessage(100)
          throw Error('签名无效')
        }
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
  const panel = page.locator('.release')
  const installs = () => page.evaluate(() => window.installs)
  await panel.getByRole('button', { name: '检查 GitHub 更新' }).waitFor()
  assert.equal(await panel.getByRole('status').textContent(), '')
  await click('检查 GitHub 更新')
  await panel.getByText(/GitHub 暂无正式发布的版本/).waitFor()
  assert.equal(await panel.getByRole('combobox').count(), 0)
  assert.equal(await panel.getByRole('checkbox').count(), 0)
  assert.equal(await panel.getByRole('button', { name: /安装/ }).count(), 0)
  await click('检查 GitHub 更新')
  await panel.getByText(/发现 GitHub 更新 2\.0\.0.*x86_64/).waitFor()
  await click('下载并安装 2.0.0')
  for (const [width, height] of [
    [940, 660],
    [1220, 806],
  ]) {
    await page.setViewportSize({ width, height })
    await panel.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    await shot('github-update-' + width)
  }
  await panel.getByRole('button', { name: '取消' }).click()
  assert.deepEqual(await installs(), [])
  await click('下载并安装 2.0.0')
  await click('确认安装并重启')
  await page.locator('.updating').filter({ hasText: '正在下载更新… 42%' }).waitFor()
  await page.evaluate(() => window.finishDownload())
  await panel.getByText(/更新未完成.*签名无效/).waitFor()
  assert.equal(await panel.getByRole('button', { name: /安装/ }).count(), 0)
  assert.deepEqual(await installs(), ['2.0.0'])
  await click('检查 GitHub 更新')
  await panel.getByText(/发现新版 2\.0\.1，缺少配套的更新包或签名/).waitFor()
  assert.match(await panel.getByRole('status').textContent(), /arm64/)
  await page.locator('aside').getByText('有更新').waitFor()
  assert.equal(await panel.getByRole('button', { name: /安装/ }).count(), 0)
  await click('查看发布页')
  assert.deepEqual(await page.evaluate(() => window.releasePageArgs), {})
  await click('检查 GitHub 更新')
  await panel.getByText(/当前已是最新版本/).waitFor()
  assert.equal(await panel.getByRole('button', { name: /安装/ }).count(), 0)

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
