import assert from 'node:assert/strict'

// Check the actual reader, including keyboard and hover descriptions.
export async function checkHarmonicaReader(reader) {
  const state = await reader.evaluate((el) => ({
    layers: [...el.querySelectorAll('.notation label')].map((label) => label.textContent.trim()),
    enabled: el.querySelectorAll('.notation input')[2]?.checked,
    retired: el.querySelectorAll('.tabno,.tab-time,.slide-mark').length,
    notes: [...el.querySelectorAll('button[data-note]')].map((b) => ({
      label: b.getAttribute('aria-label'),
      title: b.title,
      text: b.innerText,
      guide: b.querySelector('.harmonica-guide')?.getBoundingClientRect().height,
    })),
  }))
  assert.deepEqual(state.layers, ['五线谱', '简谱', '口琴谱', '迷你口琴'])
  assert.equal(state.retired, 0)
  assert(state.notes.length)
  for (const { label, title, text, guide } of state.notes) {
    assert(label && label === title, 'notes retain both keyboard and hover descriptions')
    if (state.enabled) assert(guide > 0, 'every note has a visible harmonica guide')
    else {
      assert.equal(guide, undefined)
      assert.doesNotMatch(text + label, /孔谱|孔位|推键|吹气|吸气|\d\s*[孔吹吸]/)
    }
  }
}

