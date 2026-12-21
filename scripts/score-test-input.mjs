import assert from 'node:assert/strict'

// Evaluated in the test page. Generate known PCM from the selected clock,
// independent of the host's audio thread and its scheduling under load.
export function installToneSource() {
  window.feedTestTone = (node, track, mic, clock) => {
    // Isolate this take from silent blocks arriving on the real audio clock.
    const receive = node.port.onmessage.bind(node.port)
    node.port.onmessage = null
    const rate = node.context.sampleRate
    const first = Math.round(node.context.currentTime * rate)
    const begin = clock()
    const onset = Math.round((mic.onset * rate) / 1000)
    const step = (2 * Math.PI * mic.hz) / rate
    const size = 2048
    let offset = 0
    mic.maxBatch = 0
    mic.timer = setInterval(() => {
      const available = ((clock() - begin) * rate) / 1000
      let sent = 0
      while (offset + size <= available && track.readyState === 'live') {
        const start = offset
        offset += size
        if (start === mic.skipFrame || mic.dropNext) {
          if (mic.dropNext) mic.dropNext--
          continue
        }
        const block = new Float32Array(size)
        for (let i = Math.max(0, onset - start); i < size; i++)
          block[i] = 0.25 * Math.sin((start + i - onset) * step)
        receive({ data: { block, frame: first + start } })
        sent++
      }
      mic.maxBatch = Math.max(mic.maxBatch, sent)
    }, 16)
  }
}

// Keep real media tracks, pitch detection and grading. Playwright's clock
// controls delivery, while each worklet block keeps its own sample position.
export async function installScoreInput(page) {
  // Pause before opening the microphone, leaving headroom for clock setup.
  const now = Date.now()
  await page.clock.install({ time: now - 60_000 })
  await page.clock.pauseAt(now)
  await page.evaluate(installToneSource)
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
      if (this.mediaStream === mic.stream && node instanceof AudioWorkletNode) {
        window.feedTestTone(node, mic.stream.getAudioTracks()[0], mic, () => performance.now())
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

  async function dropNext(count = 1) {
    await page.evaluate((n) => {
      window.scoreMic.dropNext = n
    }, count)
  }

  async function released() {
    const state = await page.evaluate(async () => {
      const { stream, context, timer } = window.scoreMic
      clearInterval(timer)
      const state = stream.getAudioTracks()[0].readyState
      await context.close()
      return state
    })
    assert.equal(state, 'ended', 'the app must stop the microphone track')
  }

  async function finish(ms) {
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
      delete window.feedTestTone
    })
    await page.clock.resume()
  }
  return { start, finish, released, restore, dropNext }
}
