import assert from 'node:assert/strict'
import { readTake } from './score-smoke.mjs'
import { installScoreInput, recordedTapes } from './score-test-input.mjs'

export async function scoreRhythmSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const mode = field('曲谱练习模式')
  const instrument = field('跟谱对象')
  const speed = async () =>
    parseInt(await page.locator('.transport [aria-label=速度设置]').innerText(), 10)
  async function setSpeed(value) {
    await click('速度设置')
    await field('跟谱速度').fill(String(value))
    await page.keyboard.press('Escape')
    assert.equal(await speed(), value)
  }
  const position = () => page.locator('button[data-note][aria-current=true]').getAttribute('data-note')
  const resetEvents = () =>
    page.evaluate(() => {
      window.onsets = []
    })
  const events = () => page.evaluate(() => window.onsets)
  const fit = async () => {
    const over = await page
      .locator('main,[aria-label="入门练习"],.transport,.beat-settings,.repeat-pop,.judge,.ramp')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
      )
    assert.deepEqual(over, [])
  }
  // Inspect Web Audio scheduling, never the system input or speaker.
  function recordOnsets() {
    window.onsets = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (at, ...args) {
      window.onsets.push({
        time: at,
        seconds: this.buffer.duration,
        click: this.buffer.duration < 0.08,
      })
      return start.call(this, at, ...args)
    }
  }
  await page.evaluate(recordOnsets)
  await page.evaluate(() => {
    window.inputRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.inputRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
  })
  await click('打开入门谱例')
  const guide = page.getByRole('region', { name: '入门练习' })
  await guide.getByRole('button', { name: '听第一句示范' }).waitFor()
  assert.match(await guide.innerText(), /1–2 小节/)
  assert.match(await guide.innerText(), /54\s*BPM/)
  assert.match(await guide.innerText(), /第\s*1\s*\/\s*6\s*句/)
  assert(await button('上一句').isDisabled())
  await click('下一句')
  await button('听本句示范').waitFor()
  assert.match(await guide.innerText(), /第\s*2\s*\/\s*6\s*句/)
  assert.equal(await position(), '7')
  await click('上一句')
  await button('听第一句示范').waitFor()
  assert.equal(await position(), '0')
  assert.deepEqual(await events(), [])
  await fit()
  await shot('starter-listen')
  await click('选段与书签')
  await click('返回跟谱控制')
  await click('听第一句示范')
  await click('停止示范')
  await button('听第一句示范').waitFor()
  await resetEvents()
  await click('听第一句示范')
  await button('开始慢练').waitFor({ timeout: 15000 })
  await button('再听一遍').waitFor()
  assert(await button('下一句').isEnabled())
  const demo = await events()
  assert.equal(demo.length, 7)
  assert(demo.every((event) => !event.click))
  await shot('starter-ready')
  await click('再听一遍')
  await click('停止示范')
  await page.setViewportSize({ width: 940, height: 660 })
  await click('开始慢练')
  const spotlight = page.locator('.count-in-spotlight')
  await spotlight.waitFor()
  await click('暂停跟练')
  await button('继续慢练').waitFor()
  assert.equal(await spotlight.count(), 0)
  assert(await button('上一句').isDisabled())
  assert(await button('下一句').isDisabled())
  await resetEvents()
  // Exercise the entire resumed schedule without depending on 22 seconds
  // of uninterrupted hardware time on a headless runner. Advance less than
  // the player's lookahead per frame. All other playback uses the real clock.
  await page.evaluate(() => {
    let ticks = 0
    let frame
    const advance = () => {
      ticks++
      frame = requestAnimationFrame(advance)
    }
    Object.defineProperty(AudioContext.prototype, 'currentTime', {
      configurable: true,
      get: () => ticks / 10,
    })
    frame = requestAnimationFrame(advance)
    window.restorePracticeClock = () => {
      cancelAnimationFrame(frame)
      delete AudioContext.prototype.currentTime
    }
  })
  try {
    await click('继续慢练')
    await button('暂停跟练').waitFor()
    await button('再练一次').waitFor({ timeout: 30000 })
  } finally {
    await page.evaluate(() => window.restorePracticeClock())
  }
  const practice = await events()
  // Four count-in clicks, then two eight-beat passes with no new count-in.
  assert.equal(practice.length, 4 + 2 * 8)
  assert(practice.every((event) => event.click))
  for (const [i, event] of practice.entries())
    assert(Math.abs(event.time - practice[0].time - (i * 60) / 54) < 0.01)
  assert(Math.abs(practice[12].time - practice[4].time - (8 * 60) / 54) < 0.01)
  await fit()
  await shot('starter-complete-compact')
  await click('保存这段练习')
  await button('已存为书签').waitFor()
  await click('下一句')
  assert.match(await guide.innerText(), /3–4 小节/)
  await click('听本句示范')
  await click('自由看谱')
  await button('全曲').waitFor()
  assert.equal(await speed(), 72)
  assert(await button('开始练习').isVisible())
  assert.equal(await page.evaluate(() => window.inputRequests), 0)

  await page.setViewportSize({ width: 1220, height: 806 })
  await page.reload()
  await page.locator('.score-list').getByText('1 个书签').waitFor()
  await click('打开全曲')
  await button('全曲').waitFor()
  assert(await guide.isHidden())
  await click('选段与书签')
  await page.getByRole('button', { name: / · 54$/ }).click()
  await button('第 1–2 小节').waitFor()
  assert.equal(await speed(), 54)
  assert(await field('循环').isChecked())
  await click('循环设置')
  assert.equal(await field('循环遍数').inputValue(), '2')
  await page.reload()
  await click('打开全曲')
  await button('全曲').waitFor()
  await page.evaluate(recordOnsets)
  assert.equal(await instrument.inputValue(), 'harmonica')
  const guidance = page.locator('.cursor .finger-guide')
  for (const [id, layer, pattern] of [
    ['piano', '钢琴键位', /第 40 键/],
    ['guitar', '六线谱', /弦/],
    ['voice', '唱名', /实唱 C4/],
  ]) {
    await instrument.selectOption(id)
    assert(await field(layer).isChecked())
    assert.match(await guidance.innerText(), pattern)
    assert.equal(await field('口琴谱').count(), 0)
  }
  await instrument.selectOption('harmonica')
  assert.equal(await guidance.count(), 0)
  assert(await field('简谱').isChecked())
  assert(await field('口琴谱').isChecked())
  assert.match(
    await page.locator('.paper [data-note="0"]').getAttribute('aria-label'),
    /5 孔 · 吹气 · 松开推键/,
  )
  const cursor = page.locator('.cursor')
  assert.match(await cursor.innerText(), /C5.*下一音\s*C5/s)
  assert.doesNotMatch(await cursor.innerText(), /孔|吹|吸|推键/)
  assert.equal(await cursor.locator('[title*="孔"], [title*="推键"]').count(), 0)

  await field('五线谱').check()
  await page.locator('.paper .vf-clef').first().waitFor()
  // The incoming AND outgoing notes must change at once, even at normal motion settings.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const colors = await page.evaluate(async () => {
    const notes = [0, 1].map((i) => document.querySelector('.paper button[data-note="' + i + '"]'))
    const colors = () => notes.map((n) => getComputedStyle(n).backgroundColor)
    const before = colors()
    notes[1].click()
    await new Promise(requestAnimationFrame)
    const after = colors()
    notes[0].click()
    await new Promise(requestAnimationFrame)
    return [before, after, colors()]
  })
  const [active, idle] = colors[0]
  assert.notEqual(active, idle)
  assert.deepEqual(colors[1], [idle, active])
  assert.deepEqual(colors[2], [active, idle])
  const currentNote = page.locator('.paper button[data-note="0"]')
  await currentNote.hover()
  assert.equal(await currentNote.evaluate((n) => getComputedStyle(n).backgroundColor), active)
  assert.deepEqual(
    await mode.locator('option').evaluateAll((opts) => opts.map((o) => [o.value, o.label]).sort()),
    [
      ['beat', '跟谱练习'],
      ['free', '自由读谱'],
      ['ramp', '提速训练'],
      ['wait', '逐音练习'],
    ],
  )
  const baseTempo = await speed()
  await click('加速')
  assert.equal(await speed(), baseTempo + 1)
  await click('减速')
  assert.equal(await speed(), baseTempo)
  await click('开麦评分')
  await button('开始评分').waitFor()
  assert.equal(await speed(), baseTempo)
  assert(await field('循环').isDisabled())
  assert(await button('循环设置').isDisabled())
  assert(!(await field('录下本次练习').isChecked()))
  await field('录下本次练习').check()
  await click('开始评分')
  await page
    .locator('.judge')
    .getByText(/麦克风未获授权/)
    .waitFor()
  assert.equal(await page.locator('.take-controls').count(), 0)
  assert(await field('录下本次练习').isChecked())
  await click('开麦评分')
  assert(await field('录下本次练习').isChecked())
  await field('录下本次练习').uncheck()
  await mode.selectOption('wait')
  assert.equal(await field('录下本次练习').and(page.locator(':enabled')).count(), 0)
  await button('开始逐音').waitFor()
  assert(await button('开麦评分').isDisabled())
  assert.equal(await button('开麦评分').getAttribute('aria-pressed'), 'false')
  assert(await button('示范音').isDisabled())
  assert(await button('伴奏').isDisabled())
  assert(await button('节拍器').isDisabled())
  assert(await button('节拍器设置').isDisabled())
  assert.equal(await page.getByText(/考核/).count(), 0)
  await mode.selectOption('beat')
  await button('开始练习').waitFor()
  assert.equal(await speed(), baseTempo)
  assert.equal(await mode.inputValue(), 'beat')
  // Check both sides of the breakpoints where text labels reappear.
  for (const width of [
    940, 982, 1000, 1051, 1080, 1090, 1130, 1151, 1160, 1201, 1220, 1380, 1728, 1220,
  ]) {
    const height = width === 940 ? 660 : 806
    await page.setViewportSize({ width, height })
    await fit()
    const dock = await page.locator('.transport').boundingBox()
    assert(
      dock && dock.height === 58 && dock.y + dock.height <= height,
      'transport visible at ' + width,
    )
    const rows = await page
      .locator('.transport button, .transport .record-arm, .transport .repeat')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { x, y, width, height } = node.getBoundingClientRect()
          return { x, y, width, height }
        }),
      )
    assert.equal(rows[0].width, 110)
    assert(
      rows.every(
        (box, i) =>
          box.y === rows[0].y &&
          box.height === 40 &&
          (!i || box.x >= rows[i - 1].x + rows[i - 1].width),
      ),
      JSON.stringify(rows),
    )
  }
  // Start at bar 3 without changing the practice range. The count-in must
  // follow the chosen start, then disappear on cancellation or the downbeat.
  const bubble = spotlight.locator('.count-in-bubble')
  const startNote = page.locator('.paper button[data-note="7"]')
  await startNote.click()
  await click('开始练习')
  await bubble.waitFor()
  const entrance = () =>
    startNote.evaluate((n) => {
      const css = getComputedStyle(n)
      return { outline: css.outlineStyle, fill: css.backgroundColor }
    })
  assert.equal(await spotlight.getAttribute('data-bar'), '3')
  assert.deepEqual(await entrance(), { outline: 'dashed', fill: idle })
  assert.match((await bubble.textContent()).replace(/\s/g, ''), /预备4321/)
  const box = await spotlight.boundingBox()
  const digit = await startNote.locator('.digit').boundingBox()
  assert(box && digit && digit.x >= box.x && digit.x + digit.width <= box.x + box.width)
  assert(digit.y >= box.y && digit.y + digit.height <= box.y + box.height)
  await shot('beat-count-in')
  await page.keyboard.press('Escape')
  await button('开始练习').waitFor()
  assert.equal(await spotlight.count(), 0)

  await page.setViewportSize({ width: 940, height: 660 })
  await click('开始练习')
  await bubble.waitFor()
  assert.equal(await spotlight.getAttribute('data-bar'), '3')
  await shot('beat-count-in-compact')
  await page.locator('.beat-label[data-phase=normal]').waitFor({ timeout: 6000 })
  assert.equal(await spotlight.count(), 0)
  assert.equal(await position(), '7')
  assert.deepEqual(await entrance(), { outline: 'none', fill: active })
  assert.equal(await page.locator('.pulses i:first-child.lit').count(), 1)
  await click('暂停')
  await click('回到起点')
  await resetEvents()
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('节拍器设置')
  assert.equal(await field('预备拍').inputValue(), 'bar')
  await shot('beat-settings')
  await page.setViewportSize({ width: 940, height: 660 })
  await fit()
  await page.keyboard.press('Escape')
  assert(!(await field('预备拍').count()))
  await setSpeed(200)
  await click('开始练习')
  await page.locator('.beat-label[data-phase=lead]').waitFor()
  await page.waitForFunction(() => window.onsets.length >= 5)
  const lead = await events()
  assert(lead.every((e) => e.click))
  for (let i = 1; i < 5; i++) assert(Math.abs(lead[i].time - lead[0].time - i * 0.3) < 0.002)
  await page.waitForFunction(() => document.querySelector('progress[aria-label=跟谱进度]').value > 0.15)
  await click('暂停')
  await click('继续练习')
  await page.waitForFunction(() => document.querySelector('progress[aria-label=跟谱进度]').value > 0.45)
  assert.equal(await page.locator('.beat-label[data-phase=lead]').count(), 0)
  assert.equal(await spotlight.count(), 0)
  await click('暂停')
  await click('回到起点')
  await mode.selectOption('free')
  await resetEvents()
  await click('下一音')
  await page.keyboard.press('Space')
  assert.equal(await position(), '2')
  assert(await button('节拍器').isDisabled())
  assert(await button('节拍器设置').isDisabled())
  assert.deepEqual(await events(), [])
  await mode.selectOption('beat')
  await click('示范音')
  await click('回到起点')
  await click('节拍器设置')
  await field('预备拍').selectOption('off')
  await field('每拍细分').selectOption('3')
  await field('节拍音色').selectOption('tick')
  await field('示范音色').selectOption('piano')
  await field('节拍音量').fill('42')
  await field('示范音量').fill('73')
  await click('关闭节拍设置')
  await click('开始练习')
  await page.waitForFunction(
    () => window.onsets.filter((e) => e.click).length >= 4 && window.onsets.some((e) => !e.click),
  )
  assert.equal(await spotlight.count(), 0)
  const together = await events()
  const grid = together.filter((e) => e.click)
  assert(Math.abs(grid[0].time - together.find((e) => !e.click).time) < 0.002)
  assert(Math.abs(grid[3].time - grid[0].time - 0.3) < 0.002)
  await click('节拍器')
  assert.equal(await button('节拍器').getAttribute('aria-pressed'), 'false')
  await resetEvents()
  await page.waitForFunction(() => window.onsets.some((e) => !e.click))
  assert((await events()).every((e) => !e.click))
  await click('暂停')
  await click('节拍器')
  await click('示范音')
  await click('节拍器设置')
  await field('静默挑战').check()
  await field('每拍细分').selectOption('1')
  await click('关闭节拍设置')
  await click('回到起点')
  await click('选段与书签')
  await click('只练本小节')
  await click('专注看谱')
  await fit()
  await resetEvents()
  await click('开始练习')
  await page.locator('.beat-label[data-phase=quiet]').waitFor()
  await shot('beat-challenge')
  await page.waitForFunction(() => window.onsets.length >= 9)
  const challenge = await events()
  // 8 clicks, then skip 8 quarter notes, even across one-bar loop boundaries.
  assert(Math.abs(challenge[8].time - challenge[0].time - 4.8) < 0.002)
  await page.keyboard.press('Escape')
  await button('继续练习').waitFor()
  // Count exactly two passes with a silent break. The click grid is still
  // phase-locked to the score, including the first downbeat after the break.
  await click('回到起点')
  await click('循环设置')
  assert.equal(await field('循环遍数').inputValue(), '0')
  assert.equal(await field('每遍间隔').inputValue(), '0')
  await field('循环遍数').selectOption('2')
  await field('每遍间隔').selectOption('2')
  await fit()
  await page.keyboard.press('Escape')
  await resetEvents()
  await click('开始练习')
  await page.getByText(/休息 .* 秒 · 第 2 遍/).waitFor()
  await shot('beat-loop-rest')
  await button('开始练习').waitFor({ timeout: 6500 })
  const limited = await events()
  assert.equal(limited.length, 8)
  assert(Math.abs(limited[4].time - limited[0].time - 3.2) < 0.002)
  await page.keyboard.press('Escape')
  await button('专注看谱').waitFor()
  await click('虚拟乐器')
  await click('演奏练习')
  assert.equal(await mode.inputValue(), 'beat')
  await click('循环设置')
  assert.equal(await field('循环遍数').inputValue(), '2')
  assert.equal(await field('每遍间隔').inputValue(), '2')
  await page.keyboard.press('Escape')
  await click('节拍器设置')
  assert(await field('静默挑战').isChecked())
  await field('静默挑战').uncheck()
  assert.equal(await field('示范音色').inputValue(), 'piano')
  assert.equal(await field('节拍音量').inputValue(), '42')
  assert.equal(await field('示范音量').inputValue(), '73')
  await click('关闭节拍设置')
  await click('专注看谱')
  const priorTempo = await speed()
  await click('开麦评分')
  assert.equal(await speed(), priorTempo)
  await button('开始评分').waitFor()
  await click('开麦评分')
  await mode.selectOption('ramp')
  await button('提速设置').waitFor()
  await button('退出看谱').waitFor()
  await fit()
  await shot('beat-coach-focus')
  await click('提速设置')
  await field('起始速度').waitFor()
  await click('关闭提速设置')
  await mode.selectOption('beat')
  await click('退出看谱')
  // Validate a meter change using only rests. Each click still follows
  // the denominator even though the BPM control counts quarter notes.
  await click('切换浅色')
  await click('曲谱库')
  await field('选择 MusicXML').setInputFiles({
    name: '节拍切换.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure><attributes><divisions>2</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes><note><rest/><duration>4</duration></note></measure><measure><attributes><time><beats>6</beats><beat-type>8</beat-type></time></attributes><note><rest/><duration>6</duration></note></measure></part></score-partwise>',
    ),
  })
  await button('节拍器').getByText('2/4').waitFor()
  await setSpeed(180)
  await click('开始练习')
  await button('节拍器').getByText('6/8').waitFor()
  assert.equal(await page.locator('.pulses i').count(), 6)
  await shot('beat-meter-light')
  await fit()
  await click('暂停')
  await click('选段与书签')
  assert.match(await page.locator('.inspected').innerText(), /6\/8.*整小节休止.*6 拍/)
  assert.equal(await button('试听此音').count(), 0)
  assert.equal(await button('查这个音').count(), 0)
  await click('返回跟谱控制')
  await click('切换深色')
  // A single sustained calibration note gives a deterministic score.
  await click('曲谱库')
  await field('选择 MusicXML').setInputFiles({
    name: '起速校验.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure><attributes><divisions>1</divisions></attributes><note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>',
    ),
  })
  await page.getByTitle('起速校验.musicxml', { exact: true }).waitFor()
  await mode.selectOption('ramp')
  await click('提速设置')
  await field('起始速度').waitFor()
  assert.equal(await field('起始速度').inputValue(), '48')
  await field('目标速度').fill('100')
  await field('目标速度').press('Enter')
  assert.equal(await speed(), 60)
  await field('起始速度').fill('98')
  await field('起始速度').press('Enter')
  assert.equal(await speed(), 98)
  await click('关闭提速设置')
  const headphoneClicks = () => button('节拍器').getAttribute('aria-pressed')
  assert.equal(await headphoneClicks(), 'false')
  assert(await button('开麦评分').isDisabled())
  assert.equal(await button('开麦评分').getAttribute('aria-pressed'), 'true')
  assert(!(await field('录下本次练习').isChecked()))
  await field('录下本次练习').check()
  await fit()
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.evaluate(() => {
    window.onsets = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.onsets.push(this.buffer.duration)
      return start.apply(this, args)
    }
  })
  const mic = await installScoreInput(page)
  async function grade(hz = 880) {
    const before = (await events()).length
    const audible = (await headphoneClicks()) === 'true'
    assert(await field('录下本次练习').isChecked())
    await mic.start(hz)
    // Let the real output context schedule its first click before advancing input.
    if (audible) await page.waitForFunction((n) => window.onsets.length > n, before)
    const report = await mic.finish(1300)
    assert.match(await readTake(page), /临时录音/)
    assert.equal(
      report,
      hz === 880 ? '本段 100 分' : '本段 35 分',
      await page.locator('.judge').innerText(),
    )
  }
  await grade()
  assert.deepEqual(await events(), [])
  await page.getByText(/连续达标 1\/3/).waitFor()
  await grade(330)
  await page.getByText(/连续达标 0\/3/).waitFor()
  await click('节拍器')
  assert.equal(await headphoneClicks(), 'true')
  for (let i = 1; i <= 3; i++) {
    await grade()
    if (i < 3) {
      assert.equal(await speed(), 98)
      await page.getByText('98 BPM · 连续达标 ' + i + '/3').waitFor()
    }
  }
  assert.equal(await speed(), 100)
  assert((await events()).some((seconds) => seconds < 0.08))
  await page.getByText(/连续 3 次达标，下一轮 100 BPM/).waitFor()
  await shot('beat-ramp')
  assert.deepEqual(await recordedTapes(page), [])
  await click('保存到录音库')
  await page.getByText(/已保存到录音库/).waitFor()
  const [take] = await recordedTapes(page)
  assert.equal(take.bpm, 98, 'a tempo promotion only changes the next take')
  assert(Math.abs(take.seconds - 60 / 98) < 0.001)
  // Keep the saved take on screen. The next score must create a new
  // temporary recording, leaving the manually saved copy untouched.
  await click('提速设置')
  await field('起始速度').fill('60')
  await field('起始速度').press('Enter')
  await click('关闭提速设置')
  await click('节拍器')
  assert.equal(await headphoneClicks(), 'false')
  for (let i = 1; i <= 3; i++) {
    await grade()
    if (i < 3) {
      assert.equal(await speed(), 60)
      await page.getByText('60 BPM · 连续达标 ' + i + '/3').waitFor()
    }
  }
  await page.getByText(/连续 3 次达标，下一轮 65 BPM/).waitFor()
  assert.equal(await speed(), 65)
  await grade()
  await page.getByText(/连续达标 1\/3/).waitFor()
  await click('放弃录音')
  await click('放弃录音并继续')
  assert.deepEqual(await recordedTapes(page), [take])
  await mic.restore()
  await mode.selectOption('beat')
  await mode.selectOption('ramp')
  await page.getByText(/连续达标 0\/3/).waitFor()
  await mode.selectOption('beat')
  await click('开始练习')
  await click('虚拟乐器')
  await resetEvents()
  await page.waitForTimeout(750)
  assert.deepEqual(await events(), [])
}
