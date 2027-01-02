import assert from 'node:assert/strict'

export async function metronomeSmoke(page, click, shot) {
  const panel = page.locator('dialog[aria-label="节拍器"]')
  const mini = page.locator('section[aria-label="迷你节拍器"]')
  const open = page.locator('nav').getByRole('button', { name: '独立节拍器', exact: true })
  const button = (name, root = panel) => root.getByRole('button', { name, exact: true })
  const field = (name) => panel.getByLabel(name, { exact: true })
  const bpm = field('速度，单位 BPM')
  const meter = field('拍号')
  const division = field('每拍细分')
  const sound = field('节拍音色')
  const advanced = ['渐进提速', '间歇静音', '练习计时']
  async function showAdvanced() {
    if (!(await field('渐进提速').isVisible())) await button('进阶练习').click()
    await field('渐进提速').waitFor()
  }
  async function layouts(theme) {
    for (const [width, height] of [
      [940, 660],
      [1220, 806],
      [1728, 1117],
    ]) {
      await page.setViewportSize({ width, height })
      assert(
        await panel.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return (
            r.left >= 0 &&
            r.top >= 0 &&
            r.right <= innerWidth &&
            r.bottom <= innerHeight &&
            el.scrollWidth <= el.clientWidth + 1 &&
            el.scrollHeight <= el.clientHeight + 1
          )
        }),
        '节拍器超出窗口 ' + width,
      )
      await shot('metronome-' + theme + '-' + width)
    }
  }

  await open.click()
  await panel.waitFor()
  assert(await panel.evaluate((el) => el.matches(':modal')))
  assert.equal(await bpm.inputValue(), '96')
  assert.match(await meter.locator('option:checked').innerText(), /4\/4/)
  assert.match(await panel.innerText(), /65\s*%/)
  await button('第 1 拍，强').waitFor()
  await shot('metronome')
  const info = panel.locator('.info')
  assert.equal(await info.innerText(), '进阶练习')
  const advancedX = (await button('进阶练习').boundingBox()).x
  await meter.selectOption({ label: '6/8' })
  assert.match(await info.innerText(), /四分音符定速，八分音符打拍/)
  assert.equal((await button('进阶练习').boundingBox()).x, advancedX)
  await meter.selectOption({ label: '4/4' })

  // Inspect scheduled audio times without using the microphone or system output.
  await page.evaluate(() => {
    window.onsets = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (at, ...args) {
      window.onsets.push(at)
      return start.call(this, at, ...args)
    }
  })
  await button('开始').click()
  await page.waitForFunction(() => window.onsets.length >= 2)
  await panel.locator('button[aria-current="step"][aria-label^="第 2 拍"]').waitFor()
  assert.notEqual(await panel.locator('.needle').getAttribute('transform'), 'rotate(-47 175 120)')
  const [first, second] = await page.evaluate(() => window.onsets)
  assert(Math.abs(second - first - 60 / 96) < 0.002)
  await button('停止').click()
  await panel.evaluate((el) => {
    // Dispatch two taps 500 ms apart without depending on CI scheduling.
    const now = performance.now.bind(performance)
    try {
      for (const t of [100, 600]) {
        performance.now = () => t
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }))
      }
    } finally {
      performance.now = now
    }
  })
  assert.equal(await bpm.inputValue(), '120')
  await button('第 1 拍，强').click()
  assert(await button('第 1 拍，强').isHidden())
  await bpm.fill('108')
  await bpm.press('Tab')
  await meter.selectOption({ label: '3/4' })
  assert(await button('第 1 拍，强').isVisible())
  assert.equal(await panel.locator('button[aria-label^="第 4 拍，"]').count(), 0)
  await sound.selectOption({ label: '轻敲' })
  const single = await division.inputValue()
  await division.selectOption({ label: '二等分' })
  await division.selectOption(single)
  await showAdvanced()
  for (const label of ['不细分', '二等分', '三连音', '四等分', '不细分', '二等分'])
    await button('第 3 拍细分，' + label).click()
  await button('第 3 拍细分，三连音').waitFor()
  for (const name of advanced) await field(name).check()
  await layouts('night')
  await button('关闭节拍器').click()
  await panel.waitFor({ state: 'hidden' })
  await page.locator('.score-library').waitFor()
  await click('切换浅色')
  await page.reload()
  await page.locator('.score-library').waitFor()
  await page.keyboard.press('Meta+k')
  const search = page.locator('dialog').getByLabel('全局搜索', { exact: true })
  await search.fill('节拍器')
  await search.press('Enter')
  await panel.waitFor()
  assert.equal(await bpm.inputValue(), '108')
  assert.match(await meter.locator('option:checked').innerText(), /3\/4/)
  assert.equal(await sound.locator('option:checked').innerText(), '轻敲')
  await showAdvanced()
  await button('第 3 拍细分，三连音').waitFor()
  for (const name of advanced) assert(await field(name).isChecked(), name)
  await layouts('light')
  await meter.selectOption({ label: '6/8' })
  await button('第 4 拍，次强').waitFor()
  await button('第 6 拍细分，不细分').click()
  await division.selectOption({ label: '四等分' })
  await button('第 6 拍细分，四等分').waitFor()
  await field('提速间隔小节数').fill('1')
  await field('有声小节数').fill('1')
  await field('有声小节数').press('Tab')
  await panel.press('Space')
  await button('停止').waitFor()
  await panel.getByText(/第 2 小节.*静默/).waitFor()
  assert.equal(await bpm.inputValue(), '112')
  await shot('metronome-running')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert(await mini.isHidden())

  await page.setViewportSize({ width: 1220, height: 806 })
  await open.click()
  assert.equal(await bpm.inputValue(), '108')
  await button('开始').click()
  await button('迷你模式').click()
  await button('停止', mini).waitFor()
  assert(await panel.isHidden())
  await button('静音', mini).click()
  await button('恢复声音', mini).click()
  await button('第 6 拍，弱', mini).click()
  await button('第 6 拍，静音', mini).waitFor()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
  await button('停止', mini).waitFor()
  await shot('metronome-mini')
  await button('展开节拍器', mini).click()
  await button('停止').waitFor()
  await button('第 6 拍，静音').waitFor()
  await button('迷你模式').click()
  await click('我的曲谱')
  await click('打开入门谱例')
  await click('自由看谱')
  await button('停止', mini).waitFor()
  await page.setViewportSize({ width: 940, height: 660 })
  await click('专注看谱')
  await page.getByRole('button', { name: '退出看谱' }).waitFor()
  await shot('metronome-reading')
  assert(
    await mini.evaluate(
      (el) =>
        document.querySelector('main > .score').getBoundingClientRect().bottom <=
        el.getBoundingClientRect().top + 1,
    ),
    '迷你条不遮挡谱面和练习控制',
  )
  await click('退出看谱')
  await click('开始练习')
  await button('开始', mini).waitFor()
  assert(await button('开始', mini).isDisabled())
  await click('暂停')
  assert(await button('开始', mini).isEnabled())
  await button('关闭节拍器', mini).click()
  await mini.waitFor({ state: 'hidden' })
  await click('节拍器设置')
  assert.equal(await page.getByLabel('节拍音色', { exact: true }).inputValue(), 'wood')
}
