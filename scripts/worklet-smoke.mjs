import { standActions } from './stand-actions.mjs'
import { chromium } from 'playwright'
import { serveBuild } from './smoke-server.mjs'
import { vocalSmoke } from './vocal-smoke.mjs'
import { phraseRecordingSmoke } from './phrase-recording-smoke.mjs'
import { captureSmoke } from './capture-smoke.mjs'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--mute-audio'],
})
let server
try {
  server = await serveBuild()
  const errors = []
  async function session() {
    const page = await browser.newPage({ viewport: { width: 1220, height: 806 } })
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      AudioContext.prototype.createScriptProcessor = () => {
        throw new Error('Worklet required')
      }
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
    return { page, click }
  }
  // The phrase flow saves a take. Give it its own browser storage so the
  // singing test can still verify nothing was saved before its first review.
  const phrase = await session()
  await phraseRecordingSmoke(phrase.page, phrase.click, async () => {}, true)
  await phrase.page.close()
  const { page, click } = await session()
  await captureSmoke(page, click, async () => {})
  // A late stream ending should still allow review, never an automatic save.
  await click('偏好设置')
  await click('音色采集')
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext()
      await ctx.resume()
      const bus = ctx.createMediaStreamDestination()
      const tone = ctx.createOscillator()
      tone.frequency.value = 440 * 2 ** (-9 / 12)
      const gain = ctx.createGain()
      gain.gain.value = 0.1
      tone.connect(gain).connect(bus)
      tone.start(ctx.currentTime + 1.1)
      window.testTrack = bus.stream.getAudioTracks()[0]
      return bus.stream
    }
  })
  await click('开始录制')
  await page.locator('.capture .guide').getByText('可以停气', { exact: true }).waitFor()
  await page.evaluate(() => window.testTrack.dispatchEvent(new Event('ended')))
  await page.getByText(/已检测前 .*连续录音/).waitFor()
  await page.getByRole('button', { name: '保存单音' }).waitFor()
  assert.equal(await page.locator('.matrix .filled').count(), 0)
  await click('放弃本次')
  // A permission grant can arrive after the capture page has unmounted.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () =>
      new Promise((resolve) => {
        window.grant = () => {
          window.late = new AudioContext().createMediaStreamDestination().stream
          resolve(window.late)
        }
      })
  })
  await click('开始录制')
  await page.waitForFunction(() => window.grant !== undefined)
  await click('虚拟乐器')
  await click('放弃并离开')
  await page.evaluate(() => window.grant())
  await page.waitForFunction(() => window.late.getAudioTracks()[0].readyState === 'ended')
  // Exercise scored singing with ScriptProcessor disabled and a fresh permission stub.
  await page.reload()
  await click('虚拟乐器')
  await page.locator('.harp').waitFor()
  await vocalSmoke(page, click, async () => {})
  assert.deepEqual(errors, [])
  console.log('Worklet path passed')
} finally {
  server?.close()
  await browser.close()
}
