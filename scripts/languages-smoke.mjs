import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

export async function languageSmoke(page, shot) {
  const panel = page.locator('[data-language-panel]')
  const input = panel.locator('input[type=file]')
  const select = panel.locator('select')
  const settings = () => page.locator('aside .settings').click()
  const ready = (code) => page.locator('html[lang="' + code + '"]').waitFor()
  const confirm = () => panel.locator('button.primary').click()
  const json = async (value) =>
    input.setInputFiles({
      name: 'test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    })
  const main = page.locator('main')
  await settings()
  await ready('zh-Hans')
  assert.equal(await select.inputValue(), 'zh-Hans')
  assert.deepEqual(await select.locator('option').allTextContents(), [
    '简体中文',
    '繁體中文',
    'English',
  ])
  await select.selectOption('en')
  await ready('en')
  assert.match(await panel.innerText(), /Built in/)
  assert.equal(await panel.locator('button.link').count(), 0)
  assert.equal(await main.locator('h1').innerText(), 'Preferences')
  assert.equal(await select.inputValue(), 'en')
  assert.equal(await page.title(), 'ScoreAlong')
  const peer = await page.context().newPage()
  peer.setDefaultTimeout(4000)
  try {
    await peer.route('**/*', (route) =>
      new URL(route.request().url()).origin === new URL(page.url()).origin
        ? route.continue()
        : route.abort(),
    )
    await peer.goto(page.url())
    await peer.locator('.score-library').waitFor()
    await peer.locator('html[lang="en"]').waitFor()
    await peer.locator('aside nav button[aria-keyshortcuts="Meta+4"]').click()
    const harp = peer.locator('.tabs.instruments button').first()
    assert.equal((await harp.innerText()).trim(), 'Chromatic Harmonica')
    await select.selectOption('zh-Hant')
    await ready('zh-Hant')
    await peer.locator('html[lang="zh-Hant"]').waitFor()
    assert.equal(await main.locator('h1').innerText(), '偏好設定')
    assert.equal((await harp.innerText()).trim(), '半音階口琴')
    assert.equal(await peer.title(), 'ScoreAlong · 循譜')
  } finally {
    await peer.close()
  }
  await page.reload()
  await page.locator('.score-library').waitFor()
  await ready('zh-Hant')
  await settings()
  assert.equal(await select.inputValue(), 'zh-Hant')
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('studio.languages.v1'))), {
    active: 'zh-Hant',
    packs: [],
  })
  // A quota error must leave both the displayed language and selector intact.
  const restore = await page.evaluateHandle(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      throw new DOMException('quota', 'QuotaExceededError')
    }
    return () => {
      Storage.prototype.setItem = original
    }
  })
  try {
    await select.selectOption('en')
    assert.equal(await select.inputValue(), 'zh-Hant')
    assert.equal(await main.locator('h1').innerText(), '偏好設定')
    assert.match(await panel.getByRole('status').innerText(), /儲存/)
  } finally {
    await restore.evaluate((reset) => reset())
    await restore.dispose()
  }
  const partial = {
    schemaVersion: 1,
    locale: 'en',
    name: 'English',
    version: '2.0.0',
    messages: { navigation: { settings: 'Custom' } },
  }
  await json(partial)
  await panel.locator('button.link').last().click()
  assert.equal(await select.inputValue(), 'zh-Hant')
  await select.selectOption('en')
  await ready('en')
  assert.equal(await main.locator('h1').innerText(), 'Preferences')
  await json(partial)
  await confirm()
  await page.getByRole('heading', { name: 'Custom', exact: true }).waitFor()
  assert.match(await panel.innerText(), /Using built-in translations/)
  assert.equal((await page.locator('aside nav button').first().innerText()).trim(), 'My Scores')
  await json({ ...partial, messages: { navigation: { settings: '<script>alert(1)</script>' } } })
  await panel.getByText(/Invalid language pack/).waitFor()
  assert.equal(await main.locator('h1').innerText(), 'Custom')
  await panel.getByRole('button', { name: 'Restore built-in version' }).click()
  await confirm()
  await page.getByRole('heading', { name: 'Preferences', exact: true }).waitFor()
  assert.equal(await select.inputValue(), 'en')
  assert.equal(await panel.locator('button.link').count(), 0)
  for (const code of ['en', 'zh-Hant', 'zh-Hans']) {
    const pack = JSON.parse(await readFile('language-packs/' + code + '.json', 'utf8'))
    const nav = pack.messages.navigation
    await select.selectOption(code)
    await ready(code)
    for (const [width, height] of [
      [1220, 806],
      [940, 660],
    ]) {
      await page.setViewportSize({ width, height })
      await shot('languages-' + code + '-' + width)
      for (const [index, name] of [
        nav.library,
        nav.practice,
        nav.vocal,
        pack.messages.musicNav.library,
        nav.instruments,
        nav.theory,
        nav.earTraining,
      ].entries()) {
        const trigger = page.locator('aside nav button').nth(index)
        assert.equal((await trigger.innerText()).trim(), name)
        await trigger.click()
        await page
          .locator(index === 1 ? '.score-head.loaded' : 'main h1')
          .first()
          .waitFor()
        if (index === 1) await page.locator('.transport .start').waitFor()
        else assert.equal((await main.locator('h1').innerText()).trim(), name)
        await page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        )
        if (code === 'en') {
          const leftovers = await main.evaluate((el) =>
            [
              el.innerText,
              ...Array.from(el.querySelectorAll('[aria-label], [title], [placeholder]'), (n) =>
                ['title', 'aria-label', 'placeholder'].map((attr) => n.getAttribute(attr)).join(' '),
              ),
            ]
              .join('\n')
              .split('\n')
              .filter((x) => /\p{Script=Han}/u.test(x)),
          )
          assert.deepEqual(leftovers, [], name + ': ' + leftovers.slice(0, 4).join(', '))
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        if (name === pack.messages.musicNav.library && width === 940) {
          await page.getByRole('button', { name: pack.messages.app.expandSidebar }).click()
        }
      }
      await settings()
      await panel.waitFor()
    }
  }
  for (const code of ['en', 'zh-Hant', 'zh-Hans']) {
    const pack = JSON.parse(await readFile('language-packs/' + code + '.json', 'utf8'))
    await input.setInputFiles('language-packs/' + code + '.json')
    await confirm()
    await ready(code)
    await panel.getByRole('button', { name: pack.messages.language.restore }).click()
    await confirm()
    assert.equal(await select.inputValue(), code)
    assert.equal(await panel.locator('button.link').count(), 0)
    assert.equal(await select.locator('option').count(), 3)
  }
  await json({ ...partial, locale: 'fr', name: 'Français' })
  await ready('fr')
  await panel.getByRole('button', { name: '删除语言包' }).click()
  await confirm()
  await ready('zh-Hans')
  assert.equal(await select.locator('option').count(), 3)
}
