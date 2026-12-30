import { createApp, nextTick } from 'vue'
import { readDisplay, readingKey } from './reading'
import { clickBuffer, clicks } from './scorePlayback'
import { tapScoreInput } from './scoreInput'
import { verifyVault } from './vault'
import { separate, partsXML } from './parts'
import { catalog, edition } from './repertoire'
import { initialFilters } from './scoreLibrary'
import { pcm, wave, encodeAudio, samples as unpackTape, prepareInput } from './tape'
import { toXml } from './editor'
import { encode, decode } from './archive'
import { compare } from './follow'
import { harmonicaOffset } from './notation'
import { parseMusicXML } from './score'
import { Monitor, calibrate } from '../capture/monitor'
import { edit, clean, bounds } from '../capture/editor'
import { capture } from '../capture/record'
import { analyze } from '../capture/process'
import { asBuffer, unpack } from '../capture/bank'
import {
  addTakes,
  isolatedLibrary,
  createBank,
  changeBank,
  exportBank,
  readEntry,
  mergeBanks,
} from '../capture/library'
import { PitchDetector } from 'pitchy'
import { reference, pitchError } from '../music'
import { renderTone, toneLabels, type Tone } from '../tones'
import { loadSample, matchSample } from '../samples'
import { invoke } from '@tauri-apps/api/core'
import { openStrip } from './metronomeWindow'

