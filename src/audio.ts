import type { Reed } from './music'
import { asBuffer } from './capture/bank'
import { personal } from './capture/library'
import type { Take } from './capture/process'
import type { Level } from './samples'
import { level, playbackInfo, toneChoice } from './tonePreference'
import { referencePress } from './referencePress'
import { loadSample, matchSample, volume } from './samples'
import { renderTone, resolveTone, toneDuration } from './tones'
import { onBeforeUnmount, ref, watch, shallowRef } from 'vue'
import { createDetector, type Reading, type Signal } from './detector'
import { tapScoreInput, type ScoreSamples } from './learning/scoreInput'
import { waitForUnmute } from './learning/tape'

// Share the selected route across exercises, never the active capture stream.
export const selectedInput = ref('')
export const liveBlock = shallowRef<{ data: Float32Array; rate: number; now: number }>()
const inputs = ref<MediaDeviceInfo[]>([])
// A reference preview is exclusive. Physical keys can sound together, with one
// owner per key (or guitar string) even while its sample is still decoding.
const preview = Symbol('preview')
type Slot = string | typeof preview
type Voice = { source: AudioBufferSourceNode; gain: GainNode; start: number }
type Press = { voice?: Voice; released?: number }
export const maxKeys = 8
export function useAudio(
  onFrame?: (now: number, hz: number | null, signal: Signal) => void,
  onStop?: () => void,
  beforeScoring?: (now: number) => boolean,
  onSamples?: ScoreSamples,
) {
  const mic = ref(false),
    pending = ref(false),
    playing = ref(false),
    reading = ref<Reading | null>(null),
    problem = ref('')
  const devices = inputs,
    device = selectedInput,
    activeDevice = ref('')
  async function refresh() {
    if (!mic.value && !pending.value) return
    if (!navigator.mediaDevices?.enumerateDevices) return
    try {
      const before = request
      const list = await navigator.mediaDevices.enumerateDevices()
      if (before !== request) return
      devices.value = list.filter((d) => d.kind === 'audioinput' && d.deviceId)
      if (device.value && !devices.value.some((d) => d.deviceId === device.value)) {
        device.value = ''
        if (mic.value) {
          stop()
          problem.value = '所选设备已断开，请重新连接。'
        }
      }
    } catch {
      /* Input can still work with the default route. */
    }
  }
  function switchInput(id: string) {
    stop()
    device.value = id
    problem.value = '已切换输入，请重新开启麦克风。'
  }
  let context: AudioContext | undefined,
    stream: MediaStream | undefined,
    raf = 0,
    request = 0
  const notes = new Map<Slot, Press>()
  let muteUntil = 0
  let mix: GainNode | undefined
  function updatePlayback() {
    const count = Array.from(notes.values()).filter((n) => n.voice).length
    playing.value = count > 0
    if (!count || !mix || notes.has(preview)) return
    // Peak of a prepared single note is at most 0.46 before dynamics.
    // Reserve headroom for coincident attacks; recover gently on release.
    const gain = mix.gain
    const now = mix.context.currentTime
    const scale = Math.min(1, 1.65 / count)
    gain.cancelScheduledValues(now)
    gain.setValueAtTime(gain.value, now)
    gain.linearRampToValueAtTime(scale, now + (scale < gain.value ? 0.003 : 0.04))
  }
  function fadeOut(voice: Voice, fade: number, minLength = 0) {
    const { source, gain } = voice
    const now = source.context.currentTime
    const at = Math.max(now, voice.start + minLength)
    const value = gain.gain.value
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(value, at)
    gain.gain.linearRampToValueAtTime(0, at + fade)
    source.stop(at + fade + 0.001)
    muteUntil = Math.max(muteUntil, performance.now() + (at + fade - now) * 1000 + 180)
  }
  function cancel(id: Slot, fade = 0.008) {
    const note = notes.get(id)
    if (!note) return
    notes.delete(id)
    if (note.voice) fadeOut(note.voice, fade)
    updatePlayback()
  }
  function releaseKeys() {
    for (const id of notes.keys()) if (id !== preview) cancel(id)
  }
  function silence() {
    cancel(preview)
    releaseKeys()
  }
  function keyOn(id: string, frequency: number, instrument: string, reed?: Reed) {
    cancel(preview)
    cancel(id)
    if (notes.size >= maxKeys) {
      const keys = [...notes.keys()]
      cancel(keys.find((k) => notes.get(k)?.released !== undefined) ?? keys[0])
    }
    return play(id, frequency, instrument, reed)
  }
  function keyOff(id: string) {
    const note = notes.get(id)
    if (!note || note.released !== undefined) return
    note.released = performance.now()
    if (note.voice) fadeOut(note.voice, 0.1, 0.06)
  }
  async function audio() {
    if (!context || context.state === 'closed') context = new AudioContext()
    if (context.state !== 'running') await context.resume()
    return context
  }
  watch(
    [toneChoice, level],
    () => {
      silence()
      playbackInfo.value = ''
    },
    { flush: 'sync' },
  )
  function listen(
    frequency: number,
    instrument: string = 'piano',
    reed?: Reed,
    studio?: { take?: Take; level: Level },
  ) {
    silence()
    return play(preview, frequency, instrument, reed, studio)
  }
  async function play(
    id: Slot,
    frequency: number,
    instrument: string,
    reed?: Reed,
    studio?: { take?: Take; level: Level },
  ) {
    problem.value = ''
    const note: Press = {}
    notes.set(id, note)
    // A quick tap during initial sample loading still gets a short attack.
    // Drop a stale decode instead of playing it out of time.
    function current() {
      if (notes.get(id) !== note) return false
      if (note.released === undefined || performance.now() - note.released < 250) return true
      cancel(id)
      return false
    }
    const press = id === preview ? referencePress() : undefined
    const tone = studio ? 'harmonica' : resolveTone(toneChoice.value, instrument)
    const intensity = studio?.level ?? level.value
    const sample = matchSample(tone, frequency, intensity)
    let tapped = id === preview && !press
    if (press)
      press.end = (mode) => {
        if (!current()) return
        if (mode === 'tap') tapped = true
        else cancel(id, mode === 'cancel' ? 0.008 : 0.12)
      }
    try {
      const ctx = await audio()
      if (!current()) return
      const take = studio
        ? studio.take
        : tone === 'harmonica'
          ? await personal(frequency, intensity, reed).catch(() => undefined)
          : undefined
      if (!current()) return
      const recorded = !take && sample ? await loadSample(ctx, sample.file).catch(() => null) : null
      if (!current()) return
      const source = ctx.createBufferSource()
      if (take) {
        source.buffer = asBuffer(ctx, take)
        source.playbackRate.value = frequency / take.hz
        source.loop = true
        source.loopStart = take.loop / take.rate
        source.loopEnd = source.buffer.duration
        playbackInfo.value = '自录口琴'
      } else if (recorded && sample) {
        source.buffer = recorded
        source.playbackRate.value = sample.rate
        if (sample.loop) {
          source.loop = true
          source.loopStart = sample.loop / 44100
          source.loopEnd = recorded.duration
        }
        playbackInfo.value = tone === 'harmonica' ? 'Super 64 实录' : '乐器实录'
      } else {
        const data = renderTone(tone, frequency, ctx.sampleRate)
        const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
        buffer.copyToChannel(data, 0)
        source.buffer = buffer
        playbackInfo.value =
          tone === 'pure' ? '纯音' : sample ? '采样加载失败 · 合成备用' : '无匹配采样 · 合成备用'
      }
      const gain = ctx.createGain()
      const now = ctx.currentTime
      gain.gain.value = volume[intensity]
      if (id === preview) source.connect(gain).connect(ctx.destination)
      else {
        if (mix?.context !== ctx) {
          mix = ctx.createGain()
          mix.connect(ctx.destination)
        }
        source.connect(gain).connect(mix)
      }
      function finishTap() {
        const stopAt = now + toneDuration
        gain.gain.setValueAtTime(volume[intensity], stopAt - 0.14)
        gain.gain.linearRampToValueAtTime(0, stopAt)
        source.stop(stopAt + 0.001)
      }
      source.onended = () => {
        source.disconnect()
        gain.disconnect()
        if (notes.get(id) === note) {
          notes.delete(id)
          updatePlayback()
          muteUntil = Math.max(muteUntil, performance.now() + 170)
        }
      }
      source.start()
      note.voice = { source, gain, start: now }
      updatePlayback()
      if (id !== preview) {
        // Web Audio also enforces a limit if a keyup is lost.
        if (note.released !== undefined) fadeOut(note.voice, 0.1, 0.06)
        else if (source.loop) {
          gain.gain.setValueAtTime(volume[intensity], now + 14.9)
          gain.gain.linearRampToValueAtTime(0, now + 15)
          source.stop(now + 15)
        }
      } else if (tapped) finishTap()
      else if (press) {
        press.end = (mode) => {
          if (!current()) return
          if (mode === 'tap') finishTap()
          else cancel(id, mode === 'cancel' ? 0.008 : 0.12)
        }
      }
    } catch {
      if (!current()) return
      cancel(id)
      problem.value = '无法播放参考音，请检查系统输出设备。'
    }
  }
  let source: MediaStreamAudioSourceNode | undefined
  let detach: (() => void) | undefined
  function stop() {
    request++
    detach?.()
    detach = undefined
    if (mic.value) liveBlock.value = undefined
    source?.disconnect?.()
    source = undefined
    pending.value = false
    mic.value = false
    reading.value = null
    cancelAnimationFrame(raf)
    stream?.getTracks().forEach((t) => {
      t.onended = t.onmute = null
      t.stop()
    })
    stream = undefined
    onStop?.()
  }
  async function start(shortNotes = false) {
    if (mic.value) {
      problem.value = ''
      return true
    }
    if (pending.value) return false
    problem.value = ''
    pending.value = true
    const ticket = ++request
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported')
      const ctx = await audio()
      if (ticket !== request) return false
      const input = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(device.value ? { deviceId: { exact: device.value } } : {}),
          echoCancellation: false,
          autoGainControl: false,
          noiseSuppression: false,
        },
      })
      if (ticket !== request) {
        input.getTracks().forEach((t) => t.stop())
        return false
      }
      stream = input
      const track = input.getAudioTracks()[0]
      if (!track || track.readyState === 'ended') throw Error('device')
      const actual = track.getSettings?.().deviceId
      if (device.value && actual && actual !== device.value) throw Error('device')
      activeDevice.value = track.label || '系统默认输入'
      void refresh()
      track.onended = () => {
        if (ticket !== request) return
        device.value = ''
        stop()
        problem.value = '麦克风已断开，请重新连接。'
      }
      if (onFrame) {
        if (track.muted) {
          const warmup = waitForUnmute(track)
          detach = warmup.cancel
          await warmup.ready
          if (ticket !== request) return false
          if (track.muted) {
            stop()
            problem.value = '请解除麦克风静音后重新连接。'
            return false
          }
        }
        const interrupted = () => {
          if (ticket !== request) return
          stop()
          problem.value = '采集不连续，本次未计分。'
        }
        track.onmute = interrupted
        const release = await tapScoreInput(
          ctx,
          input,
          (now, frame) => {
            if (ticket !== request) return
            reading.value = frame
            onFrame(now, frame.hz, frame.signal)
          },
          interrupted,
          (now) => playing.value || now < muteUntil,
          beforeScoring,
          onSamples,
          shortNotes,
        )
        if (ticket !== request) {
          release()
          return false
        }
        detach = release
        if (track.muted || track.readyState !== 'live' || ctx.state !== 'running') {
          interrupted()
          return false
        }
        mic.value = true
        pending.value = false
        return true
      }
      // The tuner only needs the most recent display frame.
      let lastTick = performance.now(),
        lastWall = Date.now()
      let received = false,
        mutedAt = 0
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 4096
      source = ctx.createMediaStreamSource(input)
      source.connect(analyser)
      const data = new Float32Array(analyser.fftSize)
      const detect = createDetector(data.length, ctx.sampleRate)
      mic.value = true
      pending.value = false
      function tick(now: number) {
        if (ticket !== request) return
        if (
          Date.now() - lastWall > 1800 ||
          now - lastTick > 1500 ||
          track.readyState === 'ended' ||
          (track.muted && mutedAt > 0 && now - mutedAt > (received ? 500 : 1800)) ||
          ctx.state !== 'running'
        ) {
          // stop() itself ends the track. Read the cause before releasing it.
          const reason =
            track.readyState === 'ended'
              ? '请接回麦克风或选择其他设备。'
              : track.muted
                ? '请解除麦克风静音后重新连接。'
                : ctx.state !== 'running'
                  ? '系统暂停了音频，唤醒后可重新连接。'
                  : '采样间隔过长，请重新连接。'
          stop()
          problem.value = '输入已中断，本次未计分。' + reason
          return
        }
        lastWall = Date.now()
        lastTick = now
        if (track.muted) {
          mutedAt ||= now
          reading.value = null
          if (ticket === request) raf = requestAnimationFrame(tick)
          return
        }
        mutedAt = 0
        received = true
        analyser.getFloatTimeDomainData(data)
        if (!liveBlock.value || now - liveBlock.value.now >= 80)
          liveBlock.value = { data, rate: ctx.sampleRate, now }
        const frame = detect(data, now, playing.value || now < muteUntil)
        reading.value = frame
        if (ticket === request) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
      return true
    } catch (e) {
      if (request === ticket) {
        const failure = e as Error
        const missing = ['NotFoundError', 'OverconstrainedError'].includes(failure.name)
        if (missing || failure.message === 'device') device.value = ''
        stop()
        problem.value =
          failure.name === 'NotAllowedError'
            ? '麦克风未获授权。请在系统设置的「隐私与安全性 → 麦克风」中允许 ScoreAlong。'
            : missing || failure.message === 'device'
              ? '所选麦克风不可用。请检查连接，或改用系统默认输入后重试。'
              : failure.name === 'NotReadableError'
                ? '无法读取麦克风。请退出占用设备的应用，或换一个输入设备。'
                : '无法连接麦克风，请检查输入设备和麦克风权限。'
      }
      return false
    }
  }
  function leave() {
    stop()
    silence()
  }
  const hide = () => {
    if (document.hidden) {
      if (mic.value || pending.value) problem.value = '窗口已隐藏，麦克风已关闭。返回后可重新连接。'
      stop()
      silence()
    }
  }
  navigator.mediaDevices?.addEventListener?.('devicechange', refresh)
  window.addEventListener('blur', releaseKeys)
  window.addEventListener('pagehide', leave)
  document.addEventListener('visibilitychange', hide)
  onBeforeUnmount(() => {
    window.removeEventListener('blur', releaseKeys)
    window.removeEventListener('pagehide', leave)
    navigator.mediaDevices?.removeEventListener?.('devicechange', refresh)
    document.removeEventListener('visibilitychange', hide)
    stop()
    silence()
    void context?.close()
  })
  return {
    devices,
    activeDevice,
    device,
    switchInput,
    // Borrowed by headphone clicks only while the microphone is active.
    inputContext: () => (mic.value ? context : undefined),
    mic,
    pending,
    reading,
    playing,
    problem,
    start,
    stop,
    listen,
    keyOn,
    keyOff,
    releaseKeys,
    silence,
  }
}