export async function scoreReadingSmoke(page, click, shot) {
  const paper = page.locator('.paper-scroll')
  const reader = page.locator('.score .reader')
  const harp = page.locator('.stand .mini-harmonica[role="img"]')
  const guitar = page.locator('.stand .mini-guitar[role="img"]')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const layer = (name) => page.getByRole('checkbox', { name, exact: true })
  const note = (i) => paper.locator('button[data-note="' + i + '"]')
  const current = paper.locator('button[data-note][aria-current="true"]')
  const cursor = async () => Number(await current.getAttribute('data-note'))
  const boundary = async () =>
    paper
      .locator('.paper-system')
      .first()
      .evaluate((el) =>
        Math.max(
          ...Array.from(el.querySelectorAll('button[data-note]'), (n) => Number(n.dataset.note)),
        ),
      )
  const staffHeight = () =>
    paper
      .locator('.vf-stave')
      .first()
      .evaluate((s) => s.getBoundingClientRect().height)
  const align = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))

  // The starter has one natural note per event. Compare screen positions
  // rather than relying on coordinates reported by the typesetter.
  async function checkAlignment() {
    const offsets = await paper.locator('.paper').evaluateAll((rows) =>
      rows.flatMap((row) => {
        const center = (el) => {
          const box = el.getBoundingClientRect()
          return (box.left + box.right) / 2
        }
        const heads = row.querySelectorAll('.vf-notehead path')
        return [...row.querySelectorAll('button[data-note]')].map((note, i) => {
          const x = center(heads[i])
          return Math.max(
            Math.abs(center(note) - x),
            Math.abs(center(note.querySelector('.digit')) - x),
          )
        })
      }),
    )
    assert(
      offsets.length > 0 && offsets.every((delta) => delta < 1),
      'each digit and clickable target must be centered under its notehead',
    )
  }

  // The entire numbered starter fits on screen. With additional layers,
  // two complete systems must be readable before the first page turn.
  async function checkPaper(lines = 2, staff = true) {
    await align()
    await page.waitForFunction(
      ({ lines, staff, guide }) => {
        const area = document.querySelector('.paper-scroll')
        if (!area) return false
        const viewport = area.getBoundingClientRect()
        const systems = [...area.querySelectorAll('.paper-system .paper')]
        const rows = staff || guide ? systems.slice(0, lines) : systems
        const layers = ['.numbered', '.digit']
        if (staff) layers.push('.vf-stavenote')
        if (guide) layers.push('.harmonica-guide')
        return (
          rows.length >= lines &&
          (staff || guide || area.querySelectorAll('button[data-note] .digit').length === 42) &&
          rows.every((row) => {
            const box = row.getBoundingClientRect()
            return (
              box.top >= Math.max(viewport.top, 0) - 2 &&
              box.bottom <= Math.min(viewport.bottom, innerHeight) + 2 &&
              layers.every(
                (selector) => row.querySelector(selector)?.getBoundingClientRect().height > 0,
              )
            )
          })
        )
      },
      { lines, staff, guide: await layer('口琴谱').isChecked() },
    )
    const overflow = await page
      .locator('main,.paper-scroll,.paper-scroll .paper')
      .evaluateAll((elements) =>
        elements
          .filter((el) => el.scrollWidth > el.clientWidth + 2)
          .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
      )
    assert.deepEqual(overflow, [], 'multi-line reading must fit the available width')
    assert.equal(await current.count(), 1)
    await checkHarmonicaReader(reader)
  }

  await click('打开入门谱例')
  await click('自由看谱')
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  assert.equal(await button('专注看谱').getAttribute('aria-keyshortcuts'), 'F')
  assert.equal(await layer('五线谱').isChecked(), false)
  assert(await layer('简谱').isChecked())
  assert(await layer('口琴谱').isChecked())
  assert(await layer('迷你口琴').isChecked())
  assert.equal(await paper.locator('.vf-stave').count(), 0)
  assert.equal(await page.locator('.score .strip').count(), 0)
  for (const [width, height, lines] of [
    [1220, 806, 3],
    [940, 660, 4],
  ]) {
    await page.setViewportSize({ width, height })
    await checkPaper(2, false)
    await shot(width === 1220 ? 'reading-harmonica' : 'reading-harmonica-940')
    await layer('口琴谱').uncheck()
    assert(await layer('简谱').isDisabled())
    assert.match(await harp.getAttribute('aria-label'), /5 孔 · 吹气 · 松开推键/)
    await layer('迷你口琴').uncheck()
    assert.equal(await harp.count(), 0)
    await checkPaper(lines, false)
    await layer('口琴谱').check()
    await layer('迷你口琴').check()
  }
  await page.setViewportSize({ width: 1220, height: 806 })
  await align()
  const routes = await paper.locator('[data-note] .harmonica-guide').allTextContents()
  assert.equal(routes.length, 42)
  const object = page.getByLabel('跟谱对象', { exact: true })
  await object.selectOption('piano')
  assert(await layer('五线谱').isChecked())
  assert(await layer('钢琴键位').isChecked())
  assert.equal(await layer('口琴谱').count(), 0)
  assert.equal(await harp.count(), 0)
  assert.equal(await paper.locator('.harmonica-guide,.tabno').count(), 0)
  assert.match(await note(0).locator('.key-guide').innerText(), /C4\s*40 键/)
  await layer('简谱').check()
  await align()
  await shot('reading-piano')
  await object.selectOption('guitar')
  assert(await layer('六线谱').isChecked())
  assert(await layer('迷你指板').isChecked())
  assert.equal(await layer('简谱').isChecked(), false)
  await align()
  const string = note(0).locator('.guitar-tab b')
  assert.equal(await string.innerText(), '1')
  assert.equal(await string.evaluate((el) => el.offsetTop), 12)
  await shot('reading-guitar')
  await layer('六线谱').uncheck()
  assert(await layer('五线谱').isDisabled())
  assert.match(await guitar.getAttribute('aria-label'), /2 弦 · 1 品/)
  assert.equal(await guitar.locator('.active').getAttribute('data-string'), '2')
  assert.equal(await guitar.locator('.active').getAttribute('data-fret'), '1')
  await layer('迷你指板').uncheck()
  assert.equal(await guitar.count(), 0)
  await layer('六线谱').check()
  await object.selectOption('voice')
  assert(await layer('唱名').isChecked())
  assert.equal(await page.getByRole('checkbox', { name: /迷你/ }).count(), 0)
  assert.equal(await page.locator('.stand :is(.mini-harmonica,.mini-guitar,.mini-piano)').count(), 0)
  assert.equal(await layer('五线谱').isChecked(), false)
  assert.match(await note(0).locator('.key-guide').innerText(), /Do\s*C4/)
  await align()
  await shot('reading-voice')
  await object.selectOption('piano')
  assert(await layer('简谱').isChecked())
  await object.selectOption('harmonica')
  assert.equal(await layer('五线谱').isChecked(), false)
  assert(await layer('简谱').isChecked())
  assert(await layer('口琴谱').isChecked())
  assert(await layer('迷你口琴').isChecked())
  await layer('口琴谱').uncheck()
  await layer('五线谱').check()
  await align()
  for (const [width, height] of [
    [1220, 806],
    [1728, 1117],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await checkPaper()
    await checkAlignment()
    await shot('reading-' + width)
  }
  const start = await cursor()
  // The shorter two-layer score may fit on a single screen. Enlarge it
  // until scrolling is possible so paging still exercises actual movement.
  for (let n = 0; n < 6 && (await button('向下翻谱').isDisabled()); n++) {
    await click('放大谱面')
    await align()
  }
  assert(await button('向下翻谱').isEnabled())
  for (const action of ['向下翻谱', '向上翻谱', '向下翻谱', '回到当前行']) {
    await click(action)
    await page.waitForFunction(async (down) => {
      const area = document.querySelector('.paper-scroll')
      const offset = area.scrollTop
      if (down ? offset <= 5 : offset > 2) return false
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      return offset === area.scrollTop
    }, action === '向下翻谱')
    assert.equal(await cursor(), start, 'browsing must not move the playhead')
  }

  await click('恢复谱面大小')
  await page.setViewportSize({ width: 1220, height: 806 })
  await checkPaper()
  await click('专注看谱')
  assert.equal(await button('退出看谱').getAttribute('aria-keyshortcuts'), 'Escape')
  await align()
  await checkPaper()
  await checkAlignment()
  await shot('reading-stand')
  await click('退出看谱')
  await checkPaper()
  const before = await boundary()
  const height = await staffHeight()
  for (
    let n = 0;
    n < 6 && (await button('放大谱面').isEnabled()) && (await boundary()) === before;
    n++
  ) {
    await click('放大谱面')
    await align()
  }
  assert((await staffHeight()) > height, 'zoom should enlarge staff lines')
  assert((await boundary()) < before, 'zoom should reflow whole measures')
  assert.equal(await cursor(), start)
  await checkAlignment()
  await shot('reading-enlarged')
  await click('缩小谱面')
  await align()
  const reset = button('恢复谱面大小')
  if ((await reset.isVisible()) && (await reset.isEnabled())) await reset.click()
  await checkPaper()
  assert.equal(await boundary(), before)

  // Use real row boundaries, so changes in spacing and repertoire do not
  // silently turn a cross-line range into a same-line check.
  const left = await boundary()
  const right = left + 1
  assert.equal(
    await paper
      .locator('.paper-system')
      .nth(1)
      .locator('button[data-note="' + right + '"]')
      .count(),
    1,
  )
  const verifyRange = async (left, right) => {
    await click('选段与书签')
    assert.equal(await page.getByLabel('选段起点').inputValue(), String(left))
    assert.equal(await page.getByLabel('选段终点').inputValue(), String(right))
    await click('返回跟谱控制')
  }
  await note(1).dblclick()
  await verifyRange(0, 3)
  // Double-click a different bar directly. One click must not disturb the loop.
  await note(5).click()
  await verifyRange(0, 3)
  await note(5).dblclick()
  await verifyRange(4, 6)
  await click('恢复全曲')
  await click('单行滚动')
  await page.locator('.single-reader [data-note="1"]').waitFor()
  await checkHarmonicaReader(page.locator('.single-reader'))
  assert(await harp.isVisible())
  await layer('迷你口琴').uncheck()
  await layer('口琴谱').check()
  await page.locator('.single-reader [data-note="1"] .harmonica-guide').waitFor()
  await checkHarmonicaReader(page.locator('.single-reader'))
  // A page boundary must not restart fingering at the beginning of the piece.
  await click('下一页')
  await page.locator('.single-reader [data-note="1"]').waitFor({ state: 'detached' })
  const next = page.locator('.single-reader button[data-note]')
  await next.first().waitFor()
  const index = Number(await next.first().getAttribute('data-note'))
  assert(index > 1)
  assert.deepEqual(
    await next.locator('.harmonica-guide').allTextContents(),
    routes.slice(index, index + (await next.count())),
  )
  await click('上一页')
  await layer('口琴谱').uncheck()
  await page.locator('.single-reader [data-note="1"]').dblclick()
  await verifyRange(0, 3)
  await click('恢复全曲')
  await click('多行看谱')
  await note(1).waitFor()
  assert.equal(await layer('迷你口琴').isChecked(), false)
  assert.equal(await harp.count(), 0)
  await layer('迷你口琴').check()
  await align()
  // Pointer capture must work in both directions, even across row components.
  const drag = async (a, b) => {
    const from = await note(a).boundingBox(),
      to = await note(b).boundingBox()
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 })
    await note(a).and(paper.locator('.selecting')).waitFor()
    await page.mouse.up()
    await verifyRange(Math.min(a, b), Math.max(a, b))
    assert.equal(await cursor(), Math.min(a, b))
  }
  await drag(right, left)
  await click('恢复全曲')
  await click('点谱选段')
  await drag(2, 5)
  await click('恢复全曲')
  await click('点谱选段')
  await note(left).click()
  await note(right).click()
  await verifyRange(left, right)
  await note(left).click()
  assert.equal(await cursor(), left)
  await click('专注看谱')
  await button('退出看谱').waitFor()
  await align()
  await shot('reading-focus')
  await paper.focus()
  await page.keyboard.press('ArrowRight')
  await note(right).and(current).waitFor()
  await page.keyboard.press('Space')
  await button('暂停').waitFor()
  await page.keyboard.press('Space')
  await button('开始练习').waitFor()
  await page.keyboard.press('Space')
  await button('暂停').waitFor()
  await page.keyboard.press('Escape')
  await button('开始练习').waitFor()
  await button('退出看谱').waitFor()
  await page.keyboard.press('Escape')
  await button('专注看谱').waitFor()
  await verifyRange(left, right)

  await note(right).click()
  await layer('简谱').uncheck()
  await paper.locator('.numbered').first().waitFor({ state: 'detached' })
  await click('虚拟乐器')
  await click('演奏练习')
  await note(right).and(current).waitFor()
  assert.equal(await layer('简谱').isChecked(), false)
  assert.equal(await paper.locator('.numbered').count(), 0)
  assert(await layer('五线谱').isChecked())
  assert.equal(await layer('口琴谱').isChecked(), false)
  assert(await layer('五线谱').isDisabled())
  await checkHarmonicaReader(reader)

  // Legacy profiles gain a guide without changing the two saved layers,
  // zoom or other instruments. Session positions end on reload.
  await page.evaluate(() => {
    const key = 'studio.score.reading.v1'
    const settings = JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify({ ...settings, lines: [true, false], zoom: 135 }))
  })
  await page.reload()
  await click('打开曲谱')
  await note(0).and(current).waitFor()
  await note(0).locator('.harmonica-guide').waitFor()
  await checkHarmonicaReader(reader)
  assert(await layer('五线谱').isChecked())
  assert.equal(await layer('简谱').isChecked(), false)
  assert(await layer('口琴谱').isChecked())
  await layer('五线谱').uncheck()
  assert(await layer('口琴谱').isDisabled())
  assert.equal(await button('恢复谱面大小').innerText(), '135%')
  await verifyRange(0, 41)
  await object.selectOption('guitar')
  assert(await layer('六线谱').isChecked())
  assert.equal(await layer('迷你指板').isChecked(), false)
  assert.equal(await guitar.count(), 0)
  await object.selectOption('piano')
  assert(await layer('钢琴键位').isChecked())
  assert(await layer('简谱').isChecked())
  await object.selectOption('harmonica')
  assert(await layer('迷你口琴').isChecked())
  assert(await layer('口琴谱').isDisabled())
  await note(0).locator('.harmonica-guide').waitFor()
  assert.equal(await paper.locator('.numbered,.vf-stave').count(), 0)
  assert.equal(await button('恢复谱面大小').innerText(), '135%')
  await click('恢复谱面大小')
  await layer('五线谱').check()
  await layer('简谱').check()
  await layer('口琴谱').uncheck()

  // Use silent measures to exercise long-score scrolling without audio.
  const measure =
    '<measure><attributes><divisions>1</divisions></attributes>' +
    '<note><rest/><duration>1</duration></note>'.repeat(4) +
    '</measure>'
  await click('曲谱库')
  await page.getByLabel('选择 MusicXML').setInputFiles({
    name: '长谱翻行.musicxml',
    mimeType: 'application/xml',
    buffer: Buffer.from('<score-partwise><part>' + measure.repeat(120) + '</part></score-partwise>'),
  })
  // The row counter covers the full score but only nearby systems have DOM nodes.
  await page.waitForFunction(() => {
    const counter = document.querySelector('.reader .page-group span')?.textContent
    return Number(counter?.match(/\/\s*(\d+)/)?.[1]) > 16
  })
  await page.setViewportSize({ width: 940, height: 660 })
  await checkPaper()
  const lineEnd = await boundary()
  await note(lineEnd).click()
  await align()
  assert.equal(await paper.evaluate((el) => el.scrollTop), 0)
  await click('速度设置')
  await page.getByLabel('精确速度').fill('200')
  await page.getByLabel('精确速度').blur()
  if (await page.getByLabel('精确速度').isVisible()) await page.keyboard.press('Escape')
  await click('开始练习')
  await page.waitForFunction(() => {
    const el = document.querySelector('.paper-scroll')
    const here = el.querySelector('.here')
    const next = here?.nextElementSibling
    return (
      el.scrollTop > 0 &&
      next &&
      here.getBoundingClientRect().top >= el.getBoundingClientRect().top - 1 &&
      next.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1
    )
  })
  await click('暂停')
  const stopped = await cursor()
  assert(stopped > lineEnd)
  await paper.focus()
  await page.keyboard.press('PageDown')
  await align()
  await click('回到当前行')
  await align()
  assert.equal(await cursor(), stopped)
  const mounted = await paper.locator('.paper-system').count()
  assert(mounted > 0 && mounted < 16)
  assert.equal(await paper.locator('.paper-system .paper').count(), mounted)
  await click('选段与书签')
  await page.getByLabel('选段起点').selectOption('479')
  await click('返回跟谱控制')
  await note(479).and(current).waitFor()
  const inside = () =>
    page.waitForFunction(() => {
      const v = document.querySelector('.paper-scroll').getBoundingClientRect()
      const el = document.querySelector('[data-note="479"][aria-current="true"]')
      if (!el) return false
      const n = el.getBoundingClientRect()
      return n.top >= v.top - 2 && n.bottom <= v.bottom + 2 && n.right <= v.right + 2
    })
  await inside()
  assert.equal(await note(0).count(), 0)
  await click('单行滚动')
  const lastNote = page.locator('.single-reader [data-note="479"][aria-current="true"]')
  await lastNote.waitFor()
  assert.match(await lastNote.getAttribute('aria-label'), /第 480 个音符/)
  assert.equal(await lastNote.getAttribute('title'), await lastNote.getAttribute('aria-label'))
  await click('多行看谱')
  await inside()
  await click('专注看谱')
  await align()
  await inside()
  await click('恢复全曲')
  await note(0).and(current).waitFor()
  await checkPaper()
}
