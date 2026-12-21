import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
export async function captureSmoke(page, click, shot) {
  const title = '音色采集'
  const grid = page.locator('.matrix button')
  const panel = page.locator('.capture')
  await click('偏好设置')
  await click(title)
  await panel.waitFor()
  assert.equal(await grid.count(), 48)
  assert.equal(await panel.locator('.priority').count(), 9)
  await shot('capture')
  await click('开始录制')
  await panel.getByText(/麦克风未获授权/).waitFor()
  await page.evaluate(() => {
    window.inputStreams = []
    window.processors = []
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'audioinput', deviceId: 'mock', label: '模拟麦克风' },
    ]
    // The track owns permission, routing and teardown. Mix the test waveform
    // into its receiver only when the real processor is connected. A slow
    // permission grant or worklet fallback must not consume the quiet lead-in.
    const connect = MediaStreamAudioSourceNode.prototype.connect
    MediaStreamAudioSourceNode.prototype.connect = function (processor, ...args) {
      const result = connect.call(this, processor, ...args)
      if (!window.inputStreams.includes(this.mediaStream)) return result
      window.processors.push(processor.constructor.name)
      const ctx = this.context
      const rate = ctx.sampleRate
      const sample = (seconds) => Math.round(rate * seconds)
      const source = ctx.createBufferSource()
      source.buffer = ctx.createBuffer(1, sample(6), rate)
      const pcm = source.buffer.getChannelData(0)
      // A brief transient during calibration, then C4 and an optional early release.
      for (let i = sample(0.29); i < sample(0.35); i++) pcm[i] = i % 2 ? 0.25 : -0.25
      const step = (2 * Math.PI * 440 * 2 ** (-9 / 12)) / rate
      const start = sample(1.5)
      const end = window.shortTake ? sample(3.15) : pcm.length
      for (let i = start; i < end; i++) pcm[i] = 0.12 * Math.sin((i - start) * step)
      source.connect(processor)
      source.start()
      return result
    }
    navigator.mediaDevices.getUserMedia = async (request) => {
      window.route = request.audio.deviceId?.exact
      const ctx = new AudioContext()
      await ctx.resume()
      const bus = ctx.createMediaStreamDestination()
      const [track] = bus.stream.getAudioTracks()
      track.getSettings = () => ({ deviceId: window.route })
      const stop = track.stop.bind(track)
      track.stop = () => {
        stop()
        if (ctx.state !== 'closed') void ctx.close()
      }
      window.inputStreams.push(bus.stream)
      // Hold one simulated permission grant beyond the tone's 1.5 s onset.
      // Its recording must still begin with the full quiet interval.
      if (window.delayGrant) {
        window.delayGrant = false
        await new Promise((resolve) => setTimeout(resolve, 1700))
      }
      return bus.stream
    }
  })
  await click('开始录制')
  await panel.locator('.guide').getByText('请先保持安静', { exact: true }).waitFor()
  await panel.getByText(/吹气保持单音/).waitFor()
  await panel.locator('.guide.ready').getByText('现在吹气', { exact: true }).waitFor()
  await panel
    .locator('.bands')
    .getByText(/C4 · .* Hz/)
    .waitFor()
  assert.equal(await panel.locator('.bands rect').count(), 40)
  await shot('capture-cue')
  await page.keyboard.press('Escape')
  await panel.getByText(/已取消录制/).waitFor()
  await click('刷新')
  await page.getByLabel('采集麦克风').selectOption('mock')
  async function record(action, selector, expected) {
    const previous = await page.evaluate(() => window.inputStreams.length)
    await click(action)
    // Follow the recorder's terminal state (12 s hard limit). A refusal or
    // rejected take must report its cause, not time out looking for success.
    await panel.locator('.guide').waitFor({ state: 'hidden', timeout: 14000 })
    const status = await panel.locator(selector).allInnerTexts()
    const details = await panel.locator('[role=status], .stats, .input-hint, .recheck').allInnerTexts()
    assert.equal(
      await page.evaluate(() => window.inputStreams.length),
      previous + 1,
      details.join(' · '),
    )
    // ScriptProcessor.playbackTime can jump when the renderer is busy.
    // A silent fallback would make calibration depend on runner load again.
    assert.deepEqual(await page.evaluate(() => [...new Set(window.processors)]), ['AudioWorkletNode'])
    assert.match(status.join(' '), expected, details.join(' · '))
    assert(
      await page.evaluate(() =>
        window.inputStreams.every((stream) => stream.getAudioTracks()[0].readyState === 'ended'),
      ),
    )
  }
  await record('校准输入', '.input-hint', /校准 · 底噪.*建议增益/s)
  assert.equal(await page.evaluate(() => window.route), 'mock')
  assert(Number(await page.getByLabel('采集增益').inputValue()) > 0)
  assert.equal(await panel.locator('.filled').count(), 0)
  assert.equal(await panel.locator('.candidates').count(), 0)
  await page.evaluate(() => (window.delayGrant = true))
  await record('开始录制', '.controls p[role=status]', /检测通过/)
  await panel.getByText(/稳定段比底噪高/).waitFor()
  await shot('capture-take')
  await click('回听录音')
  await page.evaluate(() => (window.shortTake = true))
  await record('重新录制', '.candidates button', /B ·/)
  await panel.locator('.candidates button').filter({ hasText: 'A ·' }).click()
  await click('剪辑与降噪')
  await page.getByLabel('轻度降噪').check()
  await page.getByLabel('剪辑起点').press('ArrowRight')
  await page.getByLabel('剪辑循环点').press('End')
  await page.getByLabel('剪辑终点').press('ArrowLeft')
  const cut = await page.getByLabel('剪辑循环点').inputValue()
  await panel.locator('.candidates button').filter({ hasText: 'B ·' }).click()
  assert(!(await page.getByLabel('轻度降噪').isChecked()))
  await panel.locator('.candidates button').filter({ hasText: 'A ·' }).click()
  assert(await page.getByLabel('轻度降噪').isChecked())
  assert.equal(await page.getByLabel('剪辑循环点').inputValue(), cut)
  await shot('capture-edit')
  await page.setViewportSize({ width: 940, height: 660 })
  assert(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('capture-edit-small')
  await page.getByLabel('连续逐孔').check()
  await click('保存并继续')
  await panel.locator('.guide').waitFor()
  assert.equal(await panel.locator('.pitch strong').innerText(), 'E4')
  await page.keyboard.press('Escape')
  await page.getByLabel('连续逐孔').uncheck()
  await grid.first().click()
  await click('编辑单音')
  assert.equal(Number(await page.getByLabel('剪辑循环点').inputValue()), Number(cut) - 1)
  await page.getByLabel('剪辑终点').press('Home')
  await click('还原剪辑')
  await click('放弃本次')
  await page.evaluate(() => (window.shortTake = false))
  await record('重新录制', '.controls p[role=status]', /检测通过/)
  await click('替换已保存')
  await panel.getByText(/已保存 C4/).waitFor()
  await page.setViewportSize({ width: 940, height: 660 })
  await shot('capture-small')
  assert(await panel.evaluate((el) => el.scrollWidth === el.clientWidth))
  await click('重音')
  assert.equal(await panel.locator('.filled').count(), 0)
  await click('自然')
  assert.equal(await panel.locator('.filled').count(), 1)
  await click('下一个缺音')
  assert.equal(await panel.locator('.pitch strong').innerText(), 'D4')
  await click('管理音色库')
  await page.getByLabel('音色库名称').fill('Test harp')
  await click('重命名')
  await panel.getByText(/名称已更新/).waitFor()
  const waiting = page.waitForEvent('download')
  await click('导出音色包')
  const download = await waiting
  const buffer = await readFile(await download.path())
  assert.equal(JSON.parse(buffer).entries.length, 1)
  await page.getByLabel('新口琴末孔按键吸音').selectOption({ label: '末孔 D7' })
  await page.getByLabel('音色库名称').fill('Another')
  await click('新建音色库')
  await panel.getByText(/已新建音色库/).waitFor()
  assert.equal(await panel.locator('.priority').count(), 10)
  await grid.last().click()
  assert.equal(await panel.locator('.pitch strong').innerText(), 'D7')
  await click('管理音色库')
  await panel
    .getByLabel('导入口琴音色包')
    .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await panel.getByText(/音色包无效/).waitFor()
  await panel
    .getByLabel('导入口琴音色包')
    .setInputFiles({ name: 'harp.json', mimeType: 'application/json', buffer })
  await panel.getByText(/已导入 1/).waitFor()
  assert.equal(await panel.locator('.toolbar select option:checked').count(), 1)
  assert.match(await panel.locator('.toolbar select option:checked').innerText(), /Test harp \(2\)/)
  const selectedBank = await panel.locator('.toolbar select').first().inputValue()
  await click('用于练习')
  await panel.getByRole('button', { name: '使用中 · 切回内置' }).waitFor()
  await page.reload()
  assert.equal(await page.evaluate(() => localStorage.getItem('studio.harpBank.v1')), selectedBank)
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
  // The origin label is only mounted during playback. Hold the note until
  // the UI confirms its source, even when the runner is slow after reload.
  const origin = page.locator('.readout .origin')
  async function checkSource(button, expected) {
    await page.getByRole('button', { name: button, exact: true }).hover()
    await page.mouse.down()
    try {
      await origin.waitFor()
      assert.equal(await origin.innerText(), expected)
    } finally {
      await page.mouse.up()
    }
    await origin.waitFor({ state: 'hidden' })
  }
  await checkSource('1 孔吹', '自录口琴')
  await checkSource('1 孔吸', 'Super 64 实录')
  await click('偏好设置')
  await click(title)
  await click('移除单音')
  await click('确认删除')
  await panel.getByText(/已移除/).waitFor()
  for (let i = 0; i < 3; i++) {
    if (!(await panel.locator('.admin').count())) await click('管理音色库')
    await click('删除音色库')
    await click('确认删除')
    await page.waitForFunction(
      (n) => document.querySelectorAll('.toolbar select option').length === n,
      2 - i,
    )
  }
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
}

