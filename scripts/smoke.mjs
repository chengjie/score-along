import { captureSmoke, nativeSmoke } from './capture-smoke.mjs'
import { sampleSmoke } from './sample-smoke.mjs'
import { toneSmoke } from './tone-smoke.mjs'
import { chromium } from 'playwright'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const out = 'test-results'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--mute-audio'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1220, height: 806 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => {
    console.log(e.message)
    errors.push(e.message)
  })
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== 'https://scorealong.local') return route.abort()
    const path = resolve('dist', '.' + (url.pathname === '/' ? '/index.html' : url.pathname))
    if (!path.startsWith(resolve('dist') + '/')) return route.abort()
    return route.fulfill({ path })
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          throw new DOMException('blocked', 'NotAllowedError')
        },
      },
    })
  })
  await page.goto('https://scorealong.local/')
  const click = (text) => page.getByRole('button', { name: text, exact: true }).click()
  const shot = async (name) =>
    page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' })
  await page.locator('.score-library').waitFor()
  if (process.env.SCOREALONG_SLICE) {
    if (process.env.SCOREALONG_SLICE === 'library')
      await (await import('./score-library-smoke.mjs')).scoreLibrarySmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'encyclopedia')
      await (await import('./encyclopedia-smoke.mjs')).encyclopediaSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'register')
      await (await import('./score-register-smoke.mjs')).scoreRegisterSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'vocalImport')
      await (await import('./vocal-import-smoke.mjs')).vocalImportSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'vocal')
      await (await import('./vocal-smoke.mjs')).vocalSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'rhythm')
      await (await import('./score-rhythm-smoke.mjs')).scoreRhythmSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'phrase')
      await (await import('./score-phrase-smoke.mjs')).scorePhraseSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'phraseRecording')
      await (await import('./phrase-recording-smoke.mjs')).phraseRecordingSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'reading')
      await (await import('./score-reading-smoke.mjs')).scoreReadingSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'keys')
      await (await import('./instrument-keys-smoke.mjs')).instrumentKeysSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'notationImport')
      await (await import('./notation-import-smoke.mjs')).notationImportSmoke(page, click)
    else if (process.env.SCOREALONG_SLICE === 'notationDisplay')
      await (await import('./notation-display-smoke.mjs')).notationDisplaySmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'tools')
      await (await import('./four-smoke.mjs')).toolsSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'platform')
      await (await import('./platform-smoke.mjs')).platformSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'import')
      await (await import('./score-smoke.mjs')).scoreSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'input')
      await (await import('./acceptance.mjs')).acceptance(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'staff')
      await (await import('./staff-smoke.mjs')).staffSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'flow')
      await (await import('./flow-smoke.mjs')).flowSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'scoreSession')
      await (await import('./score-session-smoke.mjs')).scoreSessionSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'revision')
      await (await import('./score-revision-smoke.mjs')).scoreRevisionSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'colors')
      await (await import('./colors.mjs')).colors(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'capture') {
      await captureSmoke(page, click, shot)
      await nativeSmoke(page, click, shot)
    } else if (process.env.SCOREALONG_SLICE === 'sample') {
      await click('虚拟乐器')
      await sampleSmoke(page, click)
    } else if (process.env.SCOREALONG_SLICE === 'tone') {
      await click('虚拟乐器')
      await toneSmoke(page, click, shot)
    } else throw Error('Unknown test slice')
    assert.deepEqual(errors, [])
    console.log('Stage checks passed', process.env.SCOREALONG_SLICE)
  } else {
    await (await import('./flow-smoke.mjs')).flowSmoke(page, click, shot)
    assert.deepEqual(errors, [])
    console.log('Score workspace checks passed')
  }
} finally {
  await browser.close()
}
