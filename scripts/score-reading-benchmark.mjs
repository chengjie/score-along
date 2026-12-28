// Run against the production build. Use the same browser and viewport for
// comparisons. Timing is diagnostic only and does not gate the smoke tests.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { serveBuild } from './smoke-server.mjs'

const measure =
  '<measure><attributes><divisions>1</divisions></attributes>' +
  '<note><rest/><duration>1</duration></note>'.repeat(4) +
  '</measure>'
const buffer = Buffer.from('<score-partwise><part>' + measure.repeat(1250) + '</part></score-partwise>')

// Count requests for row geometry, not layout passes. Instrument only the
// benchmark page and include both offset-based and fractional measurements.
function observeRows() {
  Object.defineProperty(navigator, 'mediaDevices', { value: undefined })
  window.rowReads = 0
  const rect = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function () {
    if (this.classList.contains('paper-system')) window.rowReads++
    return rect.call(this)
  }
  for (const key of ['offsetTop', 'offsetHeight']) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
    Object.defineProperty(HTMLElement.prototype, key, {
      ...original,
      get() {
        if (this.classList.contains('paper-system')) window.rowReads++
        return original.get.call(this)
      },
    })
  }
}

async function exercise(paper) {
  async function frames(count) {
    for (let i = 0; i < count; i++) await new Promise(requestAnimationFrame)
  }
  function press(key) {
    paper.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }

  await frames(6)
  const counter = document.querySelector('.reader .page-group span').innerText
  const mounted = paper.querySelectorAll('.paper-system').length
  const samples = []
  // Include Vue's DOM update and the cursor check. Exclude the warm-up run,
  // animation frame delays and rasterization from the keyboard measurement.
  for (let run = 0; run < 6; run++) {
    const start = performance.now()
    for (let i = 0; i < 100; i++) {
      press(i % 2 ? 'ArrowLeft' : 'ArrowRight')
      await Promise.resolve()
      const current = paper.querySelector('[aria-current=true]')?.dataset.note
      if (current !== (i % 2 ? '0' : '1')) throw Error('Unexpected note ' + current)
    }
    if (run) samples.push(performance.now() - start)
  }
  await frames(4)
  window.rowReads = 0
  for (let i = 0; i < 8; i++) {
    const top = paper.scrollTop
    press('PageDown')
    await frames(4)
    if (paper.scrollTop <= top) throw Error('Page did not advance')
  }
  return {
    counter,
    mounted,
    readsForEightPages: window.rowReads,
    msPer100Moves: Number(samples.sort((a, b) => a - b)[2].toFixed(2)),
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--mute-audio'],
})
let server
try {
  server = await serveBuild()
  const measurements = []
  for (let run = 0; run < 3; run++) {
    const page = await browser.newPage({ viewport: { width: 940, height: 660 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(observeRows)
    await server.open(page)
    await page.locator('.score-library').waitFor()
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name: '长谱测量.musicxml',
      mimeType: 'application/xml',
      buffer,
    })
    const paper = page.locator('.paper-scroll')
    await paper.locator('[data-note="1"]').waitFor()
    await paper.focus()
    measurements.push(await paper.evaluate(exercise))
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.table(measurements)
} finally {
  server?.close()
  await browser.close()
}
