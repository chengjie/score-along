import assert from 'node:assert/strict'

// Exercise the desktop UI without a real picker, external drive or user library.
export async function musicFolderSmoke(page, click, shot) {
  const local = '/Application Support/ScoreAlong/music'
  const custom = '/Volumes/测试盘/' + 'long-folder-name-'.repeat(12) + '/ScoreAlong Music'
  await page.evaluate(
    ({ local, custom }) => {
      const state = (window.folderTest = {
        available: false,
        path: custom,
        cancel: true,
        applied: [],
        opened: 0,
      })
      window.isTauri = true
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: 'main' } },
        invoke: async (cmd, args) => {
          const location = () => ({
            path: state.path,
            isDefault: state.path === local,
            available: state.available,
            backup: null,
          })
          if (cmd === 'vocal_capabilities')
            return { source: 'installed', mdx: true, game: true, full: true, tiny: true, reason: '' }
          if (cmd === 'music_list') {
            if (!state.available) throw Error('unavailable')
            return []
          }
          if (cmd === 'music_location') return location()
          if (cmd === 'music_free') return (state.path === local ? 4 : 2) * 1024 ** 3
          if (cmd === 'music_folder_reveal') {
            state.opened++
            return
          }
          if (cmd === 'music_folder_pick') {
            if (state.cancel) {
              state.cancel = false
              return null
            }
            return args.reset ? { token: 'default', path: local } : { token: 'custom', path: custom }
          }
          if (cmd === 'music_folder_apply') {
            state.applied.push(args)
            if (args.token === 'default')
              await new Promise((resolve) => {
                state.finish = resolve
              })
            const backup = state.path + '.backup'
            state.path = args.token === 'default' ? local : custom
            return { ...location(), backup }
          }
          throw Error(cmd)
        },
      }
    },
    { local, custom },
  )
  const dialog = page.locator('dialog.music-dialog[open]')
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const press = (name) => button(name).click()
  const paths = () => dialog.locator('.folder-path').allTextContents()
  const checkLayout = async (name) => {
    for (const [width, height] of [
      [940, 660],
      [1220, 806],
    ]) {
      await page.setViewportSize({ width, height })
      assert(
        await dialog.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= innerHeight,
        ),
      )
      assert(
        await dialog
          .locator('.folder-path')
          .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)),
      )
      await shot('music-folder-' + name + '-' + width)
    }
  }
  await click('本地音乐')
  await page.locator('.music-library .empty').getByText(custom, { exact: true }).waitFor()
  await click('管理存储')
  await dialog.getByText(/请重新连接磁盘/).waitFor()
  assert.deepEqual(await paths(), [custom])
  for (const name of ['更改目录', '恢复默认', '在访达中打开']) assert(await button(name).isDisabled())
  await page.evaluate(() => {
    window.folderTest.available = true
  })
  await press('重试')
  await dialog.getByText('可用空间 2.00 GiB').waitFor()
  assert.equal(await dialog.locator('.folder-success').count(), 0)
  await press('在访达中打开')
  assert.equal(await page.evaluate(() => window.folderTest.opened), 1)
  await press('更改目录')
  await dialog.getByText('自定义目录').waitFor()
  await press('恢复默认')
  await button('确认迁移').waitFor()
  assert.deepEqual(await paths(), [custom, local])
  await press('取消')
  assert.deepEqual(await page.evaluate(() => window.folderTest.applied), [])
  await press('恢复默认')
  await press('确认迁移')
  await dialog.getByText(/正在复制并校验/).waitFor()
  for (const name of ['确认迁移', '取消', '关闭']) assert(await button(name).isDisabled())
  await page.keyboard.press('Escape')
  assert(await dialog.isVisible())
  await page.evaluate(() => window.folderTest.finish())
  await dialog.getByText('可用空间 4.00 GiB').waitFor()
  await dialog.getByText('默认目录').waitFor()
  assert.equal(await button('恢复默认').count(), 0)
  assert.deepEqual(await paths(), [local, custom + '.backup'])
  await press('更改目录')
  await dialog.getByText(/继续占用磁盘空间/).waitFor()
  await checkLayout('confirm')
  await press('确认迁移')
  await dialog.getByText('已切换到新目录').waitFor()
  await dialog.getByText('可用空间 2.00 GiB').waitFor()
  assert.deepEqual(await paths(), [custom, local + '.backup'])
  assert.deepEqual(await page.evaluate(() => window.folderTest.applied), [
    { token: 'default' },
    { token: 'custom' },
  ])
  await checkLayout('changed')
  await press('关闭')
  await page.locator('.music-library').getByText('把音乐拖到这里').waitFor()
  await page.reload()
  await page.locator('.score-library').waitFor()
}