// Only called after the native process confirms it opened an in-memory database.
export async function verifyDesktop(phase: (name: string) => void) {
  phase('offline tones')
  // Render isolated buffers offline so the native WebView check stays silent.
  const detector = PitchDetector.forFloat32Array(8192)
  async function verifyNote(id: Tone, hz: number, accent = false) {
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    const source = ctx.createBufferSource()
    if (id === 'pure') {
      const samples = renderTone(id, hz, 44100)
      source.buffer = ctx.createBuffer(1, samples.length, 44100)
      source.buffer.copyToChannel(samples, 0)
    } else {
      const sample = matchSample(id, hz, accent ? 'accent' : 'normal')
      if (!sample) throw Error(id)
      source.buffer = await loadSample(ctx, sample.file)
      source.playbackRate.value = sample.rate
    }
    source.connect(ctx.destination)
    source.start()
    const data = (await ctx.startRendering()).getChannelData(0)
    if (!data.some((x) => Math.abs(x) > 0.025) || !data.every(Number.isFinite))
      throw Error('Tone preview failed: ' + id)
    if (id === 'harmonica') {
      const [measured, clarity] = detector.findPitch(data.subarray(14000, 14000 + 8192), 44100)
      if (!(clarity > 0.9 && Math.abs(pitchError(measured, hz)) < 12))
        throw Error('Harmonica calibration')
    }
  }
  for (const id of Object.keys(toneLabels) as Tone[]) await verifyNote(id, 440)
  await verifyNote('harmonica', reference(60, 432))
  await verifyNote('harmonica', reference(96, 440))
  await verifyNote('harmonica', reference(98, 444), true)
  phase('metronome')
  // Check all three transients through WebKit's offline graph, never speakers.
  const offline = new OfflineAudioContext(1, 13230, 44100)
  const kinds = Object.keys(clicks) as (keyof typeof clicks)[]
  for (const [i, kind] of kinds.entries()) {
    const source = offline.createBufferSource()
    source.buffer = clickBuffer(offline, kind)
    source.connect(offline.destination)
    source.start(i * 0.1)
  }
  const taps = (await offline.startRendering()).getChannelData(0)
  for (const i of kinds.keys()) {
    const block = taps.subarray(i * 4410, (i + 1) * 4410)
    if (
      !block.some((v) => Math.abs(v) > 0.03) ||
      !block.every(Number.isFinite) ||
      block.subarray(3000).some((v) => v !== 0)
    )
      throw Error('Metronome output')
  }
  // Exercise the actual second WebView and its two-way handshake at the
  // widest meter. Only its display runs, without starting an audio clock.
  phase('floating metronome')
  let unexpectedClose = false
  const strip = await openStrip(
    {
      bpm: 200,
      accents: [3, 1, 1, 2, 1, 1],
      beat: 5,
      volume: 65,
      running: true,
      silent: true,
      night: true,
      blocked: false,
      clock: '120:00',
      notice: '',
    },
    () => {},
    () => {
      unexpectedClose = true
    },
  )
  await strip.close()
  if (unexpectedClose) throw Error('Unexpected metronome window close')
  // Drive the same real-time WebView graph used during recording, entirely
  // from a synthetic MediaStream. Nothing is routed to the speakers or mic.
  phase('audio input')
  const routes = await invoke<[number, string][]>('capture_devices')
  if (!routes.every(([id, name]) => id > 0 && typeof name === 'string')) throw Error('Input list')
  let seenPitch = false
  const monitor = new Monitor(440, 0, false, (m) => {
    if (m.voiced && m.onset !== null && m.bands.length === 40) seenPitch = true
  })
  const ctxInput = new AudioContext()
  let releaseScore: (() => void) | undefined
  let scoreStream: MediaStream | undefined
  try {
    const bus = ctxInput.createMediaStreamDestination()
    const single = ctxInput.createOscillator()
    const gain = ctxInput.createGain()
    gain.gain.value = 0.1
    single.frequency.value = 440
    single.connect(gain).connect(bus)
    let sounding = false
    const controller = new AbortController()
    phase((await prepareInput(ctxInput)) ? 'input worklet' : 'input fallback')
    // Exercise the live grading path on the same isolated source as capture.
    // No system microphone or speakers are connected to this graph.
    let scored = false
    let interrupted = false
    // Capture stops its own track before resolving. Keep the grading track
    // live until its queued messages are detached.
    scoreStream = bus.stream.clone()
    releaseScore = await tapScoreInput(
      ctxInput,
      scoreStream,
      (_, { hz }) => {
        if (hz && Math.abs(hz - 440) < 2) scored = true
      },
      () => {
        interrupted = true
      },
    )
    const raw = await capture(
      controller.signal,
      (time) => {
        if (!sounding && time >= 1) {
          sounding = true
          single.start()
        }
      },
      '',
      async () => {
        void ctxInput.resume()
        return bus.stream
      },
      monitor,
    )
    if (!scored || interrupted) throw Error('Live score input')
    if (
      !seenPitch ||
      calibrate(raw.data, raw.rate).error ||
      raw.endReason ||
      !analyze(raw.data, raw.rate, 440).take ||
      bus.stream.getAudioTracks().some((t) => t.readyState !== 'ended')
    )
      throw Error(
        'Capture self-test ' +
          raw.data.length +
          '/' +
          raw.rate +
          ' ' +
          raw.endReason +
          ' ' +
          (analyze(raw.data, raw.rate, 440).error ?? ''),
      )
  } finally {
    releaseScore?.()
    scoreStream?.getTracks().forEach((track) => track.stop())
    phase('input close')
    await ctxInput.close()
  }
  phase('sample library')
  await isolatedLibrary(async () => {
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    const file = matchSample('harmonica', reference(60, 440), 'normal')!.file
    const raw = new Float32Array(4 * 44100)
    raw.set((await loadSample(ctx, file)).getChannelData(0), 44100)
    const { take: base, region } = analyze(raw, 44100, reference(60, 440))
    if (!base || !region) throw Error('Reed analysis')
    const samples = clean(raw.slice(region.start, region.end), raw.subarray(4410, 26000))
    const take = edit(
      { samples, rate: 44100, hz: base.hz },
      { ...bounds(base), start: 40, loop: base.loop + 256 },
    )
    phase('open isolated library')
    const b = await createBank('Verify C', false, [{ ...take, key: 0 }])
    await addTakes(b.id, [{ ...take, key: 0 }])
    const snapshot = await unpack(await exportBank(b.id))
    if (snapshot.entries[0].variations?.length !== 1) throw Error('Reed rotation')
    const copy = await createBank(snapshot.name, snapshot.topD, snapshot.entries)
    await changeBank(b.id, { delete: true })
    const restored = await readEntry(copy.id, 0)
    if (!restored || restored.pcm.length !== take.pcm.length || (await readEntry(b.id, 0)))
      throw Error('Reed library')
    const data = [{ id: b.id, ...snapshot }]
    await mergeBanks(data)
    await mergeBanks(data)
    if ((await readEntry(b.id, 0))?.pcm.length !== take.pcm.length) throw Error('Reed bank merge')
    phase('render isolated library')
    const source = ctx.createBufferSource()
    source.buffer = asBuffer(ctx, restored)
    source.connect(ctx.destination)
    source.start()
    const output = (await ctx.startRendering()).getChannelData(0)
    const takePcm = pcm(output, ctx.sampleRate)
    const rendered = await ctx.decodeAudioData(wave(unpackTape(encodeAudio(takePcm))).buffer)
    if (Math.abs(rendered.duration - 1) > 0.01) throw Error('Take WAV round trip')
    const [hz, c] = detector.findPitch(output.subarray(14000, 22192), 44100)
    if (!(c > 0.9 && Math.abs(pitchError(hz, restored.hz)) < 12)) throw Error('Reed playback')
  })
  const s = { a4: 440, tolerance: 25, topD: false }
  const source = JSON.stringify({
    version: 1,
    preferences: { ...s, low: 48, high: 72, minutes: 10, tone: 'nylon', dynamics: 'accent' },
    attempts: [],
  })
  phase('vault')
  await verifyVault(source, phase)
  phase('restore and notation')
  const [added, restored] = await invoke<[number, { tone: string; dynamics: string }]>(
    'restore_backup',
    { source },
  )
  if (added !== 0 || restored.tone !== 'nylon' || restored.dynamics !== 'accent')
    throw Error('duplicate restore')
  const sampleSheet = edition(catalog[0])
  const full = await decode(
    encode({ core: JSON.parse(source), local: {}, banks: [], items: [sampleSheet] }),
  )
  if (full.items.length !== 1 || full.items[0].id !== sampleSheet.id) throw Error('Sheet archive')
  const steps = parseMusicXML(
    '<score-partwise><part><measure><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>',
  )
  if (compare(steps, 0, 0, 60, 25, [{ begin: 0, end: 1000, midi: 60, ms: 1000 }]).score !== 100)
    throw Error('Score tracking')
  const harmonicaGrade = (midi: number) =>
    compare(steps, 0, 0, 60, 25, [{ begin: 0, end: 1000, midi, ms: 1000 }], {
      harmonicaShift: harmonicaOffset('harmonica'),
    }).score
  if (harmonicaGrade(72) !== 100 || harmonicaGrade(60) === 100 || steps[0].midi !== 60)
    throw Error('Harmonica performance register')
  const c4 = {
    ...steps[0],
    chord: [64, 67],
    fingering: 1,
    harmony: 'C',
    lyric: '啊',
    dynamic: 'mp',
    grace: 62,
    expression: '平稳',
    ornament: 'turn',
  }
  const poly = separate(partsXML([c4], 80, [{ name: '声部二', steps, bpm: 80 }]), '校验', 80)
  if (
    poly.length !== 2 ||
    poly[0].steps[0].chord?.join() != '64,67' ||
    poly[0].steps[0].fingering !== 1 ||
    poly[0].steps[0].harmony !== 'C' ||
    poly[1].steps[0].harmony !== undefined ||
    poly[0].steps[0].lyric !== '啊' ||
    poly[0].steps[0].grace !== 62 ||
    poly[0].steps[0].ornament !== 'turn'
  )
    throw Error('Notation roundtrip')
  phase('staff engraving')
  // The production WebKit renderer must align E4 with the bottom line.
  const { default: Staff } = await import('../components/StaffView.vue')
  const mount = document.createElement('div')
  mount.style.cssText = 'position:absolute;left:-1000px;top:0;width:240px'
  document.body.appendChild(mount)
  const example = createApp(Staff, {
    isolated: true,
    steps: [{ ...steps[0], midi: 64, name: 'E4' }],
    left: 0,
    right: 0,
    current: 0,
  })
  try {
    example.mount(mount)
    await nextTick()
    const box = (selector: string) => mount.querySelector(selector)!.getBoundingClientRect()
    const staff = box('.vf-stave'),
      head = box('.vf-notehead path'),
      clef = box('.vf-clef'),
      frame = box('svg')
    if (
      staff.height < 35 ||
      box('.vf-stem path').height < 25 ||
      Math.abs(staff.bottom - head.top - head.height / 2) > 1 ||
      clef.top < frame.top ||
      clef.bottom > frame.bottom
    )
      throw Error('Staff position')
  } finally {
    example.unmount()
    mount.remove()
  }
  phase('staff and numbered notation alignment')
  // A repeated calibration pitch. The dotted eighth and sixteenth
  // share a reduction line and only the sixteenth has a second one.
  const calibrationPitch = { ...steps[0], name: 'D♭6', midi: 85 }
  const calibration = [
    { ...calibrationPitch, length: 0.75 },
    { ...calibrationPitch, start: 0.75, offset: 0.75, length: 0.25 },
  ]
  const layers = createApp(Staff, {
    rowMode: true,
    rowWidth: 240,
    rowLines: [true, true],
    instrument: 'harmonica',
    steps: calibration,
    left: 0,
    right: 1,
    current: 0,
  })
  document.body.appendChild(mount)
  try {
    layers.mount(mount)
    await nextTick()
    const center = (selector: string) => {
      const { x, width } = mount.querySelector(selector)!.getBoundingClientRect()
      return x + width / 2
    }
    const head = center('.vf-notehead path')
    const [shared, short] = Array.from(mount.querySelectorAll('.vf-number-beams rect'), (e) =>
      e.getBoundingClientRect(),
    )
    const next = center('[data-note="1"] .digit')
    // An imported D-flat 6 retains both upper dots in harmonica practice.
    for (const i of [0, 1]) {
      const figure = mount.querySelector(`[data-note="${i}"] .numbered`)
      if (
        figure?.textContent !== '♭2' ||
        figure.querySelectorAll('.octaves.high i').length !== 2 ||
        figure.querySelector('.octaves.low')
      )
        throw Error('Score numbered octave')
    }
    if (
      mount.querySelectorAll('.vf-number-beams rect').length !== 2 ||
      shared.left >= head ||
      shared.right <= next ||
      short.top <= shared.bottom ||
      Math.abs(short.left + short.width / 2 - next) > 1.5 ||
      short.left <= head ||
      mount.querySelectorAll('.augment i').length !== 1 ||
      mount.querySelector('.tabno, .tab-time, .slide-mark') ||
      Array.from(mount.querySelectorAll('[data-note]')).some((el) =>
        /口琴|孔|吹|吸|推键/.test(
          [el.textContent, el.getAttribute('title'), el.getAttribute('aria-label')].join(' '),
        ),
      ) ||
      ['.digit', '.octaves'].some((sel) => Math.abs(center(sel) - head) > 1.5)
    )
      throw Error('Notation layer alignment')
  } finally {
    layers.unmount()
    mount.remove()
  }
  phase('offline vocal extraction')
  const { isolateLead, trackMelody, vocalRate } = await import('./vocalImport')
  const signal = new AbortController().signal
  const singleTone = Float32Array.from(
    { length: vocalRate },
    (_, i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / vocalRate),
  )
  const lead = await isolateLead(singleTone, singleTone, signal)
  const melody = await trackMelody(lead, 440, signal, undefined, 'mix', { left: singleTone })
  if (melody.length !== 1 || melody[0].midi !== 69) throw Error('Vocal extraction')
  phase('offline rhythm and score timing')
  const { analyzeRhythm, exactVocalSteps, quantizeVocalSteps } = await import('./vocalRhythm')
  const pulse = new AudioBuffer({ numberOfChannels: 1, length: vocalRate * 8, sampleRate: vocalRate })
  for (let i = 0; i < 16; i++) pulse.getChannelData(0)[(i * vocalRate) / 2] = i % 4 ? 0.45 : 1
  const events = [{ start: 0.51, end: 1.48, midi: 69 }]
  const grid = await analyzeRhythm(pulse, events, signal)
  const raw = exactVocalSteps(events, pulse.duration, grid)
  const written = quantizeVocalSteps(events, pulse.duration, grid)
  if (
    Math.abs(grid.bpm - 120) > 0.5 ||
    grid.meter !== '4/4' ||
    Math.abs((raw[1].start * 60) / grid.bpm - 0.51) > 1e-6 ||
    written[1].start !== 1 ||
    written[1].length !== 2
  )
    throw Error('Offline score timing ' + JSON.stringify(grid))
  phase('vocal pitch and scoring')
  const { gradePhrase, parseLyrics, vocalPhrases } = await import('./vocal')
  const { shiftedSteps } = await import('./vocalSession')
  const { default: VocalLane } = await import('../components/VocalLane.vue')
  const line = vocalPhrases(steps, 60, parseLyrics('[00:00.00]单音'))[0]
  const sung = Array.from({ length: 51 }, (_, i) => ({ time: i / 50, midi: 48 }))
  if (
    gradePhrase(steps, 60, line, sung, -12, false).pitch !== 100 ||
    gradePhrase(steps, 60, line, sung, 0, false).pitch !== 0
  )
    throw Error('Vocal register')
  const lane = createApp(VocalLane, {
    steps: shiftedSteps(steps, -12),
    bpm: 60,
    guide: 'lane',
    time: 0.5,
    frames: sung,
    free: false,
    tolerance: 25,
    locked: false,
  })
  document.body.appendChild(mount)
  try {
    lane.mount(mount)
    await nextTick()
    const trace = mount.querySelector<SVGPathElement>('.vocal-trace')
    if (!mount.querySelector('[data-vocal-note]') || !trace || !(trace.getTotalLength() > 0))
      throw Error('Vocal lane')
  } finally {
    lane.unmount()
    mount.remove()
  }
  phase('score library')
  const { default: Library } = await import('../components/ScoreLibrary.vue')
  const starter = edition(catalog.find((c) => c.id === 'mozart')!)
  const actions = document.createElement('div')
  const liveActions = document.getElementById('score-actions')
  if (liveActions) liveActions.id = 'live-score-actions'
  actions.id = 'score-actions'
  mount.style.cssText = 'position:absolute;left:-1000px;top:0;width:690px'
  document.body.append(actions, mount)
  const library = createApp(Library, {
    a4: s.a4,
    sheets: [
      { ...starter, star: true },
      { ...starter, id: 'long-title', name: '长文件名'.repeat(32) + '.xml', star: true },
      { ...starter, id: 'unstarred' },
    ],
    featured: {
      title: starter.name,
      label: '当前曲谱',
      detail: '第 1 小节',
      action: '返回看谱',
      star: true,
    },
    filters: initialFilters(),
    graded: false,
    saveSheets: async () => {
      throw Error('Unexpected library write')
    },
  })
  try {
    library.mount(mount)
    await nextTick()
    const rows = mount.querySelectorAll('.score-list li')
    if (
      !document.querySelector('#score-actions .file-actions') ||
      rows.length !== 2 ||
      mount.scrollWidth > mount.clientWidth + 1 ||
      rows[1].getBoundingClientRect().bottom - mount.getBoundingClientRect().top > 560
    )
      throw Error('Library toolbar or compact layout')
    const allowsMenu = (el: Element) =>
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
    const search = mount.querySelector('.search input')
    if (allowsMenu(rows[0]) || !search || !allowsMenu(search))
      throw Error('Expected the native context menu only in the search field')
  } finally {
    library.unmount()
    actions.remove()
    if (liveActions) liveActions.id = 'score-actions'
    mount.remove()
  }
  phase('multi-line score')
  const { default: Paper } = await import('../components/ScorePaper.vue')
  const display = readDisplay(localStorage.getItem(readingKey))
  const reader = createApp(Paper, {
    steps: starter.steps,
    left: 0,
    right: starter.steps.length - 1,
    current: 0,
    errors: {},
    running: false,
    judging: false,
    picking: false,
  })
  mount.style.cssText =
    'position:absolute;left:-1000px;top:0;width:660px;height:424px;display:flex;flex-direction:column'
  document.body.appendChild(mount)
  try {
    reader.mount(mount)
    await nextTick()
    const paper = mount.querySelector<HTMLElement>('.paper-scroll')!
    const rows = paper.querySelectorAll('.paper-system')
    const current = paper.querySelector('[aria-current=true]')
    if (
      !current ||
      rows.length < 2 ||
      paper.clientHeight < 320 ||
      paper.scrollWidth > paper.clientWidth + 2
    )
      throw Error('Paper layout')
    if (display.zoom === 100 && display.lines.every(Boolean)) {
      const second = rows[1].getBoundingClientRect()
      if (
        !rows[1].querySelector('.vf-stavenote') ||
        second.height < 120 ||
        second.bottom > paper.getBoundingClientRect().bottom + 1
      )
        throw Error('Next line not visible')
    }
  } finally {
    reader.unmount()
    mount.remove()
  }
  for (const c of catalog) {
    const target = edition(c)
    const imported = parseMusicXML(toXml(target.steps, target.bpm))
    if (
      imported.length !== target.steps.length ||
      imported.some((s, i) => s.midi !== target.steps[i].midi || s.length !== target.steps[i].length)
    )
      throw Error('Score editing')
  }
  if ('__studioMusicCheck' in window) await (await import('./verifyMusic')).verifyMusic(phase)
  else if ('__studioVoiceCheck' in window) await verifyVoiceIPC(phase)
  await invoke('mounted')
}

