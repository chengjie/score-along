import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { installScoreInput } from './score-test-input.mjs'

// Use isolated single-hole probes. Each row of octave dots is checked
// separately from the sounding MIDI pitches and the staff engraving.
export async function harmonicaNotationSmoke(page, click, shot) {
  const paper = page.locator('.composition-paper')
  const notes = () =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('studio.composition.v1.'))
      return JSON.parse(localStorage.getItem(key)).music.notes
    })
  const harp = [-1, -1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0]
  const midi = [48, 50, 60, 62, 72, 74, 60, 60, 61, 63, 60, 60, 62]
  async function figures(root, octaves) {
    const digits = root.locator('button[data-note] .numbered .degree')
    await digits.nth(octaves.length - 1).waitFor({ state: 'attached' })
    const result = await digits.evaluateAll((items) =>
      items.map((el) => ({
        digit: el.querySelector('.digit').innerText,
        dots: el.querySelectorAll('.high i').length - el.querySelectorAll('.low i').length,
      })),
    )
    assert.deepEqual(
      result.map((d) => d.dots),
      octaves,
    )
    assert.equal(result.map((d) => d.digit).join(''), '1212121112112')
    const label = await root.locator('button[data-note="2"]').getAttribute('aria-label')
    assert.match(label, /C4，简谱 1/)
  }
  const staff = async () => {
    const heads = paper.locator('.vf-notehead')
    await heads.nth(midi.length - 1).waitFor({ state: 'attached' })
    return heads.evaluateAll((items) =>
      items.map((el) => el.getBoundingClientRect().y - el.closest('svg').getBoundingClientRect().y),
    )
  }

  await click('新建曲谱')
  await click('口琴')
  await click('写入')
  for (const hole of [1, 5, 9]) {
    await click(hole + ' 孔吹')
    await click(hole + ' 孔吸')
  }
  // Fourth-hole blow and fourth-hole draw with slide both duplicate fifth-hole blow.
  await click('4 孔吹')
  await click('按下推键')
  await click('4 孔吸')
  await click('5 孔吹')
  await click('5 孔吸')
  await click('松开推键')
  await paper.focus()
  await page.keyboard.press('1')
  assert.equal((await notes())[10].midi, 60)
  await click('输入简谱')
  await page.getByLabel('数字简谱').fill('1 2')
  await click('确认插入')
  const original = await notes()
  assert.deepEqual(
    original.map((n) => n.midi),
    midi,
  )
  await figures(paper, harp)
  const before = await staff()
  await shot('harmonica-notation-1220')
  await click('钢琴')
  await figures(paper, harp)
  assert.deepEqual(await notes(), original)
  assert.deepEqual(await staff(), before)
  await click('口琴')
  await page.setViewportSize({ width: 940, height: 660 })
  await figures(paper, harp)
  await shot('harmonica-notation-940')

  // A written D6 would have to sound as D7, above the default top C7.
  await click('更多操作')
  await click('整曲移调')
  await page.getByLabel('移调半音').fill('12')
  assert.match(
    await page.locator('dialog.phrase-dialog [role="status"]').innerText(),
    /谱面 C4 – D6 · 实奏 C5 – D7 · 口琴有 1 个音超出当前键区/,
  )
  await click('取消')

  await click('更多操作')
  await click('导出与打印')
  await figures(page.locator('.output-preview'), harp)
  const download = page.waitForEvent('download')
  await click('导出 MusicXML')
  const xml = await readFile(await (await download).path(), 'utf8')
  assert.doesNotMatch(xml, /name="score-along-tonic-octave">5</)
  assert.doesNotMatch(xml, /<transpose>/)
  assert.deepEqual(
    [...xml.matchAll(/<octave>(\d+)<\/octave>/g)].map((m) => Number(m[1])),
    [3, 3, 4, 4, 5, 5, 4, 4, 4, 4, 4, 4, 4],
  )
  await page.evaluate(() => {
    window.print = () => {
      window.printOctaves = [...document.querySelectorAll('.paperPrint .numbered .degree')].map((el) =>
        Number(el.dataset.octave),
      )
    }
  })
  await click('打印谱面')
  await page.waitForFunction(() => window.printOctaves)
  assert.deepEqual(await page.evaluate(() => window.printOctaves), harp)
  await click('关闭')

  await paper.locator('button[data-note="2"]').click()
  assert.match(await page.locator('.piano-head > span').innerText(), /5 孔 · 吹气.*实奏 C5/)
  await click('练习')
  const files = page.locator('dialog.composition-files[open]')
  assert.equal(await files.getByLabel('创作练习对象').inputValue(), 'harmonica')
  await files.getByRole('button', { name: '练习', exact: true }).click()
  const reader = page.locator('.score.on-stand .reader')
  const instrument = page.getByLabel('跟谱对象', { exact: true })
  await figures(reader, harp)
  const mini = page.locator('.stand .mini-harmonica[role="img"]')
  const guide = (i) => reader.locator('button[data-note="' + i + '"] .harmonica-guide')
  for (const [i, expected] of [
    [0, '1孔吹'],
    [2, '5孔吹'],
    [3, '5孔吸'],
    [9, '5孔吸推'],
  ]) {
    assert.equal((await guide(i).innerText()).replace(/\s/g, ''), expected)
    await reader.locator('button[data-note="' + i + '"]').click()
    assert.deepEqual(
      await mini.locator('.active').evaluate(({ dataset: d }) => [d.hole, d.draw, d.slide]),
      [expected.split('孔')[0], String(expected.includes('吸')), String(expected.includes('推'))],
    )
  }
  assert.match(await mini.getAttribute('aria-label'), /5 孔 · 吸气 · 按下推键/)
  assert.match(await reader.locator('[data-note="9"]').getAttribute('title'), /5 孔 · 吸气 · 按下推键/)
  await reader.locator('button[data-note="2"]').click()
  const sounding = () => page.locator('.cursor .note-detail b').innerText()
  assert.equal(await sounding(), 'C5')
  await instrument.selectOption('piano')
  await page.getByRole('checkbox', { name: '简谱', exact: true }).check()
  await figures(reader, harp)
  assert.equal(await reader.locator('.harmonica-guide').count(), 0)
  assert.equal(await sounding(), 'C4')
  await instrument.selectOption('harmonica')
  await figures(reader, harp)
  assert(await guide(2).isVisible())
  assert.equal(await sounding(), 'C5')
  await click('编辑曲谱')
  const editor = page.getByRole('region', { name: '曲谱编辑器' })
  await figures(editor, harp)
  assert.equal(await editor.locator('.revision-pitch').innerText(), 'C4')
  await click('音级 2')
  assert.equal(await editor.locator('.revision-pitch').innerText(), 'D4')
  await click('撤销')
  await editor.locator('button[data-note="0"]').click()
  await click('音级 2')
  assert.equal(await editor.locator('.revision-pitch').innerText(), 'D3')
  await click('撤销')
  await click('返回练习')
  await page.setViewportSize({ width: 1220, height: 806 })
  await page.keyboard.press('Meta+1')
  await click('全部曲谱')
  for (const filter of ['口琴', '钢琴']) {
    await page.getByLabel('曲库乐器').selectOption(filter)
    await click('快速预览 · 我的练习谱')
    await figures(page.locator('.quick-look-paper'), harp)
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(await notes(), original)

  // Importing our own export must preserve both the written octaves and the dots.
  await click('新建曲谱')
  const load = async (source) => {
    await click('更多操作')
    await click('导入曲谱')
    await page.getByLabel('导入曲谱文件').setInputFiles({
      name: '八度校验.musicxml',
      mimeType: 'application/xml',
      buffer: Buffer.from(source),
    })
    await click('导入为新草稿')
    await page.locator('dialog.phrase-dialog').waitFor({ state: 'hidden' })
  }
  await load(xml)
  await figures(paper, harp)
  await click('口琴')
  await figures(paper, harp)

  // Earlier harmonica exports stored sounding pitches with an explicit C5 baseline.
  const legacy = xml
    .replace(
      '<part-list>',
      '<identification><miscellaneous><miscellaneous-field name="score-along-tonic-octave">5</miscellaneous-field></miscellaneous></identification><part-list>',
    )
    .replace(/<octave>(\d+)<\/octave>/g, (_, n) => '<octave>' + (Number(n) + 1) + '</octave>')
  await load(legacy)
  await figures(paper, harp)
  await click('钢琴')
  await figures(paper, harp)
  await click('口琴')
  await paper.locator('button[data-note="2"]').click()
  assert.match(await page.locator('.piano-head > span').innerText(), /5 孔 · 吹气.*实奏 C5/)

  // A regular unmarked score must still show middle C after changing instruments.
  await load(
    '<score-partwise><part><measure number="1"><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>',
  )
  const first = paper.locator('button[data-note="0"]')
  const firstPitch = () => first.getAttribute('aria-label')
  const head = paper.locator('.vf-notehead').first()
  const height = () =>
    head.evaluate((el) => el.getBoundingClientRect().y - el.closest('svg').getBoundingClientRect().y)
  await click('钢琴')
  await first.click()
  const y = await height()
  assert.match(await firstPitch(), /C4，简谱 1/)
  await click('口琴')
  assert.match(await firstPitch(), /C4，简谱 1/)
  assert.equal(await height(), y)
  assert.equal(await first.locator('.low i,.high i').count(), 0)
  assert.match(await page.locator('.piano-head > span').innerText(), /5 孔 · 吹气.*实奏 C5/)
  const chosen = page.locator('.composition-harmonica .picked')
  assert.equal(await chosen.getAttribute('aria-label'), '5 孔吹')
  await shot('harmonica-preserve-written-c4')
  await click('4 孔吹')
  assert.equal(await chosen.getAttribute('aria-label'), '4 孔吹')
  assert.match(await firstPitch(), /C4，简谱 1/)
  await click('5 孔吸')
  await click('替换此音')
  assert.match(await firstPitch(), /D4，简谱 2/)
  await click('1 孔吹')
  await click('替换此音')
  assert.match(await firstPitch(), /C3，简谱 低1个八度 1/)
  await click('5 孔吹')
  await click('替换此音')
  await click('钢琴')
  assert.match(await firstPitch(), /C4，简谱 1/)
  assert.equal(await height(), y)
  await performanceKeySmoke(page, click, shot)
}

