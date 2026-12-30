import assert from 'node:assert/strict'

import pkg from '../package.json' with { type: 'json' }

// Verify that legacy preferences and results are ignored, not erased.
export async function flowSmoke(page, click, shot) {
  const field = (title) => page.getByLabel(title, { exact: true })
  const nav = page.locator('nav[aria-label="工作区"]')
  const pages = [
    '我的曲谱',
    '演奏练习',
    '歌唱练习',
    '本地音乐',
    '虚拟乐器',
    '乐理百科',
    '练耳',
    '节拍器',
  ]
  const tab = async (name) => {
    assert.equal(await nav.locator('button.active').innerText(), name)
  }
  const retired = [
    '初学模式',
    '进阶模式',
    '试用模式',
    '今日练习',
    '综合计划',
    '复习计划',
    '学习中心',
    '练习记录',
    '学习报告',
    '测评',
    '自测',
    '答题',
    '错题本',
    '背谱考核',
    '近七天练习',
  ]
  const legacy = {
    'studio.lastPage': 'today',
    'studio.experience': 'first',
    'studio.planMinutes': '10',
    'studio.lastTask.v1': 'old',
    'studio.score.resume': 'old',
    'studio.preview.history': '[]',
  }
  await page.evaluate(async (prefs) => {
    for (const [name, value] of Object.entries(prefs)) localStorage.setItem(name, value)
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('studio-learning', 1)
      request.onerror = reject
      request.onsuccess = () => {
        const db = request.result
        const tx = db.transaction('items', 'readwrite')
        tx.objectStore('items').put({ id: 'old', kind: 'activity', time: 1, detail: 'legacy' })
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onabort = reject
      }
    })
  }, legacy)
  await page.reload()
  await page.locator('.score-library').waitFor()
  assert.deepEqual(await nav.locator('button').allInnerTexts(), pages)
  await tab('我的曲谱')
  assert.equal(await page.title(), 'ScoreAlong · 循谱')
  const brand = page.locator('.mast .brand')
  assert.match(await brand.innerText(), /ScoreAlong\s*循谱/)
  await brand.locator('img').evaluate((img) => img.decode())
  for (const width of [940, 1220]) {
    await page.setViewportSize({ width, height: width === 940 ? 660 : 806 })
    assert(
      await brand.evaluate((el) => {
        const name = el.querySelector('.brand-name').getBoundingClientRect()
        const fold = el.parentElement.querySelector('.fold').getBoundingClientRect()
        return name.right + 3 <= fold.left && el.querySelector('img').naturalWidth > 0
      }),
      'The ScoreAlong wordmark must fit beside the fold control',
    )
  }
  await shot('score-home')
  const activeText = () => page.locator('body').innerText()
  const clean = async () => {
    const content = await activeText()
    assert.deepEqual(
      retired.filter((label) => content.includes(label)),
      [],
    )
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  await clean()
  await click('使用指南')
  await clean()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+k')
  for (const name of retired) {
    await field('全局搜索').fill(name)
    assert.equal(await page.locator('dialog .hit').count(), 0, name)
  }
  await field('全局搜索').fill('小星星')
  await field('全局搜索').dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await field('全局搜索').waitFor()
  await field('全局搜索').press('Enter')
  const current = page.locator('.paper button[data-note][aria-current=true]')
  await current.waitFor()
  assert(await page.getByRole('region', { name: '入门练习' }).isHidden())
  await tab('演奏练习')
  await clean()
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await page.locator('.paper button[data-note="4"]').click()
  await click('练习工具')
  await click('查这个音')
  await page.locator('.atlas').waitFor()
  await tab('乐理百科')
  assert.equal(await field('查看音名').inputValue(), '69')
  await click('返回演奏')
  assert.equal(await current.getAttribute('data-note'), '4')
  await click('练习工具')
  await click('录音回放')
  await page.getByText(/新录音将关联.*小星星/).waitFor()
  await clean()
  await click('返回演奏')
  assert.equal(await current.getAttribute('data-note'), '4')
  await page.keyboard.press('Meta+1')
  const savedScore = page.locator('.score-list li.local .book')
  await savedScore.waitFor()
  await click('返回看谱')
  assert.equal(await current.getAttribute('data-note'), '4')
  const header = page.locator('.score-head')
  assert.equal(await header.getByRole('button', { name: '曲谱快捷菜单' }).count(), 0)
  const sing = header.getByRole('button', { name: '用这首谱练唱', exact: true })
  assert.equal(await sing.getAttribute('title'), '用这首谱练唱')
  assert(await sing.locator('svg').isVisible())
  const title = header.getByRole('button', { name: /^查看曲目信息 · 小星星/ })
  await title.click()
  const info = page.getByRole('dialog', { name: '曲目信息' })
  assert.match(await info.innerText(), /谱面音域 C4 – A4.*72 BPM/)
  assert.match(await info.innerText(), /难点与换气/)
  await shot('score-song-info')
  // Reopen in the same turn, before the previous native close event is dispatched.
  await title.evaluate(async (button) => {
    const dialog = document.querySelector('dialog.song-info[open]')
    const closed = new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }))
    dialog.close()
    button.click()
    await closed
  })
  await info.waitFor()
  await click('关闭曲目信息')
  await title.and(page.locator(':focus')).waitFor()
  await title.press('Enter')
  await info.waitFor()
  await page.keyboard.press('Escape')
  await title.and(page.locator(':focus')).waitFor()
  assert.equal(await current.getAttribute('data-note'), '4')
  await sing.click()
  await page.getByRole('button', { name: '打开演奏练习' }).waitFor()
  await tab('歌唱练习')
  await clean()
  await page.getByRole('button', { name: '从本地音乐选择' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '分析音频' }).count(), 0)
  await page.keyboard.press('Meta+8')
  await page.getByRole('heading', { name: '本地音乐', exact: true }).waitFor()
  await tab('本地音乐')
  await page.keyboard.press('Meta+4')
  await page.locator('.harp').waitFor()
  await tab('虚拟乐器')
  await clean()
  await click('5 孔吹')
  await click('查看谱位')
  await page.locator('.atlas').waitFor()
  assert.equal(await field('查看音名').inputValue(), '72')
  await tab('乐理百科')
  await clean()
  await page.keyboard.press('Meta+6')
  await page.getByText('版本 ' + pkg.version + ' ·').waitFor()
  await clean()
  await click('音色采集')
  await page.locator('.capture').waitFor()
  await click('返回设置')
  await page.keyboard.press('Meta+1')
  await page.locator('.score-library').waitFor()
  await page.keyboard.press('Meta+Shift+f')
  assert(await nav.isHidden())
  await page.keyboard.press('Escape')
  await nav.waitFor()
  await click('收起侧栏')
  await click('展开侧栏')
  await page.keyboard.press('Meta+k')
  await field('全局搜索').fill('全部曲谱')
  await field('全局搜索').press('Enter')
  await field('分级筛选').waitFor()
  await page.keyboard.press('Meta+k')
  await field('全局搜索').fill('编辑器')
  await field('全局搜索').press('Enter')
  await page.locator('.composition-paper').waitFor()
  await tab('我的曲谱')
  await click('返回上一页')
  await page.reload()
  await savedScore.waitFor()
  await tab('我的曲谱')
  await clean()
  const state = await page.evaluate(async (keys) => {
    const items = await new Promise((resolve, reject) => {
      const request = indexedDB.open('studio-learning')
      request.onsuccess = () => {
        const db = request.result
        const all = db.transaction('items').objectStore('items').getAll()
        all.onsuccess = () => {
          resolve(all.result)
          db.close()
        }
        all.onerror = reject
      }
      request.onerror = reject
    })
    return { items, prefs: Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])) }
  }, Object.keys(legacy))
  assert.deepEqual(state.prefs, legacy)
  assert.deepEqual(
    state.items.filter((v) => !['sheet', 'vocalSetup'].includes(v.kind)),
    [{ id: 'old', kind: 'activity', time: 1, detail: 'legacy' }],
  )
  assert.equal(state.items.filter((v) => v.kind === 'sheet').length, 1)
}
