import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const site = 'https://example.test/score-along/'
const releases = 'https://github.com/chengjie/score-along/releases'
const api = 'https://api.github.com/repos/chengjie/score-along'
const both = ['arm64', 'x86_64']
function release(version = '1.0.9', chips = both) {
  return {
    tag_name: 'v' + version,
    draft: false,
    prerelease: false,
    assets: chips.map((chip) => {
      const name = 'ScoreAlong-' + version + '-' + chip + '.dmg'
      return {
        name,
        state: 'uploaded',
        size: 65536,
        size: 1024,
        browser_download_url: releases + '/download/v' + version + '/' + name,
      }
    }),
  }
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
async function check({
  data = release(),
  arch,
  platform = 'macOS',
  expected,
  available = both,
  noScript,
}) {
  const page = await browser.newPage({
    javaScriptEnabled: !noScript,
    reducedMotion: 'reduce',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
  })
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(
    ({ arch, platform }) => {
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel' })
      Object.defineProperty(navigator, 'userAgentData', {
        value: arch && {
          platform,
          mobile: false,
          async getHighEntropyValues() {
            if (arch === 'denied') throw Error('unavailable')
            return { architecture: arch, bitness: '64' }
          },
        },
      })
    },
    { arch, platform },
  )
  // Serve only local files and fixtures. No request leaves the isolated browser.
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url === site) return route.fulfill({ path: 'website/index.html' })
    if (url === site + 'site.js' || url === site + 'styles.css')
      return route.fulfill({ path: 'website/' + url.slice(site.length) })
    if (url === api) return route.fulfill({ json: {} })
    if (url.startsWith(api + '/releases')) {
      requests.push(url)
      return data ? route.fulfill({ json: data }) : route.abort()
    }
    return route.abort()
  })
  await page.goto(site)
  if (!noScript) {
    await page.waitForFunction(() => /^(v\d|未能)/.test(document.querySelector('.notice').textContent))
    assert.deepEqual(requests, [api + '/releases/latest'])
  }
  const direct = expected && data.assets.find((a) => a.name.endsWith('-' + expected + '.dmg'))
  for (const language of noScript ? ['zh-CN'] : ['zh-CN', 'en', 'zh-CN']) {
    if ((await page.locator('html').getAttribute('lang')) !== language) await page.click('#language')
    assert.equal(await page.locator('#releases').getAttribute('href'), releases)
    assert.equal(await page.locator('.compat').getAttribute('href'), '#get')
    for (const link of ['.nav-get', '.menu-get']) {
      assert.equal(
        await page.locator(link).getAttribute('href'),
        direct?.browser_download_url ?? '#get',
      )
    }
    for (const chip of both) {
      const link = page.locator('[data-chip="' + chip + '"]')
      assert.equal(await link.isVisible(), available.includes(chip))
      const asset =
        available.includes(chip) && data.assets.find((a) => a.name.endsWith('-' + chip + '.dmg'))
      assert.equal(await link.getAttribute('href'), asset?.browser_download_url ?? null)
      assert.equal((await link.getAttribute('class')).includes('btn--primary'), chip === expected)
    }
    if (!arch && !noScript) {
      assert.match(await page.locator('.notice').innerText(), language === 'en' ? /Choose/ : /请选择/)
    }
    if (available.length === 1)
      assert.match(await page.locator('.notice').innerText(), language === 'en' ? /No / : /暂未提供/)
    for (const width of [1440, 1261, 1161, 1051, 981, 390, 320]) {
      await page.setViewportSize({ width, height: 820 })
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('#menu a')].every((a) => a.offsetHeight <= 44),
        ),
        language + ' ' + width,
      )
    }
  }
  assert.deepEqual(errors, [])
  await page.close()
}

try {
  await check({ arch: 'arm', expected: 'arm64' })
  await check({ arch: 'x86', expected: 'x86_64', data: release('1.0.10') })
  await check({}) // Safari on Apple silicon can advertise an Intel Mac.
  await check({ arch: 'denied' })
  await check({ arch: 'x86', platform: 'Windows' })
  await check({ arch: 'x86', data: release('1.0.8'), available: ['arm64'] })
  await check({
    arch: 'arm',
    data: release('1.0.8', ['arm64']),
    expected: 'arm64',
    available: ['arm64'],
  })
  await check({ arch: 'arm', data: release('1.0.9', ['x86_64']), available: ['x86_64'] })
  const empty = release()
  empty.assets[1].size = 0
  await check({ arch: 'x86', data: empty, available: ['arm64'] })
  const malformed = release()
  malformed.assets[0].state = 'new'
  malformed.assets[1].browser_download_url = 'https://example.test/other.dmg'
  malformed.assets.push(...release('1.0.8').assets)
  await check({ arch: 'arm', data: malformed, available: [] })
  await check({ arch: 'arm', data: { ...release(), prerelease: true }, available: [] })
  await check({ arch: 'arm', data: { ...release(), tag_name: 'v1.0.9-rc1' }, available: [] })
  await check({ arch: 'arm', data: null, available: [] })
  await check({ noScript: true, available: [] })
  console.log('Website download checks passed')
} finally {
  await browser.close()
}
