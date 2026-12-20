import { zipSync, strToU8 } from 'fflate'
import assert from 'node:assert/strict'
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
  await page.getByLabel('跟谱速度').fill('200')
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      await ctx.resume()
      const dest = ctx.createMediaStreamDestination()
      const osc = ctx.createOscillator()
      osc.frequency.value = 440
      osc.connect(dest)
      // First pass starts before the only attack, during a written rest.
      // On the second, match the four-count lead-in plus one beat of rest.
      osc.start(ctx.currentTime + (window.judgeTrack ? 1.5 : 0.9))
      window.judgeTrack = dest.stream.getAudioTracks()[0]
      return dest.stream
    }
  })
  await click('开麦评分')
  await click('开始评分')
  await page.getByText('待核对').waitFor({ timeout: 6000 })
  assert.equal(await page.evaluate(() => window.judgeTrack.readyState), 'ended')
  assert.equal(await page.locator('.paper .issue').count(), 0)
  await click('演奏点评')
  const dialog = page.getByRole('dialog', { name: '本次反馈' })
  assert.match(await dialog.locator('.commentary').innerText(), /匹配到 0 个/)
  assert.equal(await dialog.locator('.mistakes').count(), 0)
  await shot('judge-small')
  await click('关闭反馈')
  await click('开始评分')
  await page.getByRole('button', { name: '停止评分' }).waitFor()
  await page.getByRole('button', { name: '开始评分' }).waitFor({ timeout: 6000 })
  await page.getByText(/本段 .* 分/).waitFor()
  assert.equal(await page.getByText(/较上次/).count(), 0)
  await page.setViewportSize({ width: 1220, height: 806 })
  assert(await page.locator('.paper .issue').count())
  await shot('judge')
  await click('演奏点评')
  assert.match(await dialog.locator('.commentary').innerText(), /第 1 小节第 2 拍/)
  await click('回到谱面定位')
  assert.equal(await page.locator('.paper [aria-current=true]').getAttribute('data-note'), '1')
  await page.getByRole('button', { name: /重练薄弱段/ }).click()
  assert.equal(await page.getByLabel('循环', { exact: true }).count(), 0)
  await click('开麦评分')
  assert.equal(await page.getByLabel('循环', { exact: true }).isChecked(), true)
  await click('开麦评分')
  await click('开始评分')
  await page.getByRole('button', { name: '停止评分' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => window.judgeTrack.readyState), 'ended')
  await page.reload()
}
