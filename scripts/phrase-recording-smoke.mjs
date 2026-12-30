import assert from 'node:assert/strict'
import { readTake } from './score-smoke.mjs'
import { installToneSource, recordedTapes } from './score-test-input.mjs'

export async function phraseRecordingSmoke(page, click, shot, live = false) {
  const guide = page.getByRole('region', { name: '分句慢练' })
  const action = (name) => guide.getByRole('button', { name, exact: true })
  const record = guide.getByLabel('录下本次练习')
  const requests = () => page.evaluate(() => window.inputRequests)
  const tapes = () => recordedTapes(page)
  const released = async () => {
    await page.waitForFunction(() => window.inputTrack.readyState === 'ended')
    return page.evaluate(async () => {
      const seconds = window.connectedSeconds
      await window.inputContext.close()
      return seconds
    })
  }
  const atNote = (n) =>
    page.locator(`.paper [data-note="${n}"][aria-current=true]`).waitFor({ timeout: 9000 })
  const layout = async (name) => {
    const overflow = await page
      .locator('main,.session,.phrase-practice')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
      )
    assert.deepEqual(overflow, [])
    await shot(name)
  }

  // Test the recording controls with known contiguous samples. worklet-smoke
  // also runs this whole flow with an oscillator through the actual processor.
  if (!live) await page.evaluate(installToneSource)
  await page.evaluate(() => {
    window.inputRequests = 0
    window.permission = 'deny'
    // Time the input node on the practice clock. The simulated device starts
    // earlier, while permission and worklet setup can still be pending.
    const { connect, disconnect } = MediaStreamAudioSourceNode.prototype
    MediaStreamAudioSourceNode.prototype.connect = function (...args) {
      this.began = this.context.currentTime
      if (window.feedTestTone && args[0] instanceof AudioWorkletNode) {
        // Simulate a lost block wholly within the count-in on the second take.
        this.tone = { hz: 440, onset: 0, skipFrame: window.inputRequests === 4 ? 5 * 2048 : -1 }
        window.feedTestTone(
          args[0],
          this.mediaStream.getAudioTracks()[0],
          this.tone,
          () => 1000 * this.context.currentTime,
        )
      }
      return connect.apply(this, args)
    }
    MediaStreamAudioSourceNode.prototype.disconnect = function (...args) {
      clearInterval(this.tone?.timer)
      window.connectedSeconds = this.context.currentTime - this.began
      return disconnect.apply(this, args)
    }
    navigator.mediaDevices.getUserMedia = async () => {
      window.inputRequests++
      if (window.permission === 'deny') throw new DOMException('blocked', 'NotAllowedError')
      const c = (window.inputContext = new AudioContext())
      await c.resume()
      const bus = c.createMediaStreamDestination()
      if (!window.feedTestTone) {
        const tone = c.createOscillator()
        tone.connect(bus)
        tone.start()
      }
      window.inputTrack = bus.stream.getAudioTracks()[0]
      if (window.permission === 'pending')
        await new Promise((resolve) => {
          window.grant = resolve
        })
      return bus.stream
    }
  })
  await click('演奏练习')
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await click('点谱选段')
  for (const n of [0, 1]) await page.locator(`.paper [data-note="${n}"]`).click()
  await click('分句慢练')
  await record.waitFor()
  assert(!(await record.isChecked()))
  await action('直接跟练').click()
  await page.locator('.count-in-spotlight').waitFor()
  assert.equal(await requests(), 0)
  await click('自由练习')
  await click('分句慢练')

  // A refusal must leave ordinary practice usable. A late grant must be closed.
  await record.check()
  assert.equal(await requests(), 0)
  await action('直接跟练').click()
  await page.waitForFunction(() => window.inputRequests === 1)
  await action('直接跟练').waitFor()
  assert(!(await record.isChecked()))
  await page.evaluate(() => (window.permission = 'pending'))
  await record.check()
  await action('直接跟练').click()
  await page.waitForFunction(() => typeof window.grant === 'function')
  await click('取消连接')
  await page.evaluate(() => window.grant())
  await released()
  assert.deepEqual(await tapes(), [])

  await page.evaluate(() => (window.permission = 'allow'))
  await record.check()
  await layout('phrase-record-ready')
  await action('听选段示范').click()
  await action('开始慢练').waitFor({ timeout: 8000 })
  assert.equal(await requests(), 2)
  await action('开始慢练').click()
  await page.locator('.count-in-spotlight').waitFor()
  assert.equal(await requests(), 3)
  await atNote(1)
  await layout('phrase-record-live')
  await action('再练一次').waitFor({ timeout: 10000 })
  assert.match(await readTake(page), /临时录音/)
  await released()
  assert.deepEqual(await tapes(), [])

  await page.setViewportSize({ width: 940, height: 660 })
  await layout('phrase-record-done-compact')
  assert(await action('下一句').isVisible())
  await click('回放录音')
  await click('停止回放')
  assert.equal(await requests(), 3)
  await action('下一句').click()
  await click('留在此页')
  assert.match(await readTake(page), /临时录音/)
  await click('我的曲谱')
  await click('留在此页')
  assert.match(await readTake(page), /临时录音/)
  await action('再练一次').click()
  await click('留在此页')
  assert.equal(await requests(), 3)
  // A bookmark saves the playback settings only, never the temporary audio.
  await click('保存这段练习')
  await page.getByRole('button', { name: '已存为书签', exact: true }).waitFor()
  assert.deepEqual(await tapes(), [])
  await click('本次练习')
  const saveAudio = page.locator('.take-popover .save-audio')
  const saveBox = await saveAudio.boundingBox()
  await click('保存到录音库')
  await page
    .getByText(/已保存到录音库/)
    .first()
    .waitFor()
  assert.deepEqual(await saveAudio.boundingBox(), saveBox)
  assert(await saveAudio.isDisabled())
  await page.mouse.click(saveBox.x + saveBox.width / 2, saveBox.y + saveBox.height / 2)
  assert(await page.getByRole('button', { name: '回放录音', exact: true }).isVisible())
  assert(await page.getByRole('button', { name: '收起录音', exact: true }).isVisible())
  const saved = await tapes()
  assert.equal(saved.length, 1)
  assert(saved[0].nonSilent)
  assert.equal(saved[0].bpm, 54)
  assert(saved[0].sheet)

  // A real worklet can lose input mid-take. Only a confirmed interruption
  // may disarm retries. Check that it did, then explicitly opt back in.
  const retryMic = guide.getByLabel('再练时录音')
  if (live && (await guide.getByText('本次练习已结束', { exact: true }).isVisible())) {
    const error = await page.locator('.player-alert').innerText()
    assert.match(error, /麦克风输入中断|录音设备已断开|麦克风已静音|没有收到声音数据|录音末尾未收完整/)
    assert(!(await retryMic.isChecked()))
    console.warn('Interrupted worklet take, explicitly rearming', error)
    await retryMic.check()
    assert.equal(await requests(), 3)
  }
  assert(await retryMic.isChecked())
  // Another attempt should neither overwrite this take nor create a new saved one.
  await action('再练一次').click()
  await page.locator('.count-in-spotlight').waitFor()
  assert.equal(await requests(), 4)
  await atNote(1)
  await action('暂停跟练').click()
  await action('继续慢练').waitFor()
  await released()
  // Cancelling a reconnect must not erase the audio recorded before the pause.
  await page.evaluate(() => {
    window.permission = 'pending'
    window.grant = undefined
  })
  await action('继续慢练').click()
  await page.waitForFunction(() => typeof window.grant === 'function')
  await click('取消连接')
  await page.evaluate(() => window.grant())
  await released()
  await action('结束本轮').click()
  await click('回放录音')
  await click('停止回放')
  await click('放弃录音')
  await click('放弃录音并继续')
  assert.deepEqual(await tapes(), saved)

  // Enter the second phrase without a mic. Denying or cancelling a live
  // request must leave the score running and allow another attempt.
  await action('下一句').click()
  await record.uncheck()
  const before = await requests()
  await page.evaluate(() => {
    window.permission = 'deny'
    window.grant = undefined
  })
  await action('直接跟练').click()
  await atNote(8)
  assert.equal(await requests(), before)
  await action('开始录音').click()
  await page.waitForFunction((n) => window.inputRequests === n, before + 1)
  await action('开始录音').waitFor()
  assert(await action('暂停跟练').isVisible())
  await page.evaluate(() => (window.permission = 'pending'))
  await action('开始录音').click()
  await page.waitForFunction(() => typeof window.grant === 'function')
  await action('取消连接').click()
  await page.evaluate(() => window.grant())
  await released()
  assert(await action('暂停跟练').isVisible())

  // A manual mic pause is independent of the score transport, including
  // across a pause/resume of the transport itself.
  await page.evaluate(() => (window.permission = 'allow'))
  await action('开始录音').click()
  await action('暂停录音').waitFor()
  await layout('phrase-record-opt-in-compact')
  await atNote(10)
  await action('暂停录音').click()
  const first = await released()
  await guide
    .getByText(/录音已暂停/)
    .first()
    .waitFor()
  const duration = guide.getByRole('timer')
  const pausedTime = await duration.innerText()
  await layout('phrase-record-paused-compact')
  await atNote(11)
  assert.equal(await duration.innerText(), pausedTime)
  await action('暂停跟练').click()
  assert(!(await guide.getByLabel('继续时录音').isChecked()))
  await action('继续慢练').click()
  await atNote(12)
  assert.equal(await requests(), before + 3)
  await action('继续录音').waitFor()
  await page.keyboard.press('r')
  await action('暂停录音').waitFor()
  await atNote(13)
  await action('结束本轮').click()
  const second = await released()
  assert.equal(await requests(), before + 4)
  // Allow input buffering and UI rounding, but no leading or paused beats.
  const take = await readTake(page)
  const seconds = Number(take.match(/([\d.]+)\s*秒/)?.[1])
  assert(Math.abs(seconds - first - second) < 0.3, `${take} vs. ${first} + ${second}s of mic input`)
  await click('回放录音')
  await click('停止回放')
  await click('放弃录音')
  await click('放弃录音并继续')
  assert.deepEqual(await tapes(), saved)

  // Ordinary unscored playback uses the same control. Disarm on a full
  // pause, then confirm the next bar plays without reopening the device.
  await click('自由练习')
  await click('回到起点')
  const layoutOfStand = () =>
    page.evaluate(() => {
      const paper = document.querySelector('.paper-scroll').getBoundingClientRect()
      const controls = [
        '.start',
        '.finish',
        '.restart',
        '.demo',
        '.speed',
        '.metro',
        '.repetition',
        '.input-actions',
      ]
      return [
        paper.top,
        paper.height,
        ...controls.map((selector) => {
          const { x, y, width, height } = document
            .querySelector('.transport ' + selector)
            .getBoundingClientRect()
          return { x, y, width, height }
        }),
      ]
    })
  const idle = await layoutOfStand()
  const controls = idle.slice(2)
  assert.equal(controls[0].width, 110)
  assert(
    controls.every((box) => box.y === controls[0].y && box.height === 40),
    JSON.stringify(controls),
  )
  await click('开始练习')
  await page.getByRole('button', { name: '开始录音', exact: true }).waitFor()
  assert.deepEqual(await layoutOfStand(), idle)
  await page.keyboard.press('r')
  await page.getByRole('button', { name: '暂停录音', exact: true }).waitFor()
  assert.deepEqual(await layoutOfStand(), idle)
  await page.waitForFunction(
    () => document.querySelector('[role=timer]')?.innerText >= '00:00.4',
    null,
    { timeout: 8000 },
  )
  await click('暂停')
  await released()
  assert.deepEqual(await layoutOfStand(), idle)
  const armed = page.getByLabel('继续时录音')
  assert(await armed.isChecked())
  await armed.uncheck()
  const count = await requests()
  await click('继续练习')
  await page.getByRole('button', { name: '继续录音', exact: true }).waitFor()
  assert.equal(await requests(), count)
  await click('结束本轮')
  assert.deepEqual((await layoutOfStand()).slice(2), idle.slice(2))
  await click('回放录音')
  await click('停止回放')
  await click('放弃录音')
  await click('放弃录音并继续')
  assert.deepEqual(await tapes(), saved)

  // Arming an ordinary round never opens the device on its own.
  await click('回到起点')
  await page.getByLabel('跟谱速度').fill('135')
  await click('循环设置')
  await page.getByLabel('循环遍数').selectOption('10')
  await page.keyboard.press('Escape')
  const nextTake = page.getByLabel('录下本次练习', { exact: true })
  await nextTake.check()
  assert.equal(await requests(), count)
  await click('开始练习')
  await page.getByRole('button', { name: '暂停录音', exact: true }).waitFor()
  assert.equal(await requests(), count + 1)
  await click('暂停')
  await released()
  const boxes = await page
    .locator('.transport')
    .evaluate((el) =>
      ['.transport-aux', '.speed-slider', '.speed', '.metro', '.repetition', '.recording-control']
        .map((selector) => el.querySelector(selector).getBoundingClientRect())
        .map(({ left, right }) => ({ left, right })),
    )
  for (let i = 1; i < boxes.length; i++)
    assert(boxes[i].left >= boxes[i - 1].right, JSON.stringify(boxes))
  await click('结束本轮')
  assert(!(await nextTake.isChecked()))
  assert.deepEqual(await tapes(), saved)

  await page.reload()
  await click('继续慢练')
  await record.waitFor()
  assert(!(await record.isChecked()))
  await click('练习工具')
  await click('录音回放')
  const tile = page.locator('.recorder .tile').filter({ hasText: saved[0].title })
  await tile.click()
  assert.equal(await page.getByLabel('同步曲谱').inputValue(), saved[0].sheet)
  await click('回听选段')
  await click('暂停回听')
  assert.deepEqual(await tapes(), saved)
}
