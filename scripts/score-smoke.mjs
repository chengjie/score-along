import { zipSync, strToU8 } from 'fflate'
import assert from 'node:assert/strict'
import { installScoreInput, recordedTapes } from './score-test-input.mjs'
export async function scoreSmoke(page, click, shot) {
  const load = async (xml) => {
    if (await page.locator('.score.on-stand').count()) await click('练习工具')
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
  await page.locator('.paper [data-note]').nth(2).click()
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
  await page.getByText(/暂不支持多声部/).waitFor()
  assert.equal(await page.locator('.paper [data-note]').count(), 3)
  await load(data.replaceAll('<octave>4', '<octave>2'))
  await click('练习工具')
  await page.getByText(/个音超出口琴/).waitFor()
  await click('返回跟谱控制')
  await shot('score-small')
  const pickup = data
    .replace('<measure>', '<measure number="0">')
    .replace('<measure>', '<measure number="11">')
    .replaceAll('<step>D</step><alter>-1', '<step>C</step><alter>1')
  await load(pickup)
  await page
    .locator('.cursor')
    .getByText(/第 0 小节/)
    .waitFor()
  await page.locator('.paper [data-note]').last().click()
  assert.match(await page.locator('.cursor').innerText(), /第 11 小节/)
  assert.match(await page.locator('.cursor').innerText(), /C♯4/)
  await page.getByLabel('循环', { exact: true }).uncheck()
  await click('开始练习')
  await page.locator('.beat-label[data-phase="lead"]').waitFor()
  await page.getByRole('button', { name: '开始练习' }).waitFor({ timeout: 8000 })
  assert.match(await page.locator('.cursor').innerText(), /第 1 拍/)
  await load(
    data
      .replaceAll('<step>D</step><alter>-1', '<step>C</step><alter>0')
      .replaceAll('<octave>4', '<octave>5'),
  )
  await page.locator('.paper [data-note]').nth(1).click()
  await click('选段与书签')
  const info = await page.locator('.inspected').innerText()
  assert.match(info, /C5/)
  assert.doesNotMatch(info, /孔|吹|吸|推键|指法/)
  await click('返回跟谱控制')
  await click('练习工具')
  const zip = zipSync({
    'META-INF/container.xml': strToU8(
      '<container><rootfiles><rootfile full-path="part.xml"/></rootfiles></container>',
    ),
    'part.xml': strToU8(data),
  })
  await page
    .getByLabel('选择 MusicXML')
    .setInputFiles({ name: '压缩练习.mxl', mimeType: 'application/zip', buffer: Buffer.from(zip) })
  await page.getByText('压缩练习.mxl', { exact: true }).waitFor()
  await click('练习工具')
  await page.getByLabel('曲谱分类').fill('测试组')
  await click('☆ 收藏')
  await click('★ 已收藏')
  await click('☆ 收藏')
  await click('返回跟谱控制')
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
  assert.equal(await page.getByLabel('口琴孔谱').count(), 0)
  await shot('notation-small')
  await click('多行看谱')
  await click('练习工具')
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '跨节.mid',
    mimeType: 'audio/midi',
    buffer: Buffer.from([
      77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 9, 96, 144, 60, 90,
      131, 0, 128, 60, 0,
    ]),
  })
  await page.getByText('跨节.mid', { exact: true }).waitFor()
  assert.equal(await page.locator('.paper [data-note]').count(), 3)
  await click('保存曲谱')
  await page.locator('.preview-notice').waitFor({ state: 'hidden' })
  await page.getByLabel('跟谱速度').fill('200')
  const mic = await installScoreInput(page)
  const arm = page.getByLabel('录下本次练习', { exact: true })
  const take = page.locator('.practice-area > .take-controls')
  const fits = async () => {
    const overflow = await page
      .locator('.practice-area, .transport, .judge, .take-controls, .judge-dialog[open]')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 2).map((el) => el.className),
      )
    assert.deepEqual(overflow, [])
  }
  await click('开麦评分')
  assert(!(await arm.isChecked()))
  // At 200 BPM the four-beat count-in lasts 1200 ms. First attack early,
  // then exactly on the note after the written one-beat rest.
  await mic.start(440, { onset: 900 })
  assert.equal(await mic.finish(3000), '待核对')
  assert.equal(await mic.requests(), 1)
  assert.equal(await take.count(), 0)
  assert.equal(await page.locator('.paper .issue').count(), 0)
  await click('演奏点评')
  const dialog = page.getByRole('dialog', { name: '本次反馈' })
  const feedbackAction = (name) => dialog.getByRole('button', { name, exact: true })
  assert.equal(await feedbackAction('回放录音').count(), 0)
  assert.equal(await dialog.locator('.breakdown').count(), 0)
  assert.match(await dialog.locator('.commentary').innerText(), /匹配到 0 个/)
  assert.equal(await dialog.locator('.mistakes').count(), 0)
  await shot('judge-small')
  await click('关闭反馈')
  await arm.check()
  assert.equal(await mic.requests(), 1)
  await mic.start(440, { onset: 1500 })
  await page.clock.runFor(800)
  const level = page.getByRole('meter', { name: '麦克风电平' })
  assert.equal(await level.getAttribute('aria-valuenow'), '-100')
  assert.match(await page.locator('.judge .status').innerText(), /预备 2 · 先休止/)
  await fits()
  await page.clock.runFor(1100)
  assert(Number(await level.getAttribute('aria-valuenow')) > -30)
  assert.match(await page.locator('.judge .status').innerText(), /目标 C4 · 听到 A4 · 偏高/)
  await shot('judge-live')
  assert.equal(await mic.finish(1100), '本段 35 分')
  assert.equal(await level.count(), 0)
  assert.equal(await mic.requests(), 2, 'scoring and recording must share one stream')
  assert.match(await take.innerText(), /临时录音.*1\.5 秒/)
  await fits()
  await shot('judge-take-compact')
  await click('演奏点评')
  await fits()
  const summary = dialog.getByRole('group', { name: '分项达标音数' })
  const marks = (await summary.innerText()).replace(/\s/g, '')
  assert.match(marks, /音准0\/1起音1\/1时值1\/1漏音0个·多奏0次/)
  assert.match(await dialog.locator('.mistakes').innerText(), /C4 → A4 · 错音/)
  assert.match(await dialog.locator('.mistakes').innerText(), /实奏 .* 秒 \/ 应奏 1\.2 秒/)
  await shot('judge-take-report')
  await feedbackAction('回放录音').click()
  await feedbackAction('停止回放').waitFor()
  await click('关闭反馈')
  assert(await take.getByRole('button', { name: '回放录音', exact: true }).isVisible())
  assert.deepEqual(await recordedTapes(page), [])
  assert.equal(await page.getByText(/较上次/).count(), 0)
  await page.setViewportSize({ width: 1220, height: 806 })
  assert(await page.locator('.paper .issue').count())
  await shot('judge')
  await click('演奏点评')
  assert.match(await dialog.locator('.commentary').innerText(), /第 1 小节第 2 拍/)
  await feedbackAction('保存到录音库').click()
  await take.getByText(/已保存到录音库/).waitFor()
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
  await click('收起录音')
  await page.getByRole('button', { name: /重练薄弱段/ }).click()
  assert.equal(await page.getByLabel('循环', { exact: true }).count(), 0)
  await click('开麦评分')
  assert.equal(await page.getByLabel('循环', { exact: true }).isChecked(), true)
  await arm.check()
  await click('开麦评分')
  assert(await arm.isChecked())
  await mic.start(440, { onset: 1500 })
  await page.keyboard.press('Escape')
  await mic.released()
  assert.equal(await take.count(), 0)
  assert.deepEqual(await recordedTapes(page), saved)
  // Count-in follows the written beat, while tempo remains quarter notes/minute.
  await click('开麦评分')
  for (const [beats, unit] of [
    [6, 8],
    [2, 2],
  ]) {
    await click('练习工具')
    const name = '预备拍' + beats + '.musicxml'
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name,
      mimeType: 'application/xml',
      buffer: Buffer.from(
        `<score-partwise><part><measure><attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>${unit}</beat-type></time></attributes><note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>`,
      ),
    })
    await page.getByText(name, { exact: true }).waitFor()
    await page.getByLabel('跟谱速度').fill('120')
    await click('开麦评分')
    await mic.start(0)
    await page.clock.runFor(120)
    const status = page.locator('.judge .status')
    assert.match(await status.innerText(), new RegExp('预备 ' + beats + ' · 首音 A4'))
    await page.clock.runFor((500 * 4) / unit)
    assert.match(await status.innerText(), new RegExp('预备 ' + (beats - 1) + ' · 首音 A4'))
    await page.keyboard.press('Escape')
    await mic.released()
    await click('开麦评分')
  }
  // Exercise the live short-note detector through the actual grading controls.
  await click('练习工具')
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
  await page.getByText('短音.musicxml', { exact: true }).waitFor()
  await page.getByLabel('跟谱速度').fill('180')
  await click('开麦评分')
  const fast = async (notes) => {
    await mic.start(0, { onset: (2 * 60000) / 180, sequence: { notes, ms: 15000 / 180 } })
    return mic.finish(1700)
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
  await mic.restore()
  await page.reload()
}
