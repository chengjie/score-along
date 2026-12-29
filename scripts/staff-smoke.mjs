import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Silent layout probes. Use one staff position throughout the accidental
// check so changes in the rendered paths can only be due to notation.
async function staffModes(page, click, shot) {
  const input = page.getByLabel('选择 MusicXML')
  const load = async (name, measures) => {
    await input.setInputFiles({
      name: name + '.xml',
      mimeType: 'application/xml',
      buffer: Buffer.from('<score-partwise><part>' + measures + '</part></score-partwise>'),
    })
    await page.getByRole('checkbox', { name: '五线谱', exact: true }).check()
    await page.locator('.paper-scroll .vf-stavenote').first().waitFor()
  }
  const align = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const paper = page.locator('.paper-scroll')
  const onePitch = (alter) =>
    '<pitch><step>F</step><alter>' + alter + '</alter><octave>4</octave></pitch>'
  const ratio =
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
  const head = '<measure><attributes><divisions>3</divisions><key><fifths>1</fifths></key></attributes>'
  const groups = Array.from(
    { length: 12 },
    (_, i) =>
      '<note>' +
      onePitch(Math.floor(i / 3) % 2) +
      '<duration>1</duration>' +
      (i === 11 ? '<tie type="start"/>' : '') +
      ratio +
      (i === 0 ? '<notations><slur type="start"/></notations>' : '') +
      '</note>',
  ).join('')
  const tail =
    '</measure><measure><attributes><key><fifths>0</fifths></key></attributes>' +
    '<note>' +
    onePitch(1) +
    '<duration>6</duration><tie type="stop"/></note>' +
    '<note>' +
    onePitch(1) +
    '<duration>6</duration><notations><slur type="stop"/></notations></note></measure>'
  await load('临时记号与三连音', head + groups + tail)
  // Keep the bar split across systems even at the tighter two-layer spacing.
  for (let n = 0; n < 5; n++) await click('放大谱面')
  await align()
  const expected = [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1]
  async function check(view, marks, triples, slurs) {
    await align()
    const paths = await view
      .locator('.vf-stavenote')
      .evaluateAll((notes) => notes.map((n) => n.querySelectorAll('.vf-notehead path').length - 1))
    assert.deepEqual(paths, marks, 'accidentals survive row, page, and mode changes')
    assert.equal(await view.locator('.vf-tuplet').count(), triples)
    assert.equal(await view.locator('.vf-beam').count(), triples)
    assert.equal(await view.locator('.vf-slur').count(), slurs)
    assert.equal(await view.locator('.vf-number-slur path').count(), slurs)
    assert.equal(
      await view.locator('.vf-number-tie path').count(),
      await view.locator('.vf-stavetie').count(),
    )
  }
  const rows = await paper.locator('.vf-system').count()
  assert(rows >= 3)
  await check(paper, expected, 4, rows)
  assert.equal(await paper.locator('.vf-stavetie').count(), 2)
  assert.equal(await paper.locator('.vf-keysignature path').count(), rows)
  await shot('staff-cross-row')
  await click('恢复谱面大小')
  await click('单行滚动')
  const single = page.locator('.single-reader .paper')
  await single.locator('.vf-stavenote').first().waitFor()
  await check(single, expected, 4, 1)
  assert.equal(await single.locator('.vf-stavetie').count(), 1)
  await click('自动翻页')
  await check(single, expected.slice(0, 12), 4, 2)
  assert.equal(await single.locator('.vf-stavetie').count(), 1)
  assert(
    await single.evaluate((el) => {
      const reader = el.closest('.single-reader').getBoundingClientRect()
      return [...el.querySelectorAll('.numbered,.harmonica-guide')].every(
        (n) => n.getBoundingClientRect().bottom <= reader.bottom + 1,
      )
    }),
    'the extra arc lanes fit on the first page',
  )
  await shot('staff-pages')
  await click('下一页')
  await check(single, expected.slice(12), 0, 1)
  assert.equal(await single.locator('.vf-stavetie').count(), 1)
  assert.equal(await single.locator('.vf-keysignature path').count(), 1)
  await click('多行看谱')
  await click('曲谱库')
  const clefs = [
    ['G', 2],
    ['F', 4],
    ['C', 3],
    ['C', 4],
  ]
  const samePitch = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>'
  await load(
    '谱号与音位',
    clefs
      .map(
        ([sign, line]) =>
          '<measure><attributes><divisions>1</divisions><clef><sign>' +
          sign +
          '</sign><line>' +
          line +
          '</line></clef></attributes>' +
          samePitch +
          '</measure>',
      )
      .join(''),
  )
  await paper.locator('.vf-stave').nth(3).waitFor()
  const lines = await paper.evaluate((el) => {
    const heads = el.querySelectorAll('.vf-notehead path')
    return Array.from(el.querySelectorAll('.vf-stave'), (staff, i) => {
      const box = staff.getBoundingClientRect()
      const note = heads[i].getBoundingClientRect()
      return 1 + ((box.bottom - note.top - note.height / 2) * 4) / box.height
    })
  })
  assert(
    lines.every((line, i) => Math.abs(line - [0, 6, 3, 4][i]) < 0.06),
    String(lines),
  )
  await shot('staff-four-clefs')
  await click('单行滚动')
  await single.locator('.vf-stave').nth(3).waitFor()
  for (const [width, height] of [
    [1220, 806],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await align()
    const fits = await single.evaluate((el) => {
      const frame = el.getBoundingClientRect()
      const notes = [...el.querySelectorAll('[data-note]')]
      return (
        el.scrollWidth === el.clientWidth &&
        notes.length === 4 &&
        notes.every((note) => {
          const box = note.getBoundingClientRect()
          return box.left >= frame.left && box.right <= frame.right
        })
      )
    })
    assert(fits, 'four sparse measures fit on a single screen at ' + width)
    const toolbar = page.locator('.single-reader .notation')
    assert(await toolbar.evaluate((el) => el.scrollWidth <= el.clientWidth && el.clientHeight === 32))
    await shot('staff-single-' + width)
  }
  await click('多行看谱')
  await click('曲谱库')
  // Unbroken runs still need horizontal space. Keep the last note reachable.
  const dense =
    '<measure><attributes><divisions>2</divisions></attributes>' +
    samePitch.replace('<duration>4', '<duration>1').repeat(8) +
    '</measure>'
  await load('密集小节', dense.repeat(4))
  await click('单行滚动')
  const last = single.locator('[data-note="31"]')
  await last.waitFor()
  await align()
  assert(await single.evaluate((el) => el.scrollWidth > el.clientWidth))
  await last.click()
  assert.equal(await last.getAttribute('aria-current'), 'true')
  assert(await single.evaluate((el) => el.scrollLeft > 0))
  await click('多行看谱')
  await click('曲谱库')
  const chord = (kind) => {
    const end = '<duration>4</duration><tie type="' + kind + '"/></note>'
    return (
      '<measure><attributes><divisions>1</divisions></attributes>' +
      '<note>' +
      onePitch(1) +
      end +
      '<note><chord/>' +
      onePitch(1).replace('<step>F', '<step>C') +
      end +
      '</measure>'
    )
  }
  await load('和弦延音', chord('start') + chord('stop'))
  await paper.locator('.vf-stavetie').nth(1).waitFor()
  assert.equal(await paper.locator('.vf-stavetie').count(), 2)
  const ink = await paper
    .locator('.vf-stavenote')
    .evaluateAll((notes) => notes.map((n) => n.querySelectorAll('.vf-notehead path').length))
  assert.deepEqual(ink, [4, 2], 'both chord heads are tied without repeating accidentals')
  await shot('staff-chord-ties')
  await click('曲谱库')
}

// Compare the engraved paths in screen coordinates. This checks the actual
// viewBox and CSS scaling, independent of the layout engine's own pitch data.
export async function staffSmoke(page, click, shot) {
  await click('乐理百科')
  await page.getByLabel('首调主音').selectOption('8')
  await page.getByLabel('查看音名').selectOption('64')
  await click('吉他')
  const atlas = page.locator('.atlas')
  await atlas.locator('.vf-stem path').waitFor({ state: 'attached' })
  for (const [width, height] of [
    [1220, 806],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await shot('staff-atlas-' + width)
    if (width === 1220) await atlas.screenshot({ path: 'test-results/e4.png' })
    await page.getByLabel('首调主音').selectOption('0')
    const issues = await atlas.evaluate(async (el) => {
      // Only layout is under test.
      const select = document.querySelector('[aria-label="查看音名"]')
      const bad = []
      for (let midi = 21; midi <= 108; midi++) {
        select.value = String(midi)
        select.dispatchEvent(new Event('change', { bubbles: true }))
        await new Promise(requestAnimationFrame)
        const box = (sel) => el.querySelector(sel).getBoundingClientRect()
        const staff = box('.vf-stave')
        const glyph = box('.vf-notehead path')
        const space = staff.height / 4
        const offset = ((staff.bottom - glyph.top - glyph.height / 2) * 2) / space
        const step =
          [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][midi % 12] + 7 * (Math.floor(midi / 12) - 5) - 2
        const frame = box('svg')
        const ink = box('.vf-system')
        const accidentals = el.querySelectorAll('.vf-notehead path').length - 1
        const ledgers = el.querySelectorAll('.vf-stavenote > path').length
        if (
          el.querySelectorAll('.vf-stave path').length !== 5 ||
          !el.querySelector('.vf-clef path') ||
          !el.querySelector('.vf-stem path') ||
          Math.abs(offset - step) > 0.1 ||
          !Number.isFinite(offset) ||
          accidentals !== Number([1, 3, 6, 8, 10].includes(midi % 12)) ||
          ledgers !== Math.floor(Math.max(0, -step, step - 8) / 2) ||
          ink.top < frame.top ||
          ink.bottom > frame.bottom ||
          ink.left < frame.left ||
          ink.right > frame.right ||
          frame.width > el.clientWidth * 0.4 ||
          frame.height > el.clientHeight
        )
          bad.push({ midi, step, offset, ledgers, accidentals })
      }
      return bad
    })
    assert.deepEqual(issues, [])
    await page.getByLabel('查看音名').selectOption('64')
    if (width === 1220) await click('切换浅色')
  }
  await click('切换深色')
  await click('我的曲谱')
  await staffModes(page, click, shot)
  // Same voice number on both piano staves. Check the printed spelling
  // of an isolated flat chord tone and space for extreme ledger lines.
  const note = (staff, octave, extra = '') =>
    '<note>' +
    extra +
    '<pitch><step>E</step><octave>' +
    octave +
    '</octave></pitch><duration>1</duration><voice>1</voice><staff>' +
    staff +
    '</staff><lyric><text>测</text></lyric></note>'
  const xml =
    '<score-partwise><part><measure><attributes><divisions>1</divisions><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>' +
    '<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>major-seventh</kind><bass><bass-step>D</bass-step></bass></harmony>' +
    note(1, 7).replace(
      '<lyric>',
      '<notations><technical><fingering>4</fingering></technical></notations><lyric>',
    ) +
    note(1, 7, '<chord/>').replace('<step>E</step>', '<step>B</step><alter>-1</alter>') +
    '<backup><duration>1</duration></backup>' +
    note(2, 2) +
    '</measure></part></score-partwise>'
  await page
    .getByLabel('选择 MusicXML')
    .setInputFiles({ name: '谱表.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) })
  await page.getByRole('checkbox', { name: '五线谱', exact: true }).check()
  await click('练习工具')
  await click('伴奏与回听')
  await page.locator('summary').filter({ hasText: '其他声部' }).click()
  await page.locator('.score .paper .vf-stave').nth(1).waitFor()
  assert.equal(await page.locator('.score .paper .vf-notehead').count(), 3)
  const clefs = await page
    .locator('.score .vf-clef path')
    .evaluateAll((paths) => paths.map((p) => p.getAttribute('d')))
  assert.equal(new Set(clefs).size, 2)
  const checkBounds = async () =>
    assert(
      await page.locator('.score .paper').evaluateAll((papers) =>
        papers.every((p) => {
          const frame = p.getBoundingClientRect()
          const ink = p.querySelector('.vf-system').getBoundingClientRect()
          const caption = p.querySelector('.noteMarks').getBoundingClientRect()
          return (
            (!ink.height || (ink.top >= frame.top + 20 && ink.bottom <= caption.top)) &&
            caption.top >= frame.top + 20 &&
            caption.bottom <= p.querySelector('.numbered').getBoundingClientRect().top &&
            caption.bottom <= frame.bottom
          )
        }),
      ),
    )
  await checkBounds()
  await page.locator('.score .paper').last().scrollIntoViewIfNeeded()
  await shot('staff-ledgers')
  await click('返回跟谱控制')
  await page.locator('.score .reader .notation input').first().uncheck()
  await click('练习工具')
  await click('伴奏与回听')
  await page.locator('summary').filter({ hasText: '其他声部' }).click()
  await page.locator('.practice-backing .paper .numbered').first().waitFor()
  await page.locator('.practice-backing .notation input').first().check()
  assert.equal(await page.locator('.score .vf-stave').count(), 1)
  await checkBounds()
  await click('返回跟谱控制')
  await page.locator('.score .reader .notation input').first().check()
  await page.getByLabel('跟谱对象', { exact: true }).selectOption('voice')
  const lyric = page.getByRole('checkbox', { name: '歌词', exact: true })
  const mark = page.locator('.score .reader .noteMarks')
  assert(await lyric.isChecked())
  assert.match(await mark.first().innerText(), /测/)
  await lyric.uncheck()
  assert.equal(await mark.count(), 0)
  await lyric.check()
  await click('练习工具')
  await click('乐器辅助')
  await click('在此音前换气')
  await click('返回跟谱控制')
  const instrument = page.getByLabel('跟谱对象', { exact: true })
  const printed = page.locator('.score .reader .score-mark')
  const guide = page.locator('.score .cursor .finger-guide')
  // Printed annotations must clear the high ledger lines and the lyric,
  // including when the automatic fret or key guide is hidden.
  const checkMark = async (text) => {
    await printed.waitFor()
    assert.equal(await printed.innerText(), text)
    assert(
      await printed.evaluate((el) => {
        const row = el.closest('.paper')
        const symbol = el.getBoundingClientRect()
        const caption = row.querySelector('.noteMarks').getBoundingClientRect()
        const ink = row.querySelector('.vf-system').getBoundingClientRect()
        const head = row.getBoundingClientRect()
        return (
          symbol.top >= head.top + 20 &&
          symbol.bottom <= caption.top &&
          symbol.left >= head.left &&
          symbol.right <= head.right &&
          (!ink.height || (symbol.bottom <= ink.top && ink.bottom <= caption.top))
        )
      }),
    )
  }
  await checkMark('换气')
  await shot('staff-breath')
  await lyric.uncheck()
  assert.equal(await mark.count(), 0)
  assert.equal(await printed.innerText(), '换气')
  await lyric.check()
  for (const [value, text, layer] of [
    ['piano', '4 指', '钢琴键位'],
    ['guitar', 'B♭maj7/D', '六线谱'],
  ]) {
    await instrument.selectOption(value)
    for (const [width, height] of [
      [940, 660],
      [1220, 806],
    ]) {
      await page.setViewportSize({ width, height })
      await shot('staff-' + value + '-' + width)
      await checkMark(text)
      assert((await guide.innerText()).startsWith('谱面 ' + text))
    }
    await page.getByRole('checkbox', { name: layer, exact: true }).uncheck()
    await checkMark(text)
    await page.getByRole('checkbox', { name: layer, exact: true }).check()
  }
  await instrument.selectOption('harmonica')
  await checkMark('换气')
  // Adding a breath mark saved this imported sheet to the library.
  await click('编辑曲谱')
  await page.locator('.composition-paper .vf-notehead').nth(1).waitFor()
  await click('更多操作')
  await click('导出与打印')
  const download = page.waitForEvent('download')
  await click('导出 MusicXML')
  const body = await readFile(await (await download).path(), 'utf8')
  assert.match(body, /<step>B<\/step><alter>-1<\/alter>/)
  assert.match(body, /<clef><sign>F<\/sign><line>4<\/line>/)
}