async function performanceKeySmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const mode = field('口琴演奏调性')
  const shift = field('口琴移调半音')
  const note = (i) => page.locator('.reader button[data-note="' + i + '"]')
  const mini = page.locator('.stand .mini-harmonica .active')
  // An ascending B-flat triad isolates the tonic, third, fifth and upper tonic.
  const pitches = ['B4', 'D5', 'F5', 'B5'].map(
    ([step, octave]) =>
      '<note><pitch><step>' +
      step +
      '</step>' +
      (step === 'B' ? '<alter>-1</alter>' : '') +
      '<octave>' +
      octave +
      '</octave></pitch><duration>1</duration></note>',
  )
  await page.keyboard.press('Meta+1')
  await field('选择 MusicXML').setInputFiles({
    name: '降B调音级校准.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure><attributes><divisions>1</divisions>' +
        '<key><fifths>-2</fifths></key></attributes>' +
        pitches.join('') +
        '</measure></part></score-partwise>',
    ),
  })
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await field('跟谱对象').selectOption('harmonica')
  await field('五线谱').check()
  await field('简谱').check()
  assert.equal(await mode.inputValue(), 'c')
  const written = ['B♭4，简谱 1', 'D5，简谱 3', 'F5，简谱 5', 'B♭5，简谱 高1个八度 1']
  async function checkPositions(expected) {
    for (const [i, tab] of expected.entries()) {
      assert((await note(i).getAttribute('aria-label')).includes(written[i]))
      assert.equal((await note(i).locator('.harmonica-guide').innerText()).replace(/\s/g, ''), tab)
      await note(i).click()
      assert.deepEqual(await mini.evaluate(({ dataset: d }) => [d.hole, d.draw, d.slide]), [
        tab.split('孔')[0],
        String(tab.includes('吸')),
        String(tab.includes('推')),
      ])
    }
    await note(0).click()
  }
  // Inspect the first scheduled buffer, including pitch correction for
  // unrecorded semitones. The preview has no metronome or microphone.
  const samples = JSON.parse(await readFile(new URL('../src/sampleIndex.json', import.meta.url)))
  async function demo(midi) {
    await page.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start
      window.harpAttack = undefined
      AudioBufferSourceNode.prototype.start = function (...args) {
        AudioBufferSourceNode.prototype.start = start
        window.harpAttack = [Math.round(this.loopStart * 44100), this.playbackRate.value]
        return start.apply(this, args)
      }
    })
    await click('试听选段示范')
    await page.waitForFunction(() => window.harpAttack)
    const [loop, rate] = await page.evaluate(() => window.harpAttack)
    await click('停止示范')
    const sample = samples.find(
      (s) => s.instrument === 'harmonica' && s.layer === 'normal' && s.loop === loop,
    )
    assert(sample && Math.abs(sample.hz * rate - 440 * 2 ** ((midi - 69) / 12)) < 0.01)
  }
  await checkPositions(['5孔吹', '6孔吹', '7孔吹', '8孔吹'])
  await shot('harmonica-performance-c')
  await demo(72)
  await mode.selectOption('original')
  await checkPositions(['7孔吸推', '9孔吸', '10孔吸', '11孔吸推'])
  await demo(82)
  await page.setViewportSize({ width: 940, height: 660 })
  await mode.selectOption('custom')
  await shift.fill('-6')
  await shift.blur()
  for (const invalid of ['-25', '25', '0.5', '']) {
    await shift.fill(invalid)
    await shift.blur()
    assert.equal(await shift.inputValue(), '-6')
  }
  await checkPositions(['6孔吹'])
  assert.equal(await page.locator('.cursor .note-detail b').innerText(), 'E5')
  assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await shot('harmonica-performance-custom-940')
  await demo(76)

  // Isolate the tonic for grading. The same microphone input must fail
  // after restoring C mode, where the new target is two whole tones lower.
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('选段与书签')
  await field('选段终点').selectOption('0')
  await click('返回跟谱控制')
  await click('节拍器设置')
  await field('预备拍').selectOption('off')
  await click('关闭节拍设置')
  await field('跟谱速度').fill('120')
  await click('开麦评分')
  const mic = await installScoreInput(page)
  await mic.start(659.255)
  assert(await mode.isDisabled())
  assert(await shift.isDisabled())
  assert.equal(await mic.finish(1600), '本段 100 分')
  await mode.selectOption('c')
  await mic.start(659.255)
  assert.equal(await mic.finish(1600), '本段 35 分')
  await mic.start(523.251)
  assert.equal(await mic.finish(1600), '本段 100 分')
  await mode.selectOption('original')
  await mic.start(932.328)
  assert.equal(await mic.finish(1600), '本段 100 分')
  await mic.restore()
  await click('开麦评分')
  await field('跟谱对象').selectOption('piano')
  assert.equal(await mode.count(), 0)
  assert.equal(await page.locator('.cursor .note-detail b').innerText(), 'B♭4')
}
