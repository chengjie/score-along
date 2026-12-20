import assert from 'node:assert/strict'

export async function encyclopediaSmoke(page, click, shot) {
  const book = page.locator('.encyclopedia')
  const query = page.getByLabel('搜索乐理百科')
  const target = page.getByLabel('查看音名')
  const tonic = page.getByLabel('首调主音')
  async function layout(name) {
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.doesNotMatch(await book.innerText(), /答题|解锁|计划|任务|试用|复习|成绩|记录/)
    await shot('encyclopedia-' + name)
  }

  await click('乐理百科')
  await book.locator('.vf-stem path').waitFor({ state: 'attached' })
  await layout('note')
  await tonic.selectOption('8')
  await target.selectOption('61')
  assert.equal(await target.locator('option:checked').innerText(), 'D♭4')
  assert.equal(await book.locator('.digit').innerText(), '4')
  assert.equal(await book.locator('.low i').count(), 1)
  for (const view of ['钢琴', '吉他', '口琴']) {
    await click(view)
    assert.equal(await target.inputValue(), '61')
  }
  await page.setViewportSize({ width: 940, height: 660 })
  await click('口琴技巧')
  await book.getByText('推键与半音', { exact: true }).waitFor()
  await layout('harmonica-small')
  await query.fill('附点')
  assert.match(await book.locator('h3').first().innerText(), /附点/)
  await query.fill('不存在的词条')
  await book.getByText(/没有找到对应的词条/).waitFor()
  await click('清除检索')
  await click('切换浅色')
  await click('演奏记号')
  await layout('marks-light')
  await query.fill('♮')
  assert.match(await book.locator('h3').first().innerText(), /还原号/)
  await query.press('Escape')
  await click('音符对照')
  assert.equal(await target.inputValue(), '61')
  await layout('note-small')
  await click('在虚拟乐器中打开')
  await page.locator('.harp').waitFor()
  assert.equal(await page.locator('.reading strong').innerText(), 'C♯4')
  await click('切换深色')
  await click('我的曲谱')
  // One isolated note. No song playback or microphone access.
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '音符对照.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure number="7"><attributes><divisions>2</divisions><key><fifths>-1</fifths></key><time><beats>6</beats><beat-type>8</beat-type></time></attributes><note><pitch><step>B</step><alter>-1</alter><octave>4</octave></pitch><duration>3</duration></note></measure></part></score-partwise>',
    ),
  })
  await click('选段与书签')
  await click('查这个音')
  await book.locator('.vf-stem path').waitFor({ state: 'attached' })
  assert.equal(await target.inputValue(), '70')
  assert.equal(await tonic.inputValue(), '5')
  assert.match(await book.innerText(), /6\/8 拍 · 附点四分音符 · 按八分音符计 3 拍/)
  assert.match(await book.innerText(), /Si♭/)
  assert.equal(await book.locator('.digit').innerText(), '4')
  assert.equal(await book.locator('.augment i').count(), 1)
  await layout('from-score')
  await click('查附点')
  assert.match(await book.locator('h3').first().innerText(), /附点/)
  await click('返回音符对照')
  assert.equal(await target.inputValue(), '70')
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('节奏')
  await layout('rhythm')
}
