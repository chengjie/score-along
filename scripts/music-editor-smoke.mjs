import assert from 'node:assert/strict'

// Only the native model boundary is synthetic. The music library, refinement,
// previews, edit history and independent on-disk score modes all run normally.
export async function editorSmoke(page, click, shot, calibration) {
  const panel = page.locator('.vocal-import')
  const field = (name) => panel.getByLabel(name, { exact: true })
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const press = (name) => button(name).click()
  const sources = panel.getByRole('group', { name: '试听声源', exact: true })
  const modes = panel.getByRole('group', { name: '旋律模式', exact: true })
  const mode = (name) => modes.getByRole('button', { name, exact: true })
  const events = panel.locator('svg.lane .target')
  const flagged = panel.locator('.target.uncertain')
  const open = async (title) => {
    const row = page.locator('.music-row').filter({ hasText: title })
    await row.locator('.status + small').waitFor({ timeout: 10000 })
    await row.locator('.identity').dblclick()
    await field('校正音高').waitFor()
  }
  const back = async () => {
    await page.locator('.music-work').getByRole('button', { name: '返回本地音乐', exact: true }).click()
    await panel.waitFor({ state: 'detached' })
  }
  const add = async (title, kind, seed) => {
    const buffer = calibration(2)
    // A single LSB distinguishes the fixtures from one another and the basic
    // calibration track. Renaming the file alone should be deduplicated.
    buffer[44] ^= seed
    await page.evaluate((kind) => {
      window.analysisFixture = kind
    }, kind)
    await page
      .locator('.music-library input[type=file]')
      .setInputFiles({ name: title + '.wav', mimeType: 'audio/wav', buffer })
    const dialog = page.locator('dialog.music-dialog')
    await dialog.locator('select').first().selectOption('mix')
    await dialog.locator('select').last().selectOption('auto')
    await dialog.getByRole('button', { name: '添加并分析', exact: true }).click()
    await open(title)
  }
  const tempo = async (value) => {
    await press('记谱设置')
    if (value) await field('分析速度').fill(String(value))
    const current = await field('分析速度').inputValue()
    await press('记谱设置')
    return current
  }
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.evaluate(() => {
    const keys = ['isTauri', '__TAURI_INTERNALS__']
    const old = keys.map((k) => Object.getOwnPropertyDescriptor(window, k))
    window.restoreVocalMock = () => {
      keys.forEach((k, i) => {
        if (old[i]) Object.defineProperty(window, k, old[i])
        else delete window[k]
      })
      delete window.analysisFixture
      delete window.analysisCalls
    }
    window.isTauri = true
    window.analysisCalls = 0
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === 'vocal_capabilities')
          return { source: 'installed', mdx: true, game: true, full: true, tiny: true, reason: '' }
        if (cmd === 'vocal_progress') return [0.5, '识别旋律']
        if (['vocal_begin', 'vocal_chunk', 'vocal_cancel'].includes(cmd)) return null
        if (cmd === 'vocal_preview')
          return Float32Array.from(
            { length: args.frames },
            (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * (i + args.start)) / 16000),
          ).buffer
        if (cmd === 'vocal_analyze') {
          window.analysisCalls++
          if (window.analysisFixture === 'phrases')
            return {
              notes: [
                { start: 0.05, end: 0.2, midi: 69, confidence: 0.55 },
                { start: 0.25, end: 0.42, midi: 69, confidence: 0.2 },
                { start: 1.3, end: 1.55, midi: 69, confidence: 0.55 },
              ],
              track: [],
              leadFrames: 32000,
              detail: 'GAME Small',
            }
          if (window.analysisFixture === 'pitch')
            return {
              notes: [
                { start: 0.1, end: 0.45, midi: 69 },
                { start: 0.55, end: 0.95, midi: 69.85 },
                { start: 1.05, end: 1.2, midi: 69 },
                { start: 1.2, end: 1.35, midi: 69 },
                { start: 1.45, end: 1.8, midi: 72 },
              ],
              track: Array.from({ length: 200 }, (_, i) => [i / 100, 69, 0.92]),
              leadFrames: 32000,
              detail: 'UVR / GAME Small / CREPE Full',
            }
          throw Error('Unexpected extra analysis')
        }
        throw Error('Unexpected desktop command ' + cmd)
      },
    }
  })
  try {
    await add('乐句复核', 'phrases', 107)
    await panel.getByText('待核对 3 音', { exact: true }).waitFor()
    assert.equal(await modes.count(), 0)
    assert.equal(await flagged.count(), 3)
    assert.equal(await panel.locator('.phrase-item').count(), 2)
    const ordinary = button('确认本句普通疑点 1 音')
    assert(await ordinary.isDisabled())
    // A full backing-only phrase provides no evidence for confirming the vocal.
    await press('试听伴奏')
    await press('暂停伴奏')
    await press('试听这句')
    await button('暂停这句').waitFor()
    await button('试听这句').waitFor()
    assert.equal(await panel.getByRole('alert').count(), 0)
    assert(await ordinary.isDisabled())
    await press('试听原曲')
    await press('连听疑点')
    await button('停止连听').waitFor()
    await button('连听疑点').waitFor()
    assert.equal(await flagged.count(), 3)
    await press('只看高风险')
    assert.equal(await field('起始秒').inputValue(), '0.25')
    assert.equal(await panel.locator('.phrase-item').count(), 1)
    await press('只看高风险')
    assert(await ordinary.isEnabled())
    await ordinary.click()
    assert.equal(await flagged.count(), 2)
    assert.equal(await panel.locator('.target.urgent').count(), 1)
    await events.nth(1).click()
    await page.keyboard.press('ArrowRight')
    assert.equal(await field('起始秒').inputValue(), '1.3')
    await page.keyboard.press('ArrowLeft')
    assert.equal(await field('起始秒').inputValue(), '0.25')
    await page.keyboard.press('Enter')
    assert.equal(await flagged.count(), 1)
    assert.equal(await field('起始秒').inputValue(), '1.3')
    await press('撤销校正')
    assert.equal(await flagged.count(), 2)
    await press('重做校正')
    assert.equal(await flagged.count(), 1)
    await shot('music-phrases')
    await back()
    await add('二次复核', 'pitch', 108)
    await modes.waitFor()
    assert.equal(await mode('主旋律').getAttribute('aria-pressed'), 'true')
    assert.equal(await events.count(), 4)
    for (const [width, height] of [
      [940, 660],
      [1220, 806],
    ]) {
      await page.setViewportSize({ width, height })
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
      const controls = sources.getByRole('button')
      assert.deepEqual(
        await controls.evaluateAll((buttons) => buttons.map((b) => b.textContent.trim())),
        ['原曲', '人声', '伴奏', '旋律示范'],
      )
      for (const control of await controls.all()) await control.click({ trial: true })
      await shot('music-editor-' + width)
    }

    await events.first().click()
    await page.keyboard.press('ArrowUp')
    assert.equal(await field('校正音高').inputValue(), '70')
    await page.keyboard.press('Escape')
    assert.equal(await field('校正音高').inputValue(), '69')
    await page.keyboard.press('Space')
    await button('暂停原曲').waitFor()
    await page.keyboard.press('Space')
    await button('试听原曲').waitFor()
    const grid = await panel.locator('.lane').boundingBox()
    await page.mouse.move(grid.x + 10, grid.y + 20)
    await page.mouse.down()
    await page.mouse.move(grid.x + grid.width / 3, grid.y + 20, { steps: 4 })
    await page.mouse.up()
    assert.equal(await button('循环').getAttribute('aria-pressed'), 'true')
    await press('循环')
    const first = events.first().locator('rect.block')
    const box = await first.boundingBox()
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width - 2, y)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width + 15, y, { steps: 4 })
    await page.mouse.up()
    assert(Number(await field('结束秒').inputValue()) > 0.45)
    await page.keyboard.press('Meta+z')
    assert.equal(await field('结束秒').inputValue(), '0.45')
    await page.keyboard.press('Meta+Shift+z')
    assert(Number(await field('结束秒').inputValue()) > 0.45)
    await page.keyboard.press('Meta+z')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y - 42, { steps: 4 })
    await page.mouse.up()
    assert.notEqual(await field('校正音高').inputValue(), '69')
    await press('还原本音')
    assert.equal(await field('校正音高').inputValue(), '69')
    await press('撤销校正')
    await press('撤销校正')
    await tempo(107)
    await field('校正音高').selectOption('67')
    await mode('原唱细节').click()
    assert.equal(await mode('原唱细节').getAttribute('aria-pressed'), 'true')
    assert.equal(await events.count(), 5)
    await tempo(93)
    await events.nth(1).click()
    await press('识别依据')
    await panel.getByText(/音高 \d+% · 起止 \d+% · 人声 \d+%/).waitFor()
    await panel.getByText('音高已校正').waitFor()
    assert.equal(await field('校正音高').inputValue(), '69')
    await press('记谱设置')
    await press('还原自动校正前的音符')
    assert.equal(await field('校正音高').inputValue(), '70')
    await press('撤销校正')
    assert.equal(await field('校正音高').inputValue(), '69')
    await press('下一处')
    assert.equal(await field('校正音高').inputValue(), '72')
    await press('确认并继续')
    assert.equal(await flagged.count(), 0)
    await mode('主旋律').click()
    assert.equal(await tempo(), '107')
    assert.equal(await field('校正音高').inputValue(), '67')
    assert.equal(await panel.locator('.target.reviewed').count(), 0)
    await press('应用校正')
    await press('记谱设置')
    await press('标准曲谱版')
    await field('拍号').selectOption('6/8')
    await field('调号').selectOption('-2')
    await field('强拍秒数').fill('0.25')
    await press('记谱设置')
    assert((await panel.locator('line.quantized').count()) > 0)
    await mode('原唱细节').click()
    assert.equal(await tempo(), '93')
    assert.equal(await flagged.count(), 0)
    assert.equal(await panel.locator('line.quantized').count(), 0)
    await field('试听速度').selectOption('0.75')
    await press('循环')
    await press('试听人声')
    await button('暂停人声').waitFor()
    await press('试听伴奏')
    await button('暂停伴奏').waitFor()
    assert.equal(await button('试听人声').getAttribute('aria-pressed'), 'false')
    const cursor = field('试听位置')
    const initial = await cursor.inputValue()
    await page.waitForFunction(
      (value) => document.querySelector('.vocal-import input[type=range]').value !== value,
      initial,
    )
    assert.equal(await button('暂停伴奏').getAttribute('aria-pressed'), 'true')
    await back()
    assert.equal(await page.evaluate(() => window.analysisCalls), 2)
  } finally {
    await page.evaluate(() => {
      window.restoreVocalMock()
      delete window.restoreVocalMock
    })
  }
  // Reload removes the engine stub and all in-memory state. Reopening must
  // use the stored result and isolated preview without another inference.
  await page.reload()
  // The narrow sidebar can be collapsed when the page is restored.
  await page.locator('.score-library, .music-library').first().waitFor()
  if (!(await page.locator('.music-library').isVisible())) await page.keyboard.press('Meta+8')
  await page.locator('.music-library').waitFor()
  await open('二次复核')
  await modes.waitFor()
  assert.equal(await mode('原唱细节').getAttribute('aria-pressed'), 'true')
  assert.equal(await flagged.count(), 0)
  assert.equal(await field('试听速度').inputValue(), '0.75')
  assert.equal(await button('循环').getAttribute('aria-pressed'), 'true')
  assert.equal(await button('试听伴奏').getAttribute('aria-pressed'), 'true')
  await press('试听伴奏')
  await press('暂停伴奏')
  await press('试听人声')
  await press('暂停人声')
  await press('撤销校正')
  assert.equal(await flagged.count(), 1)
  assert.equal(await field('校正音高').inputValue(), '72')
  await mode('主旋律').click()
  assert.equal(await field('校正音高').inputValue(), '67')
  assert.equal(await tempo(), '107')
  assert.equal(await events.count(), 4)
  assert((await panel.locator('line.quantized').count()) > 0)
  await press('记谱设置')
  assert.equal(await field('拍号').inputValue(), '6/8')
  assert.equal(await field('调号').inputValue(), '-2')
  assert.equal(await field('强拍秒数').inputValue(), '0.25')
  await press('记谱设置')
  await back()
  await open('乐句复核')
  assert.equal(await flagged.count(), 1)
  assert.equal(await field('起始秒').inputValue(), '1.3')
  await press('撤销校正')
  assert.equal(await flagged.count(), 2)
  await back()
}
