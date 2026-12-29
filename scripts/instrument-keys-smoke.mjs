import assert from 'node:assert/strict'

export async function instrumentKeysSmoke(page, click, shot) {
  await click('虚拟乐器')
  const keys = page.keyboard
  const pitch = async () => (await page.locator('.reading strong').innerText()).replaceAll('♯', '#')
  const quiet = () => page.waitForFunction(() => window.voices === 0)
  const pressed = () => page.locator('.instrument button.held')
  const starts = () => page.evaluate(() => window.starts)
  await page.evaluate(() => {
    window.voices = window.starts = 0
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.voices++
      window.starts++
      this.addEventListener('ended', () => window.voices--, { once: true })
      return start.apply(this, args)
    }
  })
  const capture = async (name) => {
    await shot('keymap-' + name)
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name)
    const clipped = await page.locator('.instrument kbd').evaluateAll((caps) =>
      caps
        .filter((k) => {
          const box = k.getBoundingClientRect(),
            host = k.closest('.instrument').getBoundingClientRect()
          return (
            box.left < host.left ||
            box.right > host.right ||
            box.top < host.top ||
            box.bottom > host.bottom ||
            k.scrollWidth > k.clientWidth + 1
          )
        })
        .map((k) => k.innerText),
    )
    assert.deepEqual(clipped, [], name)
    const wrapped = await page
      .locator('.readout h3, .readout .preview')
      .evaluateAll((nodes) =>
        nodes.filter((node) => node.getBoundingClientRect().height > 38).map((node) => node.innerText),
      )
    assert.deepEqual(wrapped, [], name + ' readout header should fit a single line')
  }
  assert.equal(await page.locator('.notes kbd').count(), 24)
  const tip = page.locator('#hole-tip')
  await click('孔位与推键说明')
  assert.match((await tip.innerText()).replaceAll('♯', '#'), /1 孔吹.*C4.*C#4/)
  await click('孔位与推键说明')
  assert(await tip.isHidden())
  await keys.press('Shift+Digit1')
  await page.waitForFunction(() => window.starts === 1)
  await quiet()
  assert.equal(await pitch(), 'C4')
  await keys.down('KeyQ')
  assert.equal(await pitch(), 'D4')
  await page.waitForFunction(() => window.voices === 1)
  await keys.down('KeyQ')
  assert.equal(await starts(), 2)
  await keys.down('Shift')
  assert.equal(await pitch(), 'D#4')
  assert.equal(await pressed().getAttribute('aria-label'), '1 孔吸')
  await capture('harp')
  await keys.up('Shift')
  assert.equal(await pitch(), 'D4')
  await keys.down('Digit4')
  assert.equal(await pitch(), 'C5')
  await keys.up('Digit4')
  assert.equal(await pitch(), 'D4')
  await keys.up('KeyQ')
  await quiet()
  await keys.press('KeyS')
  await keys.press('BracketRight')
  assert.equal(await pitch(), 'C7')
  assert.match(await page.locator('.notes .picked').getAttribute('title'), /12 孔.*吸气.*按下推键.*C7/)
  await keys.press('KeyS')
  assert.equal(await pitch(), 'B6')
  await keys.press('ArrowLeft')
  assert.equal(await page.locator('.notes .picked').getAttribute('aria-label'), '11 孔吸')
  await keys.press('ArrowUp')
  assert.equal(await page.locator('.notes .picked').getAttribute('aria-label'), '11 孔吹')
  await click('偏好设置')
  await page
    .locator('.pitch-fields select')
    .filter({ has: page.locator('option', { hasText: 'D7' }) })
    .selectOption({ label: 'D7' })
  await click('虚拟乐器')
  await keys.down('Shift')
  await keys.down('BracketRight')
  assert.equal(await pitch(), 'D7')
  assert.match(await page.locator('.notes .picked').getAttribute('title'), /12 孔.*吸气.*按下推键.*D7/)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  assert.equal(await pitch(), 'B6')
  assert.equal(await pressed().count(), 0)
  await keys.up('BracketRight')
  await keys.up('Shift')
  await quiet()
  await page.setViewportSize({ width: 940, height: 660 })
  await click('切换浅色')
  await keys.press('Digit1')
  await capture('harp-940')
  await click('孔位与推键说明')
  assert(await tip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await click('孔位与推键说明')
  await click('钢琴')
  assert.equal(await page.locator('.keys kbd').count(), 25)
  await keys.down('KeyZ')
  await keys.down('KeyC')
  await keys.down('KeyB')
  assert.equal(await pitch(), 'G4')
  assert.equal(await pressed().count(), 3)
  assert.match(await page.locator('.sounding-notes').innerText(), /C4.*E4.*G4/)
  await page.waitForFunction(() => window.voices === 3)
  await capture('piano-940')
  await keys.up('KeyB')
  await page.waitForFunction(() => window.voices === 2)
  assert.equal(await pitch(), 'E4')
  await keys.up('KeyZ')
  await keys.up('KeyC')
  await quiet()
  await keys.press('KeyS')
  assert.equal(await pitch(), 'C#4')
  await keys.press('Digit2')
  assert.equal(await pitch(), 'C#5')
  await keys.press('KeyI')
  assert.equal(await pitch(), 'C6')
  await keys.press('Minus')
  await keys.press('KeyZ')
  assert.equal(await pitch(), 'C3')
  await keys.press('Minus')
  await click('低八度')
  const piano = page.locator('.instrument .keys')
  const full = page.getByRole('button', { name: '88 键', exact: true })
  assert(await page.getByRole('button', { name: '低八度', exact: true }).isDisabled())
  assert.equal(await piano.locator('button').count(), 28)
  for (const [code, note] of [
    ['Comma', 'A0'],
    ['KeyL', 'A♯0'],
    ['Period', 'B0'],
    ['KeyZ', 'C1'],
    ['KeyI', 'C3'],
  ]) {
    await keys.down(code)
    assert.equal(await pressed().getAttribute('aria-label'), note)
    assert.equal(await pitch(), note.replace('♯', '#'))
    await keys.up(code)
  }
  await capture('piano-low-940')
  await full.click()
  assert.equal(await full.getAttribute('aria-pressed'), 'true')
  await capture('piano-full-940')
  // Check the actual left-to-right arrangement, including black keys and both endpoints.
  const labels = await piano.locator('button').evaluateAll((buttons) =>
    buttons
      .map((button) => {
        const box = button.getBoundingClientRect()
        return { name: button.getAttribute('aria-label'), center: box.left + box.width / 2 }
      })
      .sort((a, b) => a.center - b.center)
      .map((key) => key.name),
  )
  const octave = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
  assert.deepEqual(labels, [
    'A0',
    'A♯0',
    'B0',
    ...Array.from({ length: 7 }, (_, i) => octave.map((n) => n + (i + 1))).flat(),
    'C8',
  ])
  assert.equal(await piano.locator('button.black').count(), 36)
  await piano.getByRole('button', { name: 'A0', exact: true }).click()
  assert.equal(await pitch(), 'A0')
  for (let i = 0; i < 5; i++) await keys.press('Equal')
  assert(await page.getByRole('button', { name: '高八度', exact: true }).isDisabled())
  await keys.press('KeyI')
  assert.equal(await pitch(), 'C8')
  assert.equal(await piano.locator('.selected').getAttribute('aria-label'), 'C8')
  await full.click()
  assert.equal(await piano.locator('button').count(), 25)
  assert.equal(await piano.locator('.selected').getAttribute('aria-label'), 'C8')
  await keys.press('Minus')
  await keys.press('Minus')
  await quiet()
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('切换深色')
  await capture('piano')
  await keys.down('KeyX')
  await keys.press('Meta+k')
  await page.getByLabel('全局搜索').waitFor()
  await keys.up('KeyX')
  await quiet()
  const before = await starts()
  await keys.type('Qwerty123')
  assert.equal(await starts(), before)
  await keys.press('Escape')
  await page.locator('.command').waitFor({ state: 'detached' })
  await page.getByLabel('试听音色', { exact: true }).focus()
  await keys.press('KeyZ')
  await page.getByLabel('试听音色', { exact: true }).blur()
  await keys.press('Alt+KeyZ')
  await keys.press('Control+KeyZ')
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', isComposing: true }))
  })
  assert.equal(await starts(), before)
  await click('吉他')
  await click('Drop D')
  await keys.down('Digit6')
  assert.equal(await pitch(), 'D2')
  await keys.down('KeyW')
  assert.equal(await pitch(), 'D#2')
  await keys.up('Digit6')
  assert.equal(await pressed().count(), 1)
  await keys.down('Digit1')
  assert.equal(await pressed().count(), 2)
  assert.equal(await pitch(), 'E4')
  await capture('guitar')
  await keys.up('Digit1')
  await keys.up('KeyW')
  await quiet()
  await keys.press('Digit6')
  await keys.press('Backslash')
  assert.equal(await pitch(), 'D3')
  await keys.press('ArrowUp')
  await keys.press('KeyQ')
  assert.equal(await pitch(), 'A2')
  await click('2 弦 1 品 C4')
  await keys.press('KeyE')
  assert.equal(await pitch(), 'C#4')
  await page.setViewportSize({ width: 940, height: 660 })
  await click('切换浅色')
  await capture('guitar-940')
  await click('电脑键盘')
  await quiet()
  assert.equal(await page.locator('.instrument kbd').count(), 0)
  await keys.press('Digit6')
  assert.equal(await pitch(), 'C#4')
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.neck').waitFor()
  assert.equal(await page.locator('.instrument kbd').count(), 0)
  await click('电脑键盘')
  await keys.down('KeyW')
  await keys.press('Meta+5')
  await keys.up('KeyW')
  await click('钢琴')
  assert.equal(await page.locator('.keys kbd').count(), 0)
  const current = await page.getByLabel('查看音名').inputValue()
  await keys.press('KeyZ')
  assert.equal(await page.getByLabel('查看音名').inputValue(), current)
  await click('虚拟乐器')
  await keys.down('Digit1')
  await keys.press('Escape')
  assert.equal(await pressed().count(), 0)
  await keys.up('Digit1')
  assert.equal(await page.evaluate(() => localStorage.getItem('studio.preview.history')), null)
}
