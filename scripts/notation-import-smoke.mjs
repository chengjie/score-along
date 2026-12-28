import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Exercise the browser XML parser and the same split-by-staff path used by
// both score practice and singing. No playback or microphone access.
export async function notationImportSmoke(page, click) {
  const pitch = '<pitch><step>C</step><octave>5</octave></pitch>'
  const rest = '<rest/>'
  const note = (head = pitch, duration = 3, extra = '') =>
    '<note>' + head + '<duration>' + duration + '</duration>' + extra + '</note>'
  const attrs = (extra = '') => '<attributes><divisions>6</divisions>' + extra + '</attributes>'
  const bar = (n, body) => '<measure number="' + n + '">' + body + '</measure>'
  async function load(name, body, error) {
    if (await page.locator('.score.on-stand').count()) await click('曲谱库')
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name: name + '.musicxml',
      mimeType: 'application/xml',
      buffer: Buffer.isBuffer(body)
        ? body
        : Buffer.from('<score-partwise><part>' + body + '</part></score-partwise>'),
    })
    if (error) {
      await page.locator('.score').getByRole('alert').filter({ hasText: error }).waitFor()
      return
    }
    await click('保存曲谱')
    await page.getByText(/曲谱已保存/).waitFor()
    return page.evaluate(async (name) => {
      const query = (r) =>
        new Promise((resolve, reject) => {
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
      const db = await query(indexedDB.open('studio-learning'))
      const rows = await query(
        db.transaction('items').objectStore('items').index('kind').getAll('sheet'),
      )
      db.close()
      return rows.find((s) => s.name.startsWith(name + '.musicxml'))
    }, name)
  }

  const transpose = '<transpose number="1"><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>'
  const high = '<voice>1</voice><staff>1</staff>'
  const low = '<voice>1</voice><staff>2</staff>'
  const split = await load(
    '分谱移调',
    bar(
      0,
      attrs(
        '<staves>2</staves><key><fifths>0</fifths></key><key number="2"><fifths>-3</fifths></key>' +
          '<clef><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef>' +
          transpose +
          '<transpose number="2"><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>',
      ) +
        '<harmony><root><root-step>C</root-step></root><kind>major</kind><staff>1</staff></harmony>' +
        '<note><grace/>' +
        pitch +
        high +
        '</note>' +
        note(pitch, 3, high) +
        note('<chord/>' + pitch.replace('<step>C', '<step>E'), 3, high) +
        '<backup><duration>3</duration></backup>' +
        note(pitch, 3, low),
    ),
  )
  assert.equal(split.steps.length, 1)
  const a = split.steps[0]
  assert.deepEqual(
    [a.bar, a.offset, a.length, a.midi, a.name, a.clef, a.fifths],
    ['0', 0, 0.5, 70, 'B♭4', 'treble', -2],
  )
  assert.deepEqual([a.chord, a.chordNames, a.grace, a.harmony], [[74], ['D5'], 70, 'B♭'])
  const b = split.parts[0].steps[0]
  assert.deepEqual([b.midi, b.name, b.clef, b.fifths], [60, 'C4', 'bass', -3])
  assert.equal(b.harmony, undefined)

  const time = '<time><beats>6</beats><beat-type>8</beat-type></time>'
  const triplet =
    '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>'
  const natural = pitch.replace('<step>C', '<step>F')
  const tied = (kind) => '<notations><tied type="' + kind + '"/></notations>'
  const sheet = await load(
    '时间与拼写',
    bar(
      0,
      attrs(time + '<key><fifths>1</fifths></key><clef><sign>C</sign><line>3</line></clef>') +
        note(natural, 3, '<accidental>natural</accidental>' + tied('start')),
    ) +
      bar(1, note(natural, 18, tied('continue'))) +
      bar(
        2,
        note(natural, 12, tied('stop')) +
          note(natural, 2, triplet) +
          note(rest, 2, triplet) +
          note(natural, 2, triplet),
      ) +
      bar(
        3,
        attrs('<clef><sign>C</sign><line>4</line></clef>') +
          note('<rest measure="yes"/>', 18, '<type>whole</type>'),
      ),
  )
  const s = sheet.steps
  assert.equal(s.length, 7)
  assert.deepEqual(
    [s[0].name, s[0].clef, s[0].beats, s[0].unit, s[1].start],
    ['F♮5', 'alto', 6, 0.5, 0.5],
  )
  assert.deepEqual(
    s.slice(0, 3).map((n) => [n.tieIn, n.tieOut]),
    [
      [false, true],
      [true, true],
      [true, false],
    ],
  )
  assert.deepEqual(
    s.slice(3, 6).map((n) => [n.tuplet, n.length, n.midi]),
    [
      [3, 1 / 3, 77],
      [3, 1 / 3, null],
      [3, 1 / 3, 77],
    ],
  )
  assert(Math.abs(s[6].start - 6.5) < 1e-9)
  assert.deepEqual([s[6].midi, s[6].length, s[6].clef], [null, 3, 'tenor'])

  for (const [extra, error] of [
    ['<clef><sign>G</sign><line>1</line></clef>', '谱号或线位'],
    ['<clef><sign>G</sign><clef-octave-change>-1</clef-octave-change></clef>', '八度谱号'],
    ['<key><key-step>C</key-step><key-alter>1</key-alter></key>', '常规调号'],
    ['<transpose><chromatic>-2</chromatic></transpose>', '移调谱'],
    [time.replace('6', '3+3'), '混合或自由拍号'],
    [time.replace('8', '3'), '拍号无效'],
  ])
    await load('结构错误', bar(1, attrs(extra) + note()), error)
  for (const [event, error] of [
    [note(pitch, 3, '<accidental>sharp</accidental>'), '升降记号'],
    [note(pitch.replace('<octave>', '<alter>0.5</alter><octave>')), '微分音'],
    [note(pitch, 2, triplet.replace('3', '5')), '连音比例'],
    [note(pitch, 2, triplet), '连续三个'],
    [note(rest, 3, tied('start')), '延音线'],
    [note(pitch, 3, tied('start')) + note('<chord/>' + natural), '部分音延音'],
  ])
    await load('音符错误', bar(1, attrs() + event), error)
  await load('孤立和弦', bar(1, attrs() + note()) + bar(1, note('<chord/>' + natural)), '缺少首音')
  await click('返回看谱')
  await page
    .locator('.score-title h2[title="时间与拼写.musicxml"]')
    .filter({ hasText: '时间与拼写' })
    .waitFor()

  const gap = await load(
    '补齐休止',
    '<measure implicit="yes">' +
      attrs() +
      '<forward><duration>3</duration></forward>' +
      '<attributes><divisions>12</divisions></attributes>' +
      note(pitch, 6) +
      '</measure>',
  )
  assert.deepEqual(
    gap.steps.map((n) => [n.bar, n.length, n.start, n.midi]),
    [
      ['0', 0.5, 0, null],
      ['0', 0.5, 0.5, 72],
    ],
  )

  const copy = await load(
    '副本导出',
    bar(
      1,
      attrs('<key><fifths>1</fifths></key>') +
        note(natural, 2, '<accidental>natural</accidental>' + triplet) +
        note(rest, 2, triplet) +
        note(natural, 2, triplet + tied('start')) +
        note(natural, 18, tied('stop')),
    ) +
      bar(2, note('<rest measure="yes"/>', 24)) +
      bar(
        3,
        note(pitch, 6, tied('start')) +
          note('<chord/>' + natural, 6, tied('start') + '<notations><slur type="start"/></notations>') +
          note(
            pitch,
            6,
            tied('stop') + '<notations><slur type="stop"/><slur type="start"/></notations>',
          ) +
          note('<chord/>' + natural, 6, tied('stop')) +
          note(pitch, 6) +
          note(pitch, 6, '<notations><slur type="stop"/></notations>'),
      ),
  )
  assert.deepEqual(
    copy.steps.slice(-4).map((n) => n.slur),
    ['连奏起', '连奏止起', '连奏', '连奏止'],
  )
  await click('编辑曲谱')
  await click('更多操作')
  await click('导出与打印')
  const download = page.waitForEvent('download')
  await click('导出 MusicXML')
  const xml = await readFile(await (await download).path())
  assert.match(xml.toString(), /<rest measure="yes"/)
  assert.match(xml.toString(), /<tied type="start"/)
  assert.equal(xml.toString().match(/<slur type="start"/g)?.length, 2)
  assert.equal(xml.toString().match(/<slur type="stop"/g)?.length, 2)
  await click('关闭')
  await click('返回练习')
  await page.locator('.score.on-stand').waitFor()
  const restored = await load('副本复核', xml)
  const summary = (sheet) =>
    sheet.steps.map((n) => [n.name, n.midi, n.length, n.tuplet, n.tieIn, n.tieOut, n.slur, n.fifths])
  assert.deepEqual(summary(restored), summary(copy))
}
