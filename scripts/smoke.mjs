import { standActions } from './stand-actions.mjs'
import { captureSmoke, nativeSmoke } from './capture-smoke.mjs'
import { sampleSmoke } from './sample-smoke.mjs'
import { toneSmoke } from './tone-smoke.mjs'
import { chromium } from 'playwright'
import { join } from 'node:path'
import { serveBuild } from './smoke-server.mjs'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'

const out = 'test-results'
await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--mute-audio'],
})
let server
try {
  server = await serveBuild()
  const context = await browser.newContext({ viewport: { width: 1220, height: 806 } })
  const page = await context.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => {
    console.log(e.message)
    errors.push(e.message)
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
  await server.open(page)
  const click = standActions(page)
  const shot = async (name) =>
    page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' })
  await page.locator('.score-library').waitFor()
  if (process.env.SCOREALONG_SLICE) {
    if (process.env.SCOREALONG_SLICE === 'languages')
      await (await import('./languages-smoke.mjs')).languageSmoke(page, shot)
    else if (process.env.SCOREALONG_SLICE === 'creation')
      await (await import('./creation-smoke.mjs')).creationSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'harmonicaNotation')
      await (await import('./harmonica-notation-smoke.mjs')).harmonicaNotationSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'registerMigration')
      await (await import('./register-migration-smoke.mjs')).registerMigrationSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'composition')
      await (await import('./composition-smoke.mjs')).compositionSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'harmony')
      await (await import('./composition-harmony-smoke.mjs')).harmonySmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'compositionReturn')
      await (await import('./composition-return-smoke.mjs')).returnSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'compositionAcceptance')
      await (await import('./composition-acceptance-smoke.mjs')).acceptanceSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'earTraining')
      await (await import('./ear-training-smoke.mjs')).earTrainingSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'practiceSound')
      await (await import('./practice-sound-smoke.mjs')).practiceSoundSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'steadyControls')
      await (await import('./steady-controls-smoke.mjs')).steadyControlsSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'practiceHistory')
      await (await import('./practice-history-smoke.mjs')).practiceHistorySmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'practiceTools')
      await (await import('./practice-tools-smoke.mjs')).practiceToolsSmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'editorLibrary')
      await (await import('./editor-library-smoke.mjs')).editorLibrarySmoke(page, click, shot)
    else if (process.env.SCOREALONG_SLICE === 'library')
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
    else if (process.env.SCOREALONG_SLICE === 'metronome')
      await (await import('./metronome-smoke.mjs')).metronomeSmoke(page, click, shot)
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
  server?.close()
  await browser.close()
}
