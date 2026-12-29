import { zipSync, strToU8 } from 'fflate'
import assert from 'node:assert/strict'
import { installScoreInput, recordedTapes } from './score-test-input.mjs'

// Measure the actual reader viewport, independently of cursor movement within the score.
export function practiceLayout(page) {
  return page.evaluate(() =>
    Object.fromEntries(
      ['.paper-scroll', '.practice-area', '.transport .start'].map((selector) => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect()
        if (!width || !height) throw new Error('Hidden practice control ' + selector)
        return [selector, { x, y, width, height }]
      }),
    ),
  )
}

// Opening the recording panel must not disturb either the score or the current replay.
export async function readTake(page) {
  const button = page.getByRole('button', { name: '本次练习', exact: true })
  const panel = page.locator('.practice-area .take-popover')
  if (!(await panel.isVisible())) await button.click()
  await panel.waitFor()
  const take = panel.locator('.take-controls')
  const text = (await take.isVisible()) ? await take.innerText() : ''
  await button.click()
  await panel.waitFor({ state: 'hidden' })
  return text
}

export async function scoreSmoke(page, click, shot) {
  const paperNotes = page.locator('.paper [data-note]')
  const load = async (xml) => {
    if (await page.locator('.score.on-stand').count()) await click('曲谱库')
    await page
      .getByLabel('选择 MusicXML')
      .setInputFiles({ name: '校准.musicxml', mimeType: 'application/xml', buffer: Buffer.from(xml) })
  }
  const tied = (type) =>
    '<note><pitch><step>D</step><alter>-1</alter><octave>4</octave></pitch><duration>2</duration><tie type="' +
    type +
    '"/><notations><slur type="' +
    type +
    '"/></notations></note>'
  const data =
    '<score-partwise><part><measure><attributes><divisions>2</divisions></attributes><note><rest/><duration>1</duration></note>' +
    tied('start') +
    '</measure><measure>' +
    tied('stop') +
    '</measure></part></score-partwise>'
  await load(data)
  await page.getByText('休止', { exact: true }).first().waitFor()
  await page.getByLabel('五线谱', { exact: true }).check()
  await click('选段与书签')
  await page.getByLabel('选段起点').selectOption('1')
  await click('返回跟谱控制')
  await page.getByText(/延音开始/).waitFor()
  await paperNotes.nth(2).click()
  await page.getByText(/保持延音/).waitFor()
  assert.match(await page.locator('.cursor').innerText(), /第 2 小节/)
  await page.locator('.engraving svg .vf-stavenote').first().waitFor()
  assert.equal(await page.locator('.paper button').count(), 3)
  await shot('score')
  await click('开始练习')
  await page.getByLabel('跟谱速度').fill('120')
  await click('暂停')
  await page.setViewportSize({ width: 940, height: 660 })
  await load(data.replace('<note>', '<note><chord/>'))
  await page
    .getByRole('alert')
    .filter({ hasText: /暂不支持多声部/ })
    .waitFor()
  await click('返回看谱')
  await paperNotes.first().waitFor()
  assert.equal(await paperNotes.count(), 3)
  await load(data.replaceAll('<octave>4', '<octave>2'))
  await click('练习工具')
  await page.getByText(/个音超出口琴/).waitFor()
  await click('返回跟谱控制')
  assert.equal(await paperNotes.nth(0).locator('.harmonica-guide').innerText(), '休')
  assert.equal(await paperNotes.nth(1).locator('.harmonica-guide').innerText(), '越界')
  await shot('score-small')
  for (const instrument of ['guitar', 'harmonica']) {
    await page.getByLabel('跟谱对象', { exact: true }).selectOption(instrument)
    const mini = page.locator('.stand .mini-' + instrument)
    for (const [i, label] of [
      [0, /休止/],
      [1, /超出/],
    ]) {
      await paperNotes.nth(i).click()
      assert.match(await mini.getAttribute('aria-label'), label)
      assert.equal(await mini.locator('.active').count(), 0)
    }
  }
  const pickup = data
    .replace('<measure>', '<measure number="0">')
    .replace('<measure>', '<measure number="11">')
    .replaceAll('<step>D</step><alter>-1', '<step>C</step><alter>1')
  await load(pickup)
  await page
    .locator('.cursor')
    .getByText(/第 0 小节/)
    .waitFor()
  await paperNotes.last().click()
  assert.match(await page.locator('.cursor').innerText(), /第 11 小节/)
  assert.match(await page.locator('.cursor').innerText(), /C♯5/)
  await page.getByLabel('循环', { exact: true }).uncheck()
  await click('开始练习')
  await page.locator('.beat-label[data-phase="lead"]').waitFor()
  await page.locator('.mini-harmonica.preparing .active[data-hole="5"][data-slide="true"]').waitFor()
  await page.getByRole('button', { name: '开始练习' }).waitFor({ timeout: 8000 })
  assert.equal(await page.locator('.mini-harmonica.preparing').count(), 0)
  assert.match(await page.locator('.cursor').innerText(), /第 1 拍/)
  await load(
    data
      .replaceAll('<step>D</step><alter>-1', '<step>C</step><alter>0')
      .replaceAll('<octave>4', '<octave>5'),
  )
  await paperNotes.nth(1).click()
  await click('选段与书签')
  const info = await page.locator('.inspected').innerText()
  assert.match(info, /C5/)
  assert.match(info, /口琴实奏 C6/)
  assert.doesNotMatch(info, /孔|吹|吸|推键|指法/)
  await click('返回跟谱控制')
  await click('曲谱库')
  const zip = zipSync({
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="part.xml"/></rootfiles></container>',
    ),
    'part.xml': strToU8(data),
  })
  await page
    .getByLabel('选择 MusicXML')
    .setInputFiles({ name: '压缩练习.mxl', mimeType: 'application/zip', buffer: Buffer.from(zip) })
  await page.getByTitle('压缩练习.mxl', { exact: true }).waitFor()
  await click('保存并收藏曲谱')
  await click('取消收藏')
  await click('收藏曲谱')
  await page.getByRole('button', { name: '取消收藏', pressed: true }).waitFor()
  await click('曲谱库')
  await click('更多操作 · 压缩练习')
  await click('编辑分类')
  await page.getByLabel('曲谱分类').fill('测试组')
  await click('保存分类')
  await page.getByLabel('曲谱分类').waitFor({ state: 'detached' })
  await click('返回看谱')
  await click('选段与书签')
  await page.getByLabel('书签名').fill('延音段')
  await page.getByLabel('选段起点').selectOption('1')
  await page.locator('.bookmarks').getByRole('button', { name: '保存这段练习' }).click()
  await page.getByText(/练习已存为书签/).waitFor()
  await page.reload()
  await page.getByRole('button', { name: '我的收藏', exact: true, pressed: true }).waitFor()
  await page.getByLabel('搜索曲谱').fill('压缩')
  await page.getByLabel('分类筛选').selectOption('测试组')
  await page.locator('.score-list .book').filter({ hasText: '压缩练习' }).click()
  await click('选段与书签')
  await click('延音段 · 80')
  await click('选段与书签')
  assert.equal(await page.getByLabel('选段起点').inputValue(), '1')
  await click('返回跟谱控制')
  await click('单行滚动')
  await click('自动翻页')
  await page.locator('.single-reader .vf-stave').first().waitFor()
  assert.equal(await page.locator('.single-reader .tabno').count(), 0)
  assert(await page.getByLabel('口琴谱', { exact: true }).isChecked())
  const guides = page.locator('.single-reader .harmonica-guide')
  assert.equal(await guides.first().innerText(), '休')
  assert.match(await guides.nth(1).innerText(), /5\s*孔\s*吹\s*推/)
  assert.equal(await guides.nth(1).innerText(), await guides.nth(2).innerText())
  await shot('notation-small')
  await click('多行看谱')
  await click('曲谱库')
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '跨节.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from([
      77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 9, 96, 144, 60, 90,
      131, 0, 128, 60, 0,
    ]),
  })
  await page.getByTitle('跨节.mid', { exact: true }).waitFor()
  // The title can appear a frame before the paper has measured its width.
  await paperNotes.first().waitFor()
  assert.equal(await paperNotes.count(), 3)
  await click('保存曲谱')
  await page.locator('.preview-notice').waitFor({ state: 'hidden' })
  await page.getByLabel('跟谱速度').fill('200')
  const mic = await installScoreInput(page)
  const arm = page.getByLabel('录下本次练习', { exact: true })
  const noteButton = (i) => page.locator(`.paper button[data-note="${i}"]`)
  // Inspect the WAV sent to the real player, not just the selected cursor.
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play
    window.notePlays = []
    HTMLMediaElement.prototype.play = function () {
      if (this.src.startsWith('blob:')) {
        window.notePlays.push(
          fetch(this.src).then(async (response) => {
            const bytes = await response.arrayBuffer()
            const samples = new Int16Array(bytes, 44)
            let crossings = 0
            for (let i = 1; i < samples.length; i++)
              if (samples[i - 1] <= 0 && samples[i] > 0) crossings++
            const seconds = samples.length / new DataView(bytes).getUint32(24, true)
            return { seconds, hz: crossings / seconds }
          }),
        )
      }
      return play.call(this)
    }
  })
  const notePlays = () => page.evaluate(() => Promise.all(window.notePlays))
  const fits = async () => {
    const overflow = await page
      .locator('.practice-area, .transport, .judge, .take-controls, .judge-dialog[open]')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
      )
    assert.deepEqual(overflow, [])
  }
  const layout = await practiceLayout(page)
  const stable = async () => assert.deepEqual(await practiceLayout(page), layout)
  await click('开麦评分')
  await stable()
  assert(!(await arm.isChecked()))
  assert.equal(await mic.requests(), 0)
  // At 200 BPM the four-beat count-in lasts 1200 ms. First attack early,
  // then exactly on the note after the written one-beat rest.
  await mic.start(440, { onset: 900 })
  await stable()
  assert.equal(await mic.finish(3000), '待核对')
  await stable()
  assert.equal(await mic.requests(), 1)
  assert.equal(await readTake(page), '')
  assert.equal(await page.locator('.paper .issue').count(), 0)
  await noteButton(1).click()
  await page.clock.runFor(300)
  assert.deepEqual(await notePlays(), [])
  assert.match(await page.locator('.practice-area .pick-hint').innerText(), /本遍没有可回听的录音/)
  await click('关闭回听提示')
  await click('演奏点评')
  const dialog = page.getByRole('dialog', { name: '本次反馈' })
  const feedbackAction = (name) => dialog.getByRole('button', { name, exact: true })
  assert.equal(await feedbackAction('回放录音').count(), 0)
  assert.equal(await feedbackAction('专项练习').count(), 0)
  assert.equal(await dialog.locator('.breakdown').count(), 0)
  assert.match(await dialog.locator('.commentary').innerText(), /匹配到 0 个/)
  assert.equal(await dialog.locator('.mistakes').count(), 0)
  await shot('judge-small')
  await click('关闭反馈')
  assert(!(await arm.isChecked()))
  await arm.check()
  assert.equal(await mic.requests(), 1)
  await mic.start(440, { onset: 1500 })
  await page.clock.runFor(800)
  const level = page.getByRole('meter', { name: '麦克风电平' })
  assert.equal(await level.getAttribute('aria-valuenow'), '-100')
  assert.match(await page.locator('.judge .status').innerText(), /预备 2 · 先休止/)
  await stable()
  await fits()
  await page.clock.runFor(1100)
  assert(Number(await level.getAttribute('aria-valuenow')) > -30)
  assert.match(await page.locator('.judge .status').innerText(), /目标 C5 · 听到 A4 · 偏低/)
  await stable()
  await shot('judge-live')
  assert.equal(await mic.finish(1100), '本段 35 分')
  await stable()
  assert.equal(await level.count(), 0)
  assert.equal(await mic.requests(), 2, 'scoring and recording must share one stream')
  await click('本次练习')
  const take = page.locator('.practice-area .take-popover .take-controls')
  assert.match(await take.innerText(), /临时录音.*1\.5 秒/)
  await stable()
  assert(await arm.isChecked())
  await fits()
  await shot('judge-take-compact')
  assert.match(await take.innerText(), /点音符回听原声/)
  await click('本次练习')
  for (const index of [1, 2]) {
    if (index === 2) {
      await click('单行滚动')
      await page.clock.runFor(160)
    }
    assert.match(await noteButton(index).getAttribute('aria-label'), /回听本次演奏/)
    await noteButton(index).click()
    assert.equal(
      await noteButton(index).getAttribute('aria-current'),
      'true',
      await page.locator('.practice-area').innerText(),
    )
    const plays = await notePlays()
    assert.equal(plays.length, index, await page.locator('.practice-area').innerText())
    const played = plays.at(-1)
    // Both ends of the tie should play the performed A4, never the written C4.
    assert(
      Math.abs(played.seconds - 1.2) < 0.06 && Math.abs(played.hz - 440) < 18,
      JSON.stringify(played),
    )
    assert.match(await readTake(page), /正在回听/)
    await fits()
    if (index === 1) {
      await shot('judge-note-replay')
      await page.keyboard.press('Escape')
    } else {
      await click('停止回放')
      await click('多行看谱')
      await page.clock.runFor(160)
    }
    assert.match(await readTake(page), /点音符回听原声/)
  }
  await noteButton(0).click()
  assert.equal((await notePlays()).at(-1).seconds, 0.3)
  await page.keyboard.press('ArrowRight')
  await page.clock.runFor(260)
  assert.equal((await notePlays()).length, 3)
  await noteButton(1).click()
  assert.equal((await notePlays()).length, 4)
  await click('点谱选段')
  await page.clock.runFor(260)
  assert.equal((await notePlays()).length, 4)
  assert.match(await readTake(page), /回放录音/)
  await click('取消选段')
  await click('演奏点评')
  await fits()
  const summary = dialog.getByRole('group', { name: '分项达标音数' })
  const marks = (await summary.innerText()).replace(/\s/g, '')
  assert.match(marks, /音准0\/1起音1\/1时值1\/1漏音0个·多奏0次/)
  assert.match(await dialog.locator('.mistakes').innerText(), /C5 → A4 · 错音/)
  assert.match(await dialog.locator('.mistakes').innerText(), /实奏 .* 秒 \/ 应奏 1\.2 秒/)
  await shot('judge-take-report')
  // Drill the tied attack from this unsaved take. The sidebar owns note clicks
  // until we return to the original tempo, cursor, report and recorded audio.
  const reviewText = await dialog.locator('.commentary').innerText()
  const priorPlays = await notePlays()
  assert(await feedbackAction('纠错慢练 150 BPM').isVisible())
  await feedbackAction('专项练习').click()
  await dialog.waitFor({ state: 'hidden' })
  const dock = page.locator('.tool-dock')
  const review = dock.locator('.review')
  const focus = review.getByRole('button')
  assert.match(await review.innerText(), /200 BPM/)
  assert.equal(await focus.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByLabel('跟谱速度').inputValue(), '150')
  await click('移到左侧')
  await noteButton(2).click()
  await page.clock.runFor(260)
  assert.equal(await focus.getAttribute('aria-pressed'), 'false')
  assert.equal(await noteButton(1).getAttribute('aria-current'), 'true')
  assert.deepEqual(await notePlays(), priorPlays)
  await focus.click()
  // The report can be opened again while another tool is selected.
  await click('乐器辅助')
  await click('演奏点评')
  await feedbackAction('专项练习').click()
  await review.waitFor()
  assert.equal(await focus.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.getByLabel('跟谱速度').inputValue(), '150')
  await dock.getByLabel('带上前后拍').uncheck()
  await click('开始局部练')
  const drill = page.getByRole('region', { name: '专项练习', exact: true })
  await drill.getByRole('button', { name: '暂停练习' }).waitFor()
  assert.equal(await drill.getByLabel('跟谱速度').inputValue(), '150')
  assert.equal(await page.locator('.judge').count(), 0)
  assert.equal(await page.locator('.paper button[data-practice="target"]').count(), 2)
  assert.equal(await page.locator('.paper button.outside[data-note="0"]').count(), 1)
  await click('回原位置')
  await drill.waitFor({ state: 'hidden' })
  assert.equal(await page.getByLabel('跟谱速度').inputValue(), '200')
  assert.equal(await noteButton(1).getAttribute('aria-current'), 'true')
  assert.equal(await page.locator('.paper button.outside').count(), 0)
  assert.equal(await page.locator('.judge .report').innerText(), '本段 35 分')
  assert.match(await readTake(page), /临时录音.*1\.5 秒/)
  assert.equal(await mic.requests(), 2)
  assert.deepEqual(await notePlays(), priorPlays)
  await noteButton(1).click()
  const returnedPlays = await notePlays()
  assert.equal(returnedPlays.length, priorPlays.length + 1)
  assert.deepEqual(returnedPlays.at(-1), priorPlays[0])
  await click('停止回放')
  await click('演奏点评')
  assert.equal(await dialog.locator('.commentary').innerText(), reviewText)
  // An output failure must never leave an invisible modal blocking the entire score.
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = async function () {
      HTMLMediaElement.prototype.play = play
      throw new DOMException('simulated output failure', 'NotSupportedError')
    }
  })
  await feedbackAction('回放录音').click()
  const replayError = dialog.getByRole('alert').filter({ hasText: /回放失败/ })
  await replayError.waitFor()
  assert(await dialog.isVisible())
  await feedbackAction('关闭反馈').click()
  assert.equal(await page.locator('dialog:modal').count(), 0)
  await click('演奏点评')
  await feedbackAction('回放录音').click()
  await feedbackAction('停止回放').waitFor()
  assert.equal(await replayError.count(), 0)
  assert.equal((await notePlays()).at(-1).seconds, 1.5)
  await feedbackAction('停止回放').click()
  await feedbackAction('回听这一处').click()
  await feedbackAction('停止回听').waitFor()
  await feedbackAction('停止回听第 2 音附近').click()
  await feedbackAction('回听第 2 音附近').click()
  await feedbackAction('回放录音').click()
  await feedbackAction('停止回放').waitFor()
  assert(await feedbackAction('回听这一处').isVisible())
  await click('关闭反馈')
  assert.match(await readTake(page), /回放录音/)
  assert.deepEqual(await recordedTapes(page), [])
  assert.equal(await page.getByText(/较上次/).count(), 0)
  await page.setViewportSize({ width: 1220, height: 806 })
  assert(await page.locator('.paper .issue').count())
  await shot('judge')
  await click('演奏点评')
  assert.match(await dialog.locator('.commentary').innerText(), /第 1 小节第 2 拍/)
  const audioButtons = () =>
    dialog.locator('.take-controls button').evaluateAll((buttons) =>
      buttons.map((button) => {
        const { x, y, width, height } = button.getBoundingClientRect()
        return { x, y, width, height }
      }),
    )
  const beforeSave = await audioButtons()
  await feedbackAction('保存到录音库').click()
  await dialog.getByText(/已保存到录音库/).waitFor()
  assert(await feedbackAction('已保存').isDisabled())
  assert.deepEqual(await audioButtons(), beforeSave)
  const saved = await recordedTapes(page)
  assert.equal(saved.length, 1)
  assert(saved[0].sheet)
  assert.equal(saved[0].bpm, 200)
  // Keep the written rest and the end of the note, but no lead-in or detector tail.
  assert.equal(saved[0].seconds, 1.5)
  assert(Math.abs(saved[0].onset - 0.3) < 0.05, JSON.stringify(saved))
  assert(saved[0].audibleTail)
  assert.equal(await mic.requests(), 2)
  await click('回到谱面定位')
  assert.equal(await page.locator('.paper [aria-current=true]').getAttribute('data-note'), '1')
  await page.setViewportSize({ width: 1728, height: 1117 })
  await fits()
  await click('本次练习')
  assert(await take.getByRole('button', { name: '已保存', exact: true }).isDisabled())
  await click('收起录音')
  const before = (await notePlays()).length
  await noteButton(1).click()
  await page.clock.runFor(300)
  assert.equal((await notePlays()).length, before)
  await click('演奏点评')
  await dialog.getByRole('button', { name: /重练薄弱段/ }).click()
  assert(await page.getByLabel('循环', { exact: true }).isDisabled())
  assert(!(await page.getByLabel('循环', { exact: true }).isChecked()))
  await click('开麦评分')
  assert.equal(await page.getByLabel('循环', { exact: true }).isChecked(), true)
  assert(await arm.isChecked())
  await click('开麦评分')
  assert(await arm.isChecked())
  await mic.start(440, { onset: 1500 })
  await page.keyboard.press('Escape')
  await mic.released()
  assert.equal(await readTake(page), '')
  assert(await arm.isChecked())
  assert.deepEqual(await recordedTapes(page), saved)
  // Count-in follows the written beat, while tempo remains quarter notes/minute.
  await click('开麦评分')
  for (const [beats, unit] of [
    [6, 8],
    [2, 2],
  ]) {
    await click('曲谱库')
    const name = '预备拍' + beats + '.musicxml'
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name,
      mimeType: 'application/xml',
      buffer: Buffer.from(
        `<score-partwise><part><measure><attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>${unit}</beat-type></time></attributes><note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>`,
      ),
    })
    await page.getByTitle(name, { exact: true }).waitFor()
    await page.getByLabel('跟谱速度').fill('120')
    await click('开麦评分')
    await mic.start(0)
    await page.clock.runFor(120)
    const status = page.locator('.judge .status')
    assert.match(await status.innerText(), new RegExp('预备 ' + beats + ' · 首音 A5'))
    const lit = page.locator('.count-in-bubble .lit')
    assert.equal(await lit.innerText(), String(beats))
    await page.clock.runFor((500 * 4) / unit)
    assert.match(await status.innerText(), new RegExp('预备 ' + (beats - 1) + ' · 首音 A5'))
    assert.equal(await lit.innerText(), String(beats - 1))
    await page.keyboard.press('Escape')
    await mic.released()
    assert.equal(await lit.count(), 0)
    await click('开麦评分')
  }
  // Exercise the live short-note detector through the actual grading controls.
  await click('曲谱库')
  const scale = Array.from(
    'CDEFGABC',
    (name, i) =>
      `<note><pitch><step>${name}</step><octave>${i === 7 ? 5 : 4}</octave></pitch><duration>1</duration></note>`,
  ).join('')
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '短音.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      `<score-partwise><part><measure><attributes><divisions>4</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>${scale}</measure></part></score-partwise>`,
    ),
  })
  await page.getByTitle('短音.musicxml', { exact: true }).waitFor()
  await page.getByLabel('跟谱速度').fill('180')
  await click('开麦评分')
  assert(!(await arm.isChecked()))
  await arm.check()
  const fast = async (notes) => {
    assert(await arm.isChecked())
    await mic.start(0, {
      onset: (2 * 60000) / 180,
      sequence: { notes: notes.map((n) => (n === null ? null : n + 12)), ms: 15000 / 180 },
    })
    const result = await mic.finish(1700)
    assert.match(await readTake(page), /点音符回听原声/)
    assert.deepEqual(await recordedTapes(page), saved)
    return result
  }
  assert.equal(await fast([60, 62, 64, 65, 67, 69, 71, 72]), '本段 100 分')
  assert.equal(await fast([60, null, 65, 66, 67, 69, 71, 72]), '本段 71 分')
  await click('演奏点评')
  assert.match(
    (await summary.innerText()).replace(/\s/g, ''),
    /音准5\/8起音7\/8时值7\/8漏音1个·多奏0次/,
  )
  await fits()
  await shot('judge-fast-notes')
  await click('关闭反馈')
  assert.equal(await fast([60, 62, 64, 65, 67, 69, 71, 72]), '本段 100 分')
  const count = (await notePlays()).length
  await noteButton(1).dblclick()
  // The first click starts playback immediately. The second selects the bar and stops it.
  assert.equal((await notePlays()).length, count + 1)
  assert.match(await readTake(page), /回放录音/)
  await noteButton(0).click()
  await noteButton(5).click()
  const clips = await notePlays()
  assert.equal(clips.length, count + 3)
  assert(clips.at(-1).seconds < 0.12 && Math.abs(clips.at(-1).hz - 880) < 24, JSON.stringify(clips))
  await click('收起评分')
  await noteButton(0).click()
  await page.clock.runFor(260)
  assert.equal((await notePlays()).length, clips.length)
  // A temporary scored take blocks ordinary recording. A follow pass must not
  // consume the explicit choice for the next scored attempt.
  await click('开麦评分')
  const beforeFollow = await mic.requests()
  await click('开始练习')
  await click('结束本轮')
  assert.equal(await mic.requests(), beforeFollow)
  await click('开麦评分')
  assert(await arm.isChecked())
  await click('放弃录音')
  await click('放弃录音并继续')

  // B-flat, 4/4. Hit the actual notehead, then the digit directly under it.
  // Keep the clock paused so a delayed handler cannot pass as instant playback.
  await click('开麦评分')
  const notes = [
    ['F', 2],
    ['D', 1],
    ['F', 1],
    ['B', 4],
  ].map(
    ([step, length]) =>
      `<note><pitch><step>${step}</step>${step === 'B' ? '<alter>-1</alter>' : ''}<octave>5</octave></pitch><duration>${length}</duration></note>`,
  )
  await load(
    `<score-partwise><part><measure number="1"><attributes><divisions>2</divisions><key><fifths>-2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes><direction><sound tempo="70"/></direction>${notes.join('')}</measure></part></score-partwise>`,
  )
  await page.getByTitle('校准.musicxml', { exact: true }).waitFor()
  await page.getByLabel('跟谱速度').fill('70')
  await click('开麦评分')
  assert(!(await arm.isChecked()))
  await arm.check()
  const eighth = 30000 / 70
  await mic.start(0, {
    onset: 8 * eighth,
    sequence: { notes: [69, 69, 71, 69, 72, 72, 72, 72], ms: eighth },
  })
  assert.match(await mic.finish(7300), /本段 \d+ 分/)
  const second = noteButton(1)
  assert.equal(await second.getAttribute('data-grade'), 'miss')
  assert.deepEqual(await page.locator('.paper .digit').allTextContents(), ['5', '3', '5', '1'])
  for (const glyph of [
    page.locator('.paper .vf-stavenote').nth(1).locator('.vf-notehead path').first(),
    second.locator('.digit'),
  ]) {
    const prior = (await notePlays()).length
    const box = await glyph.boundingBox()
    assert(box)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    assert.equal(await second.getAttribute('aria-current'), 'true')
    assert.match(await second.getAttribute('aria-label'), /正在回听本次演奏/)
    const played = await notePlays()
    assert.equal(played.length, prior + 1)
    // Replay the performed B4 (~494 Hz), not the printed D5 or the adjacent A4.
    const { hz, seconds } = played.at(-1)
    assert(
      Math.abs(hz - 494) < 20 && Math.abs(seconds - eighth / 1000) < 0.07,
      JSON.stringify({ hz, seconds }),
    )
  }
  await shot('judge-note-column')
  // A cancelled count-in keeps the previous full take, including the audio.
  const replayFull = async () => {
    await click('回放录音')
    const recorded = (await notePlays()).at(-1)
    await click('停止回放')
    return recorded
  }
  await page.keyboard.press('Escape')
  const original = await replayFull()
  assert(Math.abs(original.seconds - (8 * eighth) / 1000) < 0.001)
  // A denied microphone request must leave the previous recording playable.
  await page.evaluate(() => {
    const devices = navigator.mediaDevices
    const open = devices.getUserMedia
    devices.getUserMedia = async () => {
      devices.getUserMedia = open
      throw new DOMException('blocked', 'NotAllowedError')
    }
  })
  await click('开始评分')
  await page
    .locator('.judge')
    .getByText(/麦克风未获授权/)
    .waitFor()
  assert.match(await readTake(page), /上次录音/)
  assert.deepEqual(await replayFull(), original)
  await mic.start(220, { onset: 8 * eighth })
  await page.clock.runFor(400)
  assert.match(await page.locator('.judge .status').innerText(), /预备/)
  await page.keyboard.press('Escape')
  await mic.released()
  assert.deepEqual(await replayFull(), original)
  assert.deepEqual(await recordedTapes(page), saved)
  // Completing the retry replaces the audio without modifying any saved take.
  await mic.start(220, { onset: 8 * eighth })
  await mic.finish(7300)
  const replacement = await replayFull()
  assert.equal(replacement.seconds, original.seconds)
  assert(Math.abs(replacement.hz - 220) < 3, JSON.stringify(replacement))
  assert.doesNotMatch(await readTake(page), /上次录音/)
  // An assessment without recording cannot play stale audio for a note.
  await arm.uncheck()
  await mic.start(440, { onset: 8 * eighth })
  await mic.finish(7300)
  assert.match(await readTake(page), /上次录音/)
  const playsBefore = (await notePlays()).length
  await second.click()
  assert.equal((await notePlays()).length, playsBefore)
  assert.match(await page.locator('.practice-area .pick-hint').innerText(), /本遍没有可回听的录音/)
  await click('关闭回听提示')
  await click('演奏点评')
  assert.equal(await feedbackAction('回放录音').count(), 0)
  await click('关闭反馈')
  assert.deepEqual(await replayFull(), replacement)
  assert.deepEqual(await recordedTapes(page), saved)
  await click('放弃录音')
  await click('放弃录音并继续')
  assert.deepEqual(await recordedTapes(page), saved)
  await mic.restore()
  await page.reload()
}