// Exercise the actual desktop controls with an isolated IPC fixture. The
// Objective-C buffer and its discontinuity check are tested separately by Rust.
export async function nativeSmoke(page, click, shot) {
  await click('偏好设置')
  await page.evaluate(() => {
    window.isTauri = true
    const queue = (window.nativeTest = { opened: 0, closed: 0, authorized: false })
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd, args) => {
        if (cmd === 'capture_devices') return [[77, '模拟外接麦克风']]
        if (cmd === 'capture_permission') return queue.authorized ? 1 : -1
        if (cmd === 'capture_open') {
          if (args.device !== 77) throw Error('unexpected route')
          queue.opened++
          queue.token = args.token
          return
        }
        if (cmd === 'capture_close') {
          if (queue.token === args.token) {
            queue.closed++
            queue.token = null
          }
          return
        }
        if (cmd === 'capture_read') {
          if (queue.token !== args.token) throw Error('stale session')
          await new Promise((r) => setTimeout(r, 10))
          const hz = 440 * 2 ** (-9 / 12)
          return [
            Array.from({ length: 2048 }, (_, i) => {
              const t = (args.offset + i) / 48000
              return t < 1 || t > 2.95 ? 0 : Math.round(4000 * Math.sin(t * 2 * Math.PI * hz))
            }),
            false,
          ]
        }
        throw Error('unexpected ' + cmd)
      },
    }
  })
  await click('音色采集')
  await page.getByLabel('采集通道').selectOption({ label: 'Core Audio · 实验性' })
  await page.getByLabel('采集麦克风').selectOption('77')
  await click('开始录制')
  await page.getByText(/麦克风未获授权/).waitFor()
  assert.equal(await page.evaluate(() => window.nativeTest.opened), 0)
  await page.evaluate(() => (window.nativeTest.authorized = true))
  await click('开始录制')
  await page.locator('.bands').waitFor()
  await click('取消录制')
  await page.waitForFunction(() => window.nativeTest.closed === 1)
  await click('开始录制')
  await page.getByText(/检测通过/).waitFor()
  await page.waitForFunction(() => window.nativeTest.closed === 2)
  await click('剪辑与降噪')
  await shot('capture-coreaudio')
  await page.setViewportSize({ width: 940, height: 660 })
  assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth))
  await shot('capture-coreaudio-small')
  await page.getByLabel('采集通道').selectOption({ label: '兼容输入' })
  assert.equal(await page.getByLabel('采集麦克风').inputValue(), '')
  await click('重新录制')
  await page.getByText(/麦克风未获授权/).waitFor()
  assert(await page.getByRole('button', { name: '保存单音' }).isEnabled())
  await click('放弃本次')
  await page.evaluate(() => {
    window.isTauri = false
    localStorage.clear()
  })
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
}
