import assert from 'node:assert/strict'

export async function practiceLayout(page) {
  const paper = await page.locator('.paper-scroll').boundingBox()
  const controls = await page.locator('.practice-area').boundingBox()
  const start = await page.locator('.practice-area .start:visible').boundingBox()
  assert(paper && controls && start, 'the score and primary action must remain visible')
  return { paper, controls, start }
}

export async function practiceToolsSmoke(page, click, shot) {
  const dock = page.locator('.tool-dock')
  const paper = page.locator('.paper-scroll')
  const note = (i) => paper.locator(`button[data-note="${i}"]`)
  const field = (name) => page.getByLabel(name, { exact: true })
  const indices = (selector) =>
    paper
      .locator('button[data-note]' + selector)
      .evaluateAll((notes) => notes.map((button) => Number(button.dataset.note)))
  const selected = () => indices(':not(.outside)')
  async function revealNote(i) {
    const target = note(i)
    await target.scrollIntoViewIfNeeded()
    const box = await target.boundingBox()
    const panel = await dock.boundingBox()
    if (box.x + box.width > panel.x && box.x < panel.x + panel.width)
      await dock.getByRole('button', { name: /移到[左右]侧/ }).click()
  }
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  await page.evaluate(() => {
    window.inputRequests = 0
    navigator.mediaDevices.getUserMedia = async () => {
      window.inputRequests++
      throw new DOMException('blocked', 'NotAllowedError')
    }
  })

  await click('打开入门谱例')
  await click('自由看谱')
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await field('五线谱').check()
  await paper.locator('.vf-stavenote').first().waitFor()
  await click('点谱选段')
  await note(0).click()
  await note(16).click()
  await note(3).click()
  await click('循环设置')
  await field('循环遍数').selectOption('3')
  await field('每遍间隔').selectOption('2')
  await page.keyboard.press('Escape')
  const originalTempo = await field('跟谱速度').inputValue()
  const originalRange = Array.from({ length: 17 }, (_, i) => i)

  async function checkOriginal(tempo = originalTempo) {
    assert.deepEqual(await selected(), originalRange)
    assert.deepEqual(await indices('[aria-current="true"]'), [3])
    assert.equal(await field('跟谱速度').inputValue(), tempo)
  }
  await checkOriginal()
  const originalLayout = await practiceLayout(page)
  await click('练习工具')
  await dock.waitFor()
  await page.locator('.practice-area .start:focus').waitFor()
  assert.deepEqual(await practiceLayout(page), originalLayout)
  const right = await dock.boundingBox()
  await click('移到左侧')
  assert((await dock.boundingBox()).x < right.x)
  assert.deepEqual(await practiceLayout(page), originalLayout)
  await click('移到右侧')
  assert.deepEqual(await dock.boundingBox(), right)
  await revealNote(9)
  await note(9).click()
  await paper.locator('button[data-note="9"][data-practice="target"]').waitFor()
  assert.deepEqual(await indices('[data-practice="target"]'), [8, 9])
  await field('跟谱速度').fill('60')
  await checkOriginal('60')
  assert.deepEqual(await practiceLayout(page), originalLayout)
  await page.keyboard.press('Escape')
  await dock.waitFor({ state: 'hidden' })
  assert.deepEqual(await indices('[data-practice]'), [])
  await checkOriginal()
  assert.deepEqual(await practiceLayout(page), originalLayout)

  // The starter has seven notes in each phrase. The seam keeps one beat either side.
  async function checkSeam() {
    assert.deepEqual(await indices('[data-practice="target"]'), [6, 7])
    assert.deepEqual(await indices('[data-practice="context"]'), [5, 8])
    assert.match(await dock.locator('.beats').innerText(), /带入.*目标.*收尾/s)
    assert.match(await page.locator('.practice-area .pick-hint').innerText(), /免麦跟练.*预备一小节/s)
  }
  let compactLayout
  for (const [width, height] of [
    [1220, 806],
    [1728, 1117],
    [940, 660],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    const layout = await practiceLayout(page)
    await click('练习工具')
    await click('分段练习')
    await click('练第 1、2 句衔接')
    await revealNote(7)
    await note(7).click({ trial: true })
    await checkSeam()
    await click('收起工具')
    assert(await dock.isHidden())
    assert.deepEqual(await practiceLayout(page), layout)
    assert.deepEqual(await indices('[data-practice="target"]'), [6, 7])
    await click('展开工具')
    await checkSeam()
    const panel = await dock.boundingBox()
    assert(panel.y + panel.height <= layout.controls.y, 'tools must not cover the controls')
    assert.deepEqual(await practiceLayout(page), layout, `preview shifted layout at ${width}px`)
    await page.waitForFunction(() => {
      const reader = document.querySelector('.paper-scroll')
      const viewport = reader.getBoundingClientRect()
      const rows = [...reader.querySelectorAll('.paper-system .paper')]
      return (
        rows.filter((row) => {
          const box = row.getBoundingClientRect()
          return (
            box.top >= Math.max(viewport.top, 0) - 2 &&
            box.bottom <= Math.min(viewport.bottom, innerHeight) + 2 &&
            row.querySelector('.vf-stavenote')?.getBoundingClientRect().height > 0 &&
            row.querySelector('.digit')?.getBoundingClientRect().height > 0
          )
        }).length >= 2
      )
    })
    if (width === 1220) {
      for (const [name, selector] of [
        ['简谱', '.digit'],
        ['五线谱', '.vf-stavenote'],
        ['口琴谱', '.harmonica-guide'],
      ]) {
        const layer = field(name)
        const symbols = paper.locator(selector)
        await layer.uncheck()
        await symbols.first().waitFor({ state: 'hidden' })
        await checkSeam()
        await layer.check()
        await symbols.first().waitFor()
        await checkSeam()
      }
    }
    const offsets = await paper.locator('.paper').evaluateAll((rows) =>
      rows.flatMap((row) => {
        const center = (el) => {
          const rect = el.getBoundingClientRect()
          return (rect.left + rect.right) / 2
        }
        const heads = row.querySelectorAll('.vf-notehead path')
        return [...row.querySelectorAll('button[data-note]')].flatMap((button, i) => {
          if (!button.dataset.practice) return []
          const x = center(heads[i])
          return [Math.abs(center(button) - x), Math.abs(center(button.querySelector('.digit')) - x)]
        })
      }),
    )
    assert(
      offsets.length === 8 && offsets.every((delta) => delta < 1),
      `preview buttons and digits must align with the staff at ${width}px: ${offsets}`,
    )
    const overflow = await page
      .locator('main,.paper-scroll,.tool-dock,.tool-scroll,.tool-bottom,.practice-area,.transport')
      .evaluateAll((nodes) =>
        nodes.filter((node) => node.scrollWidth > node.clientWidth + 2).map((node) => node.className),
      )
    assert.deepEqual(overflow, [])
    await shot('practice-tools-' + width)
    if (width === 940) compactLayout = layout
    else {
      await click('返回跟谱控制')
      assert.deepEqual(await practiceLayout(page), layout)
    }
  }

  const drill = page.getByRole('region', { name: '专项练习', exact: true })
  const action = (name) => drill.getByRole('button', { name, exact: true })
  async function checkControls() {
    const overflow = await drill.evaluate((region) => {
      const nodes = [
        region,
        ...region.querySelectorAll(
          '.drill-context,.drill-buttons,.transport,.transport-aux,.play-options',
        ),
      ]
      const buttons = [...region.querySelectorAll('button')].filter((button) => {
        const box = button.getBoundingClientRect()
        return box.left < -1 || box.right > innerWidth + 1
      })
      return [
        ...nodes
          .filter((node) => node.scrollWidth > node.clientWidth + 2)
          .map((node) => node.className),
        ...buttons.map((button) => button.textContent.trim()),
      ]
    })
    assert.deepEqual(overflow, [], 'all drill controls must fit at 940px')
  }
  async function startDrill(fromPaper = false) {
    if (fromPaper) {
      await paper.focus()
      await page.keyboard.press('Space')
    } else {
      await click('开始局部练')
    }
    await dock.waitFor({ state: 'hidden' })
    await drill.waitFor()
    await action('暂停练习').waitFor()
    await checkControls()
  }
  async function pauseDrill() {
    await action('暂停练习').click()
    await action('继续练习').waitFor()
    await checkControls()
  }
  async function saveDifficulty(index) {
    await action('留作难点').click()
    await action('已存难点').waitFor()
    assert(await action('已存难点').isDisabled())
    await note(index).locator('.bookmark-flag.difficult').waitFor()
  }
  async function returnDrill() {
    await action('回原位置').click()
    await drill.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: '开始练习', exact: true }).waitFor()
    await checkOriginal()
  }
  async function checkLoop(count, rest) {
    await click('循环设置')
    assert.equal(await field('循环遍数').inputValue(), count)
    assert.equal(await field('每遍间隔').inputValue(), rest)
    await page.keyboard.press('Escape')
  }

  await field('跟谱速度').fill('61')
  await field('专项遍数').selectOption('twice')
  await startDrill()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  await pauseDrill()
  assert.deepEqual(await practiceLayout(page), compactLayout)
  assert.deepEqual(await selected(), [5, 6, 7, 8])
  assert(await action('回原位置').isVisible())
  assert(await field('循环').isChecked())
  await checkLoop('2', '2')
  await shot('practice-tools-local')
  await click('循环设置')
  await field('循环遍数').selectOption('5')
  await field('每遍间隔').selectOption('2')
  await page.keyboard.press('Escape')
  await saveDifficulty(6)
  await action('接回原句试一次').click()
  await action('暂停练习').waitFor()
  await checkControls()
  assert.deepEqual(await selected(), originalRange.slice(0, 14))
  await returnDrill()
  assert(await field('循环').isChecked())
  await checkLoop('3', '2')

  // Save another target with different settings. The chain must use the actual
  // target notes, without the extra beats used to approach and leave each one.
  await click('练这一处')
  await dock.waitFor()
  assert.deepEqual(await indices('[data-practice="target"]'), originalRange)
  await revealNote(11)
  await note(11).click()
  assert.deepEqual(await indices('[data-practice="target"]'), [10, 11])
  await field('跟谱速度').fill('68')
  await startDrill(true)
  await pauseDrill()
  assert.equal(await field('循环').isChecked(), false)
  await saveDifficulty(10)
  await returnDrill()

  await click('练习工具')
  await dock.getByText(/难点书签\s*·\s*2\s*处/).click()
  await click('串练全部难点')
  assert.equal(await field('跟谱速度').inputValue(), '61')
  await startDrill()
  assert.deepEqual(await selected(), [6, 7])
  assert.match(await action('速度设置').innerText(), /61\s*BPM/)
  await pauseDrill()
  assert(await field('循环').isChecked())
  await checkLoop('5', '2')
  await shot('practice-tools-chain')
  await action('下一段').click()
  await action('暂停练习').waitFor()
  assert.deepEqual(await selected(), [10, 11])
  assert.match(await action('速度设置').innerText(), /68\s*BPM/)
  await pauseDrill()
  assert.equal(await field('循环').isChecked(), false)
  assert(await action('下一段').isHidden())
  await returnDrill()
  assert(await field('循环').isChecked())
  await checkLoop('3', '2')

  await click('练习工具')
  await click('分段练习')
  await click('逐句累加')
  await startDrill()
  await pauseDrill()
  assert.deepEqual(await selected(), originalRange.slice(0, 7))
  await action('再加一句').click()
  await pauseDrill()
  assert.deepEqual(await selected(), originalRange.slice(0, 14))
  await returnDrill()

  // A manual breath belongs to the note picked in the dock, not the playback cursor.
  await click('练习工具')
  await click('乐器辅助')
  assert.deepEqual(await practiceLayout(page), compactLayout)
  await revealNote(4)
  await note(4).click()
  await click('在此音前换气')
  await dock.getByRole('button', { name: '取消换气点' }).waitFor()
  assert.match(await note(4).getAttribute('title'), /此音前换气/)
  await checkOriginal()
  await click('取消换气点')
  await dock.getByRole('button', { name: '在此音前换气' }).waitFor()
  assert.doesNotMatch(await note(4).getAttribute('title'), /此音前换气/)
  await click('返回跟谱控制')
  await checkOriginal()
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('切换浅色')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await click('点谱选段')
  await note(6).click()
  await note(7).click()
  await click('练这一处')
  await checkSeam()
  assert.match(await dock.innerText(), /原选段外/)
  await click('试听片段')
  await click('停止试听')
  assert.deepEqual(await selected(), [6, 7])
  await shot('practice-tools-light')
  await field('跟谱速度').fill('200')
  await startDrill()
  await action('再练一次').waitFor({ timeout: 8000 })
  assert.match(await drill.innerText(), /已练 1 遍/)
  await action('按进入前速度试').click()
  assert.match(await drill.innerText(), /含原选段外的音/)
  await action('取消').click()
  assert.deepEqual(await selected(), [5, 6, 7, 8])
  await action('按进入前速度试').click()
  await action('确认练习').click()
  await action('暂停练习').waitFor()
  assert.match(await action('速度设置').innerText(), new RegExp(originalTempo + '\\s*BPM'))
  assert.deepEqual(await selected(), originalRange.slice(0, 14))
  await action('回原位置').click()
  assert.deepEqual(await selected(), [6, 7])
  assert.equal(await field('跟谱速度').inputValue(), originalTempo)
  assert.equal(await page.evaluate(() => window.inputRequests), 0)
  assert.deepEqual(errors, [])
}
