import assert from 'node:assert/strict'

// Single stationary A4 calibration signal plus opposite-polarity noise in
// the two channels. No recording, song, microphone, or external URL.
function calibration(seconds, silent = false) {
  const rate = 22050,
    frames = rate * seconds
  const wav = Buffer.alloc(44 + 4 * frames)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 4, 28)
  wav.writeUInt16LE(4, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(4 * frames, 40)
  if (!silent) {
    let seed = 108
    for (let i = 0; i < frames; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = Math.round((seed / 2 ** 32 - 0.5) * 5200)
      const value = Math.round(14000 * Math.sin((2 * Math.PI * 440 * i) / rate))
      wav.writeInt16LE(value + noise, 44 + i * 4)
      wav.writeInt16LE(value - noise, 46 + i * 4)
    }
  }
  return wav
}

export async function vocalImportSmoke(page, click, shot) {
  const panel = page.locator('.vocal-import')
  const field = (name) => panel.getByLabel(name, { exact: true })
  const press = (name) => panel.getByRole('button', { name, exact: true }).click()
  const upload = (name, buffer) =>
    field('本地歌曲音频').setInputFiles({ name, mimeType: 'audio/wav', buffer })
  const songs = page.locator('select[aria-label="演唱曲目"]')
  await click('歌唱练习')
  await click('分析音频')
  await upload('取消分析.wav', calibration(15))
  await press('关闭歌曲分析')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await songs.locator('option').filter({ hasText: '取消分析' }).count(), 0)
  await click('分析音频')
  await panel.getByText(/使用轻量分析/).waitFor()
  await upload('空白.wav', calibration(1, true))
  await panel.getByText(/没有找到清晰的持续单音/).waitFor()
  assert.equal(await field('校正音高').count(), 0)
  await upload('主唱校准.wav', calibration(2))
  await field('校正音高').waitFor()
  assert.equal(await field('校正音高').inputValue(), '69')
  assert.equal(await panel.locator('svg.lane .target').count(), 1)
  await shot('vocal-import')
  await page.evaluate(() => {
    const start = AudioBufferSourceNode.prototype.start
    window.restoreImportStart = () => {
      AudioBufferSourceNode.prototype.start = start
    }
    window.importSources = []
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.importSources.push({
        channels: this.buffer.numberOfChannels,
        duration: this.buffer.duration,
      })
      return start.apply(this, args)
    }
  })
  await press('试听原曲')
  await page.waitForFunction(() => window.importSources.length === 1)
  await press('试听人声')
  await page.waitForFunction(() => window.importSources.length === 2)
  await press('暂停人声')
  const tracks = await page.evaluate(() => window.importSources)
  await page.evaluate(() => {
    window.restoreImportStart()
    delete window.restoreImportStart
    delete window.importSources
  })
  assert.deepEqual(
    tracks.map((s) => s.channels),
    [2, 1],
  )
  assert(tracks.every((s) => Math.abs(s.duration - 2) < 0.02))
  await field('校正音高').selectOption('68')
  await field('起始秒').fill('1.9')
  await field('结束秒').fill('1.25')
  await press('应用校正')
  await panel.getByText(/起止时间需在音频内/).waitFor()
  await field('起始秒').fill('0.24')
  await press('应用校正')
  // Both the applied change and the other mode's uncommitted draft must survive.
  await field('音频类型').selectOption('dry')
  await field('校正音高').waitFor()
  assert.equal(await field('校正音高').inputValue(), '69')
  await field('校正音高').selectOption('67')
  await field('音频类型').selectOption('mix')
  await panel.getByText(/已恢复上次结果/).waitFor()
  assert.equal(await field('校正音高').inputValue(), '68')
  assert.equal(await field('起始秒').inputValue(), '0.24')
  await panel.getByRole('button', { name: '试听人声' }).waitFor()
  await field('音频类型').selectOption('dry')
  assert.equal(await field('校正音高').inputValue(), '67')
  assert.equal(await panel.getByRole('button', { name: '试听人声' }).count(), 0)
  await field('音频类型').selectOption('mix')
  await press('切分此音')
  assert.equal(await panel.locator('svg.lane .target').count(), 2)
  await press('删除此音')
  assert.equal(await panel.locator('svg.lane .target').count(), 1)
  await press('撤销校正')
  await press('撤销校正')
  assert.equal(await panel.locator('svg.lane .target').count(), 1)
  assert.equal(await field('校正音高').inputValue(), '68')
  await field('分析曲名').fill('校正后的人声')
  await field('分析速度').fill('90')
  await page.setViewportSize({ width: 940, height: 660 })
  await shot('vocal-import-small')
  assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
  await press('保存到曲谱库')
  await panel.waitFor({ state: 'detached' })
  await songs.locator('option').filter({ hasText: '校正后的人声' }).waitFor({ state: 'attached' })
  const score = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('studio-learning')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          const items = db.transaction('items').objectStore('items').index('kind').getAll('sheet')
          items.onerror = () => reject(items.error)
          items.onsuccess = () => {
            db.close()
            resolve(items.result.find((s) => s.name === '校正后的人声'))
          }
        }
      }),
  )
  assert.equal(score.bpm, 90)
  assert(!('audio' in score))
  assert.deepEqual(
    score.steps.map((s) => s.midi),
    [null, 68, null],
  )
  assert(Math.abs(score.steps[1].start - 0.36) < 1e-6)
  assert(Math.abs(score.steps[2].start - 1.875) < 1e-6)
  assert(score.steps.every((s) => !('confidence' in s) && !('reviewed' in s)))

  // Exercise the UI contract with synthetic analysis data. No ONNX model is opened.
  await page.evaluate(() => {
    const globals = ['isTauri', '__TAURI_INTERNALS__']
    const originals = globals.map((key) => Object.getOwnPropertyDescriptor(window, key))
    window.restoreVocalMock = () => {
      globals.forEach((key, i) => {
        if (originals[i]) Object.defineProperty(window, key, originals[i])
        else delete window[key]
      })
      delete window.compareAnalysis
      delete window.analysisCalls
      delete window.failAnalysis
    }
    window.isTauri = true
    window.analysisCalls = 0
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        if (cmd === 'vocal_capabilities')
          return { mdx: true, game: true, full: true, tiny: true, reason: '' }
        if (cmd === 'vocal_progress') return [0.5, '识别旋律']
        if (cmd === 'vocal_analyze') {
          window.analysisCalls++
          if (window.failAnalysis) throw new Error('测试分析失败')
          return {
            notes: window.compareAnalysis
              ? Array.from({ length: 10 }, (_, i) => ({
                  start: i * 0.18,
                  end: i * 0.18 + 0.15,
                  midi: 69,
                  confidence: i < 9 ? 0.48 : 0.8,
                }))
              : [
                  { start: 0.1, end: 0.45, midi: 69, confidence: 0.4 },
                  { start: 0.55, end: 0.95, midi: 69, confidence: 0.65 },
                  { start: 1.25, end: 1.8, midi: 69, confidence: 0.55 },
                ],
            track: [],
            leadFrames: 0,
            detail: 'GAME Small',
          }
        }
        if (['vocal_begin', 'vocal_chunk', 'vocal_cancel'].includes(cmd)) return null
        throw new Error('Unexpected desktop command ' + cmd)
      },
    }
  })
  try {
    await click('分析音频')
    await field('音频类型').selectOption('dry')
    await upload('核对.wav', calibration(2))
    await panel.getByText('待核对 2 音').waitFor()
    const flagged = panel.locator('.target.uncertain')
    assert.equal(await flagged.count(), 2)
    await shot('vocal-confidence')
    assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
    await press('下一个待核对')
    assert.equal(await field('起始秒').inputValue(), '1.25')
    await press('标为已核对')
    await panel.getByText('已核对', { exact: true }).waitFor()
    assert.equal(await flagged.count(), 1)
    await press('下一个待核对')
    await field('校正音高').selectOption('68')
    await press('应用校正')
    assert.equal(await flagged.count(), 0)
    await field('分析方法').selectOption('lite')
    await field('校正音高').waitFor()
    assert.equal(await field('校正音高').inputValue(), '69')
    await field('分析方法').selectOption('auto')
    await panel.getByText(/已恢复上次结果/).waitFor()
    assert.equal(await field('校正音高').inputValue(), '68')
    assert.equal(await page.evaluate(() => window.analysisCalls), 1)
    await press('撤销校正')
    assert.equal(await flagged.count(), 1)
    // A different File with the same name and size must trigger new analysis.
    await page.evaluate(() => {
      window.failAnalysis = true
    })
    await upload('核对.wav', calibration(2))
    await panel.getByText(/已切换为轻量分析/).waitFor()
    await field('校正音高').waitFor()
    assert.equal(await flagged.count(), 0)
    assert.equal(await page.evaluate(() => window.analysisCalls), 2)
    await page.evaluate(() => {
      window.failAnalysis = false
    })
    await press('重试增强')
    await panel.getByText('待核对 2 音').waitFor()
    const compare = panel.getByRole('button', { name: '用轻量对照' })
    assert.equal(await compare.count(), 0)
    await page.evaluate(() => {
      window.compareAnalysis = true
    })
    await field('音频类型').selectOption('mix')
    await compare.waitFor()
    await press('标为已核对')
    await panel.getByText('待核对 8 音').waitFor()
    for (const [width, height] of [
      [1220, 806],
      [940, 660],
    ]) {
      await page.setViewportSize({ width, height })
      assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 2))
    }
    const calls = await page.evaluate(() => window.analysisCalls)
    await compare.click()
    await panel.getByText(/轻量分析 · 频谱分离/).waitFor()
    assert.equal(await compare.count(), 0)
    await field('分析方法').selectOption('auto')
    await panel.getByText('待核对 8 音').waitFor()
    await panel.getByText('已核对', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.analysisCalls), calls)
    await press('下一个待核对')
    await press('标为已核对')
    assert.equal(await compare.count(), 0)
    await press('关闭歌曲分析')
    await panel.waitFor({ state: 'detached' })
  } finally {
    await page.evaluate(() => {
      window.restoreVocalMock()
      delete window.restoreVocalMock
    })
  }
}
