import assert from 'node:assert/strict'
import { checkHarmonicaReader } from './score-reading-smoke.mjs'

// Silent calibration fixtures. No playback or microphone access.
export async function notationDisplaySmoke(page, click, shot) {
  const layer = (name) => page.getByRole('checkbox', { name, exact: true })
  const paper = page.locator('.score .paper-scroll')
  const reader = page.locator('.score .reader')
  const note = (i) => paper.locator('[data-note="' + i + '"]')
  const ready = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const xml = (rows) =>
    '<score-partwise><part>' +
    rows
      .map(
        (body, i) =>
          '<measure number="' +
          (i + 1) +
          '"><attributes><divisions>12</divisions></attributes>' +
          body +
          '</measure>',
      )
      .join('') +
    '</part></score-partwise>'
  const n = (register, len, extra = '', chord = false) =>
    '<note>' +
    (chord ? '<chord/>' : '') +
    (register === null
      ? '<rest/>'
      : '<pitch><step>D</step><alter>-1</alter><octave>' + register + '</octave></pitch>') +
    '<duration>' +
    len +
    '</duration>' +
    extra +
    '</note>'
  const triple =
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
  const load = async (name, rows) => {
    if (await page.locator('.score.on-stand').count()) await click('练习工具')
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name: name + '.musicxml',
      mimeType: 'application/xml',
      buffer: Buffer.from(xml(rows)),
    })
    await page.locator('.score-title h2').filter({ hasText: name }).waitFor()
    await note(0).waitFor()
    await ready()
    await checkHarmonicaReader(reader)
  }
  await load('时值校准', [
    n(4, 36) + n(null, 12),
    n(4, 9) + n(4, 3) + n(4, 4, triple).repeat(3) + n(null, 24),
    n(
      6,
      48,
      '<tie type="start"/><notations><slur type="start"/></notations><lyric><text>测</text></lyric>',
    ),
    n(6, 12, '<tie type="stop"/><notations><slur type="stop"/></notations>') + n(null, 36),
  ])
  assert.equal(await note(0).locator('.alter').textContent(), '♭')
  assert.equal(await note(0).locator('.digit').textContent(), '2')
  assert.equal(await note(0).locator('.extend span').count(), 2)
  assert.equal(await note(1).locator('.digit').textContent(), '0')
  assert.match(await note(1).getAttribute('aria-label'), /休止/)
  assert.match(await note(0).getAttribute('title'), /3 ♩/)
  assert.match(await note(4).getAttribute('title'), /三连音.*1\/3 ♩/)
  assert.equal(await note(2).locator('.augment i').count(), 1)
  // Inspect actual SVG runs, not the data used to request them. An
  // interrupted stroke would produce two rectangles here.
  async function beams(scope) {
    await ready()
    return scope.locator('.paper').evaluateAll((rows) =>
      rows.flatMap((row) => {
        const notes = [...row.querySelectorAll('button[data-note]')].map((b) => {
          const box = b.querySelector('.digit').getBoundingClientRect()
          return { id: Number(b.dataset.note), x: box.left + box.width / 2 }
        })
        return [...row.querySelectorAll('.vf-number-beams rect')].map((line) => {
          const box = line.getBoundingClientRect()
          return notes.filter((n) => n.x > box.left && n.x < box.right).map((n) => n.id)
        })
      }),
    )
  }
  const mixed = [[2, 3], [3], [4, 5, 6]]
  assert.deepEqual(await beams(paper), mixed)
  assert.equal(await note(7).locator('.extend').textContent(), '0')
  assert.equal(await note(8).locator('.extend span').count(), 3)
  assert.equal(await note(8).locator('.high i').count(), 2)
  assert.equal(
    await note(8).locator('.degree').getAttribute('data-octave'),
    await note(9).locator('.degree').getAttribute('data-octave'),
  )
  assert.match(await note(8).getAttribute('title'), /延音开始/)
  assert.match(await note(8).getAttribute('title'), /圆滑线/)
  assert.match(await note(9).getAttribute('aria-label'), /保持延音/)
  assert.equal(await paper.locator('.vf-number-triplet').count(), 1)
  // The two arcs share endpoints. Inspect both SVG paths and their clearance
  // from the lyric, octave dots and each other after each reflow.
  async function arcs(staff, numbers) {
    const count = await note(8).evaluate((b) =>
      b.closest('.paper').querySelector('[data-note="9"]') ? 1 : 2,
    )
    for (const kind of ['stavetie', 'slur', 'number-tie', 'number-slur']) {
      const visible = kind.startsWith('number-') ? numbers : staff
      assert.equal(await paper.locator('.vf-' + kind + ':has(path)').count(), visible ? count : 0, kind)
    }
    if (!numbers) return
    const clear = await paper.locator('.vf-number-tie path').evaluateAll((paths) =>
      paths.every((path) => {
        const row = path.closest('.paper')
        const tie = path.getBoundingClientRect()
        const slur = row.querySelector('.vf-number-slur path').getBoundingClientRect()
        const lyric = row.querySelector('.noteMarks')?.getBoundingClientRect()
        const dots = row.querySelector('.high i').getBoundingClientRect()
        return (
          tie.width > 5 &&
          tie.height > 1 &&
          slur.height > 1 &&
          Math.abs(tie.left - slur.left) < 1 &&
          Math.abs(tie.right - slur.right) < 1 &&
          (!lyric || lyric.bottom < slur.top) &&
          slur.bottom < tie.top &&
          tie.bottom < dots.top
        )
      }),
    )
    assert(clear, 'numbered arcs are distinct and clear of captions and octave dots')
  }
  const geometry = async () => {
    await ready()
    await checkHarmonicaReader(reader)
    const bad = await paper.evaluate((el) => {
      const bad = []
      const rect = (e) => e.getBoundingClientRect()
      const mid = (e) => (rect(e).left + rect(e).right) / 2
      for (const b of el.querySelectorAll('[data-note]')) {
        const row = rect(b.closest('.paper'))
        const digit = b.querySelector('.digit')
        for (const e of b.querySelectorAll('.octaves i,.digit')) {
          if (Math.abs(mid(e) - mid(b)) > 1)
            bad.push([b.dataset.note, e.className, 'axis', mid(e) - mid(b)])
        }
        for (const e of b.querySelectorAll('.octaves i,.digit,.extend span,.alter,.augment i,.exact')) {
          const r = rect(e)
          if (
            r.left < row.left - 1 ||
            r.right > row.right + 1 ||
            r.top < row.top - 1 ||
            r.bottom > row.bottom + 1
          )
            bad.push([b.dataset.note, e.className, 'edge'])
        }
        if (digit) {
          const high = [...b.querySelectorAll('.high i')].map(rect)
          if (high.length > 1 && high[1].top <= high[0].bottom) bad.push([b.dataset.note, 'dot stack'])
          const low = b.querySelector('.low')
          const strokes = [...b.closest('.paper').querySelectorAll('.vf-number-beams rect')].map(rect)
          for (const stroke of strokes.filter((r) => mid(b) > r.left && mid(b) < r.right)) {
            if (stroke.top < rect(digit).bottom - 1 || (low && rect(low).top < stroke.bottom - 0.1))
              bad.push([b.dataset.note, 'underlines'])
          }
        }
      }
      return bad
    })
    assert.deepEqual(bad, [])
  }
  for (const [width, height] of [
    [1728, 1117],
    [1220, 806],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await geometry()
    await arcs(false, true)
    await shot('notation-numbers-' + width)
    await layer('五线谱').check()
    await paper.locator('.vf-notehead').first().waitFor()
    await geometry()
    await arcs(true, true)
    assert.equal(await paper.locator('.vf-tuplet').count(), 1)
    assert.deepEqual(await beams(paper), mixed)
    await shot('notation-together-' + width)
    await layer('五线谱').uncheck()
  }
  assert(await layer('简谱').isDisabled())
  await layer('五线谱').check()
  await layer('简谱').uncheck()
  await ready()
  await checkHarmonicaReader(reader)
  assert(await layer('五线谱').isDisabled())
  assert.equal(await paper.locator('.numbered').count(), 0)
  await arcs(true, false)
  assert.equal(await paper.locator('.vf-tuplet').count(), 1)
  assert.match(await note(0).getAttribute('title'), /3 ♩/)
  assert.match(await note(4).getAttribute('title'), /三连音.*1\/3 ♩/)
  assert.equal(await paper.locator('.vf-number-beams').count(), 0)
  await shot('notation-staff-only')
  await layer('简谱').check()
  await layer('五线谱').uncheck()
  await click('单行滚动')
  const single = page.locator('.single-reader')
  await single.locator('.digit').first().waitFor()
  await checkHarmonicaReader(single)
  assert.equal(await single.locator('.digit').first().textContent(), '2')
  assert.deepEqual(await beams(single), mixed)
  await click('自动翻页')
  assert.deepEqual(await beams(single), mixed)
  await checkHarmonicaReader(single)
  await click('多行看谱')
  // The pickup and the final beat are joined, while the lone eighth
  // after a dotted quarter keeps its short line. All pitches are identical.
  await load('同拍减时线', [
    n(3, 6).repeat(2),
    n(3, 18) + n(3, 6).repeat(3) + n(3, 12),
    n(3, 36) + n(3, 6).repeat(2),
    n(3, 6).repeat(8),
  ])
  const runs = [[0, 1], [3], [4, 5], [8, 9], [10, 11], [12, 13], [14, 15], [16, 17]]
  for (const staff of [false, true]) {
    await layer('五线谱').setChecked(staff)
    await ready()
    for (const zoom of [0, 1, 2]) {
      if (zoom) await click('放大谱面')
      await geometry()
      assert.deepEqual(await beams(paper), runs)
      if (staff && !zoom) await shot('notation-joined-940')
    }
    await click('恢复谱面大小')
  }
  await layer('五线谱').uncheck()
  await load('八度校准', [
    n(2, 3) + n(null, 45),
    n(4, 12) + n(5, 12, '', true) + n(6, 12, '', true) + n(null, 36),
  ])
  assert.deepEqual(await beams(paper), [[0], [0]])
  assert.equal(await note(0).locator('.low i').count(), 2)
  assert.match(await note(0).getAttribute('title'), /低2个八度/)
  assert.match(await page.locator('.cursor .range-warning').innerText(), /低于口琴音域/)
  await click('练习工具')
  await page.getByText(/1 个音超出口琴音域/).waitFor()
  await click('返回跟谱控制')
  assert.equal(await note(2).locator('.degree').count(), 3)
  await geometry()
  assert.equal(await note(1).locator('.exact').textContent(), '3.75♩')
  await shot('notation-octaves')
  await layer('五线谱').check()
  await note(1).locator('.noteMarks').waitFor()
  assert.equal(await note(1).locator('.noteMarks').textContent(), '3.75♩')
  const digit = note(0).locator('.digit')
  const dark = await digit.evaluate((e) => getComputedStyle(e).color)
  await click('切换浅色')
  await ready()
  assert.equal(await digit.evaluate((e) => getComputedStyle(e).color), dark)
  await geometry()
  await load('音域上界', [n(8, 48)])
  assert.equal(await note(0).locator('.high i').count(), 4)
  assert.match(await page.locator('.cursor .range-warning').innerText(), /高于口琴音域/)
  await geometry()
}
