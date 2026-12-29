import assert from 'node:assert/strict'
import { pianoGuideSmoke } from './piano-guide-smoke.mjs'

// A two-bar finger exercise repeated eight times, with enough systems to scroll.
const noteLetter = ['C', 'D', 'E', 'F', 'G', 'F', 'E', 'D']
const bars = Array.from(
  { length: 16 },
  (_, i) =>
    '<measure number="' +
    (i + 1) +
    '">' +
    (i === 0
      ? '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="80"/></direction>'
      : '') +
    noteLetter
      .slice((i % 2) * 4, (i % 2) * 4 + 4)
      .map(
        (n) =>
          '<note><pitch><step>' +
          n +
          '</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>',
      )
      .join('') +
    '</measure>',
)
const data = Buffer.from('<score-partwise><part id="P1">' + bars.join('') + '</part></score-partwise>')

async function layout(page, instrument = 'piano') {
  return page.evaluate(async (instrument) => {
    await document.fonts.ready
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const box = (selector) => {
      const el = document.querySelector(selector)
      if (!el) throw Error('Missing control: ' + selector)
      const { x, y, width, height } = el.getBoundingClientRect()
      if (width <= 0 || height <= 0 || x < 0 || x + width > innerWidth + 1 || y + height > innerHeight)
        throw Error('Clipped: ' + selector)
      return { x, y, width, height }
    }
    const keys = {
      header: '.score-head',
      bookmark: '.bookmark-actions',
      sing: '.score-head [aria-label="用这首谱练唱"]',
      instrument: '.object-picker',
      sheet: '.paper-scroll',
      keyboard: '.stand .mini-' + instrument,
      dock: '.practice-area',
      previous: '.range-row [aria-label="上一句"]',
      next: '.range-row [aria-label="下一句"]',
      scope: '.range-row .scope',
      result: '.range-row .results',
      start: '.transport .start',
      stop: '.transport .finish',
      reset: '.transport .restart',
      demo: '.transport .demo',
      speed: '.transport .speed .value',
      guide: '.transport [aria-label="示范音"]',
      backing: '.transport [aria-label="伴奏"]',
      metro: '.transport .metro',
      loop: '.transport .repetition',
      record: '.input-actions > :first-child',
      score: '.mic-choice',
    }
    return Object.fromEntries(Object.entries(keys).map(([key, selector]) => [key, box(selector)]))
  }, instrument)
}
async function systems(page) {
  return page.locator('.paper-scroll').evaluate((view) => {
    const box = view.getBoundingClientRect()
    return [...view.querySelectorAll('.paper-system .paper')].filter((row) => {
      const r = row.getBoundingClientRect()
      return r.top >= box.top - 1 && r.bottom <= box.bottom + 1
    }).length
  })
}
export async function steadyControlsSmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const title = '五指练习'.repeat(12) + '.musicxml'
  await field('选择 MusicXML').setInputFiles({ name: title, mimeType: 'application/xml', buffer: data })
  await field('跟谱对象').selectOption('piano')
  await field('五线谱').check()
  await field('简谱').check()
  await page.locator('.vf-stavenote').first().waitFor()
  await field('曲谱练习模式').selectOption('beat')
  const heading = page.locator('.score-title h2')
  assert.equal(await heading.getAttribute('title'), title)
  assert.equal(await heading.innerText(), title.slice(0, -9))
  for (const [width, height] of [
    [1220, 806],
    [940, 660],
    [1896, 1000],
  ]) {
    await page.setViewportSize({ width, height })
    await button('全曲').waitFor()
    const base = await layout(page)
    const stable = async (state) => assert.deepEqual(await layout(page), base, width + 'px · ' + state)
    assert.equal(base.dock.height, 102)
    for (const key of [
      'start',
      'stop',
      'reset',
      'demo',
      'speed',
      'guide',
      'backing',
      'metro',
      'loop',
      'record',
      'score',
    ]) {
      assert.equal(base[key].height, 40, key + ' height')
      assert.equal(base[key].y, base.start.y, key + ' alignment')
    }
    if (width === 1220) {
      await click('保存曲谱')
      await button('保存这段练习').waitFor()
      await stable('save')
    }
    await shot('steady-' + width)
    if (width === 940) {
      await click('练习工具')
      const tool = await page.locator('.tool-dock').boundingBox()
      assert(tool.y + tool.height <= base.keyboard.y)
      await page.keyboard.press('Escape')
      await stable('tools closed')
      await field('迷你键盘').uncheck()
      assert.deepEqual(await page.locator('.practice-area').boundingBox(), base.dock)
      await field('迷你键盘').check()
      await stable('keyboard restored')
    }
    await click('示范音')
    await stable('voice enabled')
    await click('示范音')
    for (const mode of ['free', 'wait', 'ramp', 'beat']) {
      await field('曲谱练习模式').selectOption(mode)
      await stable(mode)
    }
    await click('开麦评分')
    await stable('scoring')
    if (width === 940) assert((await systems(page)) >= 2)
    await click('开始评分')
    await page.locator('.judge .notice').filter({ hasText: '麦克风未获授权' }).waitFor()
    await stable('permission denied')
    if (width === 940) assert((await systems(page)) >= 2)
    await page.locator('.judge .notice').click()
    await click('改为免麦跟练')
    assert(await button('开始练习').isVisible())
    assert(!(await field('录下本次练习').isChecked()))
    await stable('without microphone')
    await field('跟谱速度').fill('49')
    await click('点谱选段')
    await page.locator('.paper button[data-note="1"]').click()
    await stable('range selection')
    await page.keyboard.press('Escape')
    await button('全曲').waitFor()
    await click('开始练习')
    await button('暂停').waitFor()
    await stable('playing')
    await click('暂停')
    await stable('paused')
    await click('回到起点')
    const { x, y, width: w, height: h } = base.next
    // Do not re-locate the button. One click used to insert a sibling at the old hit point.
    for (let i = 1; i <= 8; i++) {
      await page.mouse.click(x + w / 2, y + h / 2)
      const first = 2 * Math.min(i, 7) + 1
      await button('第 ' + first + '–' + (first + 1) + ' 小节').waitFor()
      await stable('next ' + i)
    }
    assert(await button('下一句').isDisabled())
    await click('上一句')
    await click('分句慢练')
    assert.equal(await field('跟谱速度').inputValue(), '49', 'do not speed up a slow practice')
    await stable('slow practice')
    await click('自由练习')
    await click('恢复全曲')
    await field('跟谱速度').fill('80')
    await click('回到起点')
    await stable('restore')
    if (width <= 1220) {
      for (const [id, name] of [
        ['harmonica', '迷你口琴'],
        ['guitar', '迷你指板'],
      ]) {
        await field('跟谱对象').selectOption(id)
        const view = await layout(page, id)
        assert.deepEqual(view.dock, base.dock)
        assert(view.sheet.y + view.sheet.height <= view.keyboard.y + 1)
        assert(view.keyboard.y + view.keyboard.height <= view.dock.y + 1)
        assert((await systems(page)) >= 2, id + ' systems at ' + width)
        await shot('steady-' + id + '-' + width)
        await field(name).uncheck()
        assert.deepEqual(await page.locator('.practice-area').boundingBox(), base.dock)
        await field(name).check()
        if (id === 'guitar') {
          await page.locator('.paper button[data-note="2"]').click() // E4, open first string.
          await page.locator('.mini-guitar .active[data-string="1"][data-fret="0"]').waitFor()
          await click('回到起点')
        }
      }
      await field('跟谱对象').selectOption('piano')
      await stable('instrument restored')
    }
  }
  await pianoGuideSmoke(page, click)
}
