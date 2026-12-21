import assert from 'node:assert/strict'

// Keep real media tracks, pitch detection and grading. A synthetic sustained
// note must also have a continuous timeline: a busy CI runner can otherwise
// skip 100 ms between animation frames and turn one sound into two attacks.
export async function installScoreInput(page) {
  // Pause before opening the microphone, leaving headroom for clock setup.
  const now = Date.now()
  await page.clock.install({ time: now - 60_000 })
  await page.clock.pauseAt(now)
  await page.evaluate(() => {
    const devices = navigator.mediaDevices
    const getUserMedia = devices.getUserMedia
    const connect = MediaStreamAudioSourceNode.prototype.connect
    const mic = (window.scoreMic = {
      restore() {
        devices.getUserMedia = getUserMedia
        MediaStreamAudioSourceNode.prototype.connect = connect
      },
    })
    devices.getUserMedia = async () => {
      const ctx = (mic.context = new AudioContext())
      await ctx.resume()
      mic.stream = ctx.createMediaStreamDestination().stream
      return mic.stream
    }
    MediaStreamAudioSourceNode.prototype.connect = function (node, ...args) {
      if (this.mediaStream === mic.stream && node instanceof AnalyserNode) {
        const begin = performance.now() + mic.onset
        const step = (2 * Math.PI * mic.hz) / node.context.sampleRate
        node.getFloatTimeDomainData = (data) => {
          const elapsed = performance.now() - begin
          if (elapsed < 0) return data.fill(0)
          const first = Math.round((elapsed * node.context.sampleRate) / 1000)
          for (let i = 0; i < data.length; i++) data[i] = 0.25 * Math.sin((first + i) * step)
        }
      }
      return connect.call(this, node, ...args)
    }
  })

  async function start(hz, { onset = 0, wait = false } = {}) {
    await page.evaluate(
      (tone) => {
        Object.assign(window.scoreMic, tone)
      },
      { hz, onset },
    )
    const action = wait ? '等音' : '评分'
    await page.getByRole('button', { name: '开始' + action, exact: true }).click()
    // AudioContext.resume and the simulated permission grant are asynchronous.
    await page.getByRole('button', { name: '停止' + action, exact: true }).waitFor()
  }

  async function released() {
    const state = await page.evaluate(async () => {
      const { stream, context } = window.scoreMic
      const state = stream.getAudioTracks()[0].readyState
      await context.close()
      return state
    })
    assert.equal(state, 'ended', 'the app must stop the microphone track')
  }

  async function finish(ms) {
    // runFor delivers every frame. fastForward deliberately drops frames.
    await page.clock.runFor(ms)
    const judge = page.locator('.judge')
    const report = judge.locator('.report')
    assert(await report.isVisible(), 'Missing score: ' + (await judge.innerText()))
    const start = page.getByRole('button', { name: '开始评分', exact: true })
    assert((await start.isVisible()) && (await start.isEnabled()), 'scoring did not finish')
    await released()
    return (await report.innerText()).trim()
  }

  async function restore() {
    await page.evaluate(() => {
      window.scoreMic.restore()
      delete window.scoreMic
    })
    await page.clock.resume()
  }
  return { start, finish, released, restore }
}