// Explicit release diagnostic, isolated from normal launch and automatic updates.
// A single pitched calibration signal with a little side-channel interference.
async function verifyVoiceIPC(phase: (stage: string) => void) {
  phase('vocal resources')
  const { vocalCapabilities, analyzeVocal } = await import('./vocalNative')
  const c = await vocalCapabilities()
  if (!c.tiny || !c.mdx || !c.game || !c.full) throw Error(c.reason || 'missing voice models')
  if (c.source !== 'installed') throw Error('Expected separately installed voice models')
  const tau = 2 * Math.PI
  function sample(t: number) {
    const p = tau * 220 * t + 0.08 * Math.sin(tau * 5.1 * t)
    return (
      (Math.sin(p) +
        0.55 * Math.sin(2 * p) +
        0.44 * Math.sin(3 * p) +
        0.22 * Math.sin(4 * p) +
        0.18 * Math.sin(5 * p) +
        0.09 * Math.sin(10 * p)) *
      0.19 *
      (1 + 0.12 * Math.sin(tau * 3.1 * t))
    )
  }
  const samples = Array.from({ length: 2048 }, (_, i) => sample(i / 48000))
  const [hz, confidence] = await invoke<number[]>('vocal_live', { samples, rate: 48000 })
  if (!(Math.abs(hz - 220) < 5 && confidence > 0.5)) throw Error('vocal_live')
  phase('CREPE Tiny ' + hz.toFixed(2) + ' Hz')
  const source = new AudioBuffer({ numberOfChannels: 2, length: 44100 * 3, sampleRate: 44100 })
  for (let ch = 0; ch < 2; ch++) {
    const buffer = source.getChannelData(ch)
    for (let i = 0; i < buffer.length; i++) {
      const t = i / 44100
      buffer[i] = (t >= 0.3 && t < 2.7 ? sample(t) : 0) + (ch ? -0.06 : 0.06) * Math.sin(tau * 173 * t)
    }
  }
  let stage = ''
  const result = await analyzeVocal(source, 'mix', 440, new AbortController().signal, (_, s) => {
    if (stage !== s) {
      stage = s
      phase(s)
    }
  })
  if (
    !result.detail.includes('UVR') ||
    !result.detail.includes('GAME Small') ||
    !result.detail.includes('CREPE Full') ||
    !result.original?.notes.length ||
    result.lead?.length !== 48000 ||
    !result.lead.getChannelData(0).some((v) => Math.abs(v) > 0.01) ||
    !result.notes.some(
      (n) => n.midi === 57 && n.start < 0.5 && n.end > 2.45 && (n.confidence ?? 0) > 0.55,
    )
  )
    throw Error('voice IPC ' + result.detail + ' ' + JSON.stringify(result.notes.slice(0, 5)))
  const { backingBlocks } = await import('./musicBacking')
  const [{ block }] = backingBlocks(source, result.lead, 0, source.length)
  const left = block.getChannelData(0),
    right = block.getChannelData(1)
  let original = 0,
    residual = 0,
    sideError = 0
  const mixL = source.getChannelData(0),
    mixR = source.getChannelData(1)
  for (let i = 0; i < source.length; i++) {
    original += (mixL[i] + mixR[i]) ** 2
    residual += (left[i] + right[i]) ** 2
    sideError = Math.max(sideError, Math.abs(left[i] - right[i] - (mixL[i] - mixR[i])))
  }
  if (!(residual < original && sideError < 1e-5)) throw Error('Backing separation')
  phase('stereo backing, centre reduction ' + (10 * Math.log10(original / residual)).toFixed(1) + ' dB')
  phase('verified ' + result.detail)
}
