import assert from 'node:assert/strict'

// Chromatic key check, with both accidental spellings, a rest and two out-of-range pitches.
const octave = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const pitches = [
  'A0',
  'Bb0',
  'B0',
  ...Array.from({ length: 7 }, (_, i) => octave.map((n) => n + (i + 1))).flat(),
  'C8',
  null,
  'G#0',
  'C#8',
  'C4',
]
function note(name, duration = 1) {
  const alter = name?.length === 3 ? '<alter>' + (name[1] === 'b' ? -1 : 1) + '</alter>' : ''
  const pitch = name
    ? '<pitch><step>' + name[0] + '</step>' + alter + '<octave>' + name.at(-1) + '</octave></pitch>'
    : '<rest/>'
  const type = { 1: 'quarter', 2: 'half', 4: 'whole' }[duration]
  return '<note>' + pitch + '<duration>' + duration + '</duration><type>' + type + '</type></note>'
}
const measures = Array.from({ length: pitches.length / 4 }, (_, i) => {
  const clef = i < 10 ? '<sign>F</sign><line>4</line>' : '<sign>G</sign><line>2</line>'
  return (
    '<measure number="' +
    (i + 1) +
    '"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef>' +
    clef +
    '</clef></attributes>' +
    pitches
      .slice(i * 4, i * 4 + 4)
      .map((name) => note(name))
      .join('') +
    '</measure>'
  )
})
const buffer = Buffer.from(
  '<score-partwise><part id="P1">' + measures.join('') + '</part></score-partwise>',
)

export async function pianoGuideSmoke(page, click) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const keyboard = page.locator('.stand .mini-piano')
  const active = keyboard.locator('.active')
  const current = (i) => page.locator('.paper button[data-note="' + i + '"]')
  await click('我的曲谱')
  await page.setViewportSize({ width: 1220, height: 806 })
  await field('选择 MusicXML').setInputFiles({
    name: '键位检查.musicxml',
    mimeType: 'application/xml',
    buffer,
  })
  await page.locator('.score-title h2').filter({ hasText: '键位检查' }).waitFor()
  await field('跟谱对象').selectOption('piano')
  await keyboard.waitFor()
  const toggle = field('迷你键盘')
  assert(await toggle.isChecked())
  assert.equal(await keyboard.locator('[data-midi]').count(), 88)
  assert.equal(await keyboard.locator('.black').count(), 36)
  const black = current(1).locator('.key-guide .black')
  assert.equal(await black.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 255, 255)')
  for (let i = 0; i < 88; i++) {
    await current(i).click()
    assert.equal(await active.getAttribute('data-midi'), String(21 + i), pitches[i])
    assert.equal(await active.evaluate((el) => el.classList.contains('black')), pitches[i].length === 3)
    assert.equal(await current(i).locator('.key-guide small').innerText(), i + 1 + ' 键')
  }
  for (const i of [88, 89, 90]) {
    await current(i).click()
    assert.equal(await active.count(), 0)
    assert.match(await keyboard.getAttribute('aria-label'), i === 88 ? /休止/ : /超出 88 键音域/)
  }
  await current(39).click()
  await click('单行滚动')
  await field('钢琴键位').uncheck()
  assert.equal(await active.getAttribute('data-midi'), '60')
  await current(40).click()
  assert.equal(await active.getAttribute('data-midi'), '61')
  await toggle.uncheck()
  await click('多行看谱')
  await field('钢琴键位').check()
  await field('跟谱对象').selectOption('guitar')
  assert.equal(await toggle.count(), 0)
  await field('跟谱对象').selectOption('piano')
  assert(!(await toggle.isChecked()))
  assert.equal(await keyboard.count(), 0)
  await toggle.check()
  await click('回到起点')
  await field('曲谱练习模式').selectOption('beat')
  await field('跟谱速度').fill('150')
  await click('节拍器设置')
  await field('预备拍').selectOption('bar')
  await click('关闭节拍设置')
  await click('开始练习')
  await page.locator('.mini-piano.preparing .active[data-midi="21"]').waitFor()
  // Verify the first two onsets against the current score note in the same frame.
  for (const i of [0, 1]) {
    await page.waitForFunction(
      (i) =>
        document.querySelector('.paper [aria-current=true]')?.dataset.note === String(i) &&
        document.querySelector('.mini-piano:not(.preparing) .active')?.dataset.midi === String(i + 21),
      i,
    )
  }
  await click('暂停')
  const index = Number(await page.locator('.paper [aria-current=true]').getAttribute('data-note'))
  assert.equal(await active.getAttribute('data-midi'), String(21 + index))

  await click('曲谱选项')
  await field('选择 MusicXML').setInputFiles({
    name: '长音分拍.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
        note('C4', 4) +
        '</measure><measure number="2">' +
        note(null, 2) +
        note('C4', 2) +
        '</measure></part></score-partwise>',
    ),
  })
  await page.locator('.score-title h2').filter({ hasText: '长音分拍' }).waitFor()
  await field('跟谱速度').fill('120')

  // Stop the audio clock within each beat so UI assertions never
  // race the next animation frame. The earlier onset checks use real time.
  const advance = (beat) =>
    page.waitForFunction((beat) => {
      if (
        beat < 0
          ? document.querySelector('.beat-label[data-phase=lead]')
          : document.querySelector('.session progress').value >= beat + 0.25
      )
        return true
      window.holdTime += 0.05
    }, beat)
  const check = async (index, slot, midi = ['60']) => {
    const selected = page.locator('.stand .paper button[aria-current=true]')
    assert.equal(await selected.getAttribute('data-note'), String(index))
    assert.equal(await page.locator('.stand .paper .hold-beat').count(), slot === null ? 0 : 1)
    if (slot !== null) {
      const marks = selected.locator('.digit, .extend > span')
      assert(
        await marks.nth(slot).evaluate((el) => el.classList.contains('hold-beat')),
        'sustain slot ' + slot,
      )
    }
    assert.deepEqual(await active.evaluateAll((keys) => keys.map((k) => k.dataset.midi)), midi)
  }
  await page.evaluate(() => {
    window.holdTime = 0
    Object.defineProperty(AudioContext.prototype, 'currentTime', {
      configurable: true,
      get: () => window.holdTime,
    })
  })
  try {
    await check(0, 0)
    await click('开始练习')
    await advance(-1)
    await check(0, null)
    for (const beat of [0, 1, 2]) {
      await advance(beat)
      await check(0, beat)
    }
    await click('暂停')
    await page.evaluate(() => {
      window.holdTime += 1
    })
    await click('单行滚动')
    await check(0, 2)
    await click('继续练习')
    await advance(3)
    await check(0, 3)
    for (const beat of [4, 5]) {
      await advance(beat)
      await check(1, null, [])
    }
    for (const beat of [6, 7]) {
      await advance(beat)
      await check(2, beat - 6)
    }
    await click('回到起点')
    await check(0, 0)
  } finally {
    await page.evaluate(() => {
      delete AudioContext.prototype.currentTime
      delete window.holdTime
    })
  }
}
