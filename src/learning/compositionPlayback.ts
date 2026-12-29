import { tr } from '../i18n'
import { onScopeDispose, ref, watch } from 'vue'
import type { Tone } from '../tones'
import { harmonySpans } from './compositionHarmony'
import { harmonyTrack } from './compositionHarmonyAudio'
import { completeTies } from './compositionPaper'
import { prepareDemo } from './demo'
import { heldQuarter } from './notation'
import { makeSteps } from './phrasing'
import { atBeat, type Step } from './score'
import { scoreMeter } from './scoreMeter'
import { readRhythm, ScorePlayer } from './scorePlayback'
import type { ScoreSpan } from './useScoreSelection'

type Options = {
  steps: () => Step[]
  bpm: () => number
  a4: () => number
  audible: () => boolean
  range?: () => ScoreSpan | undefined
  loop?: () => boolean
  tone?: () => Tone
  harmony?: () => boolean
  harmonyVolume?: () => number
  onError: (message: string) => void
}

export function useCompositionPlayback(options: Options) {
  const playing = ref(false)
  const paused = ref(false)
  const previewing = ref(false)
  const index = ref(-1)
  const holdBeat = ref<number>()
  // Keep a fractional beat on pause, independent of the editor's insertion point.
  let position = 0
  let player: ScorePlayer | undefined
  let preview: ScorePlayer | undefined
  let track: ReturnType<typeof harmonyTrack> | undefined
  let selection: ScoreSpan | undefined
  const rhythm = () => ({ ...readRhythm(null), audible: options.audible(), demoEnabled: true })
  const loop = () => options.loop?.() ?? false
  const harmonyLevel = () =>
    options.harmony?.() ? Math.min(100, Math.max(0, options.harmonyVolume?.() ?? 30)) / 100 : 0

  function stopChord() {
    preview?.stop()
    preview = undefined
    previewing.value = false
  }

  function releasePlayer() {
    player?.stop()
    player = undefined
    track?.disconnect()
    track = undefined
  }
  function stop() {
    stopChord()
    releasePlayer()
    selection = undefined
    playing.value = paused.value = false
    position = 0
    index.value = -1
    holdBeat.value = undefined
  }

  function previewChord(midis: readonly number[]) {
    stop()
    if (!midis.length || midis.some((n) => !Number.isInteger(n) || n < 0 || n > 127)) return
    const steps = makeSteps([[midis[0], 1.5]])
    steps[0].chord = midis.slice(1)
    previewing.value = true
    preview = new ScorePlayer(
      {
        meter: scoreMeter(steps, 0, 0),
        rhythm: { ...rhythm(), audible: false },
        bpm: 60,
        loop: false,
        position: 0,
        lap: 0,
        lead: 0,
        load: (ctx, alive) => prepareDemo(ctx, steps, 0, 0, options.a4(), 'piano', undefined, alive),
      },
      {
        move() {},
        finish: stopChord,
        error() {
          stopChord()
          options.onError(tr('compositionPlayback.chordPreviewFailedCheckAudioOutput'))
        },
      },
    )
    void preview.start()
  }

  function toggle() {
    stopChord()
    if (player) {
      releasePlayer()
      playing.value = false
      paused.value = true
      return
    }
    const steps = options.steps()
    if (!steps.length) return stop()
    // Keep the same boundaries through every lap, tempo change and pause.
    selection ??= completeTies(steps, options.range?.() ?? { left: 0, right: steps.length - 1 })
    if (!selection || !steps[selection.right]) {
      stop()
      options.onError(tr('compositionPlayback.theSelectionChangedChooseAPreview'))
      return
    }
    const { left, right } = selection
    const meter = scoreMeter(steps, left, right)
    const tone = options.tone?.() ?? 'piano'
    paused.value = false
    playing.value = true
    player = new ScorePlayer(
      {
        meter,
        rhythm: rhythm(),
        bpm: options.bpm(),
        loop: loop(),
        position,
        lap: 0,
        lead: 0,
        async load(ctx, alive) {
          const a4 = options.a4()
          const spans = harmonySpans(steps, left, right)
          if (!spans.length) return prepareDemo(ctx, steps, left, right, a4, tone, undefined, alive)
          const harmony = harmonyTrack(
            ctx,
            spans,
            a4,
            alive,
            harmonyLevel,
            (voice) => player?.joinDemo(voice),
            options.onError,
          )
          track = harmony
          const [melody] = await Promise.all([
            prepareDemo(ctx, steps, left, right, a4, tone, undefined, alive),
            harmony.update(),
          ])
          return {
            schedule(...args) {
              melody.schedule(...args)
              harmony.schedule(...args)
            },
          }
        },
      },
      {
        move(frame) {
          position = frame.position
          if (!frame.beforeFirstTick) {
            const beat = meter.start + position
            index.value = Math.min(right, atBeat(steps, beat + 1e-9))
            holdBeat.value = heldQuarter(steps[index.value], beat)
          }
        },
        finish: stop,
        error(message) {
          stop()
          options.onError(message || tr('compositionPlayback.previewInterruptedCheckAudioOutputOr'))
        },
      },
    )
    void player.start()
  }

  watch([options.bpm, options.audible, loop], () => player?.update(options.bpm(), loop(), rhythm()))
  watch(harmonyLevel, () => track?.update())
  function hide() {
    if (document.hidden) stop()
  }
  document.addEventListener('visibilitychange', hide)
  window.addEventListener('blur', stop)
  onScopeDispose(() => {
    stop()
    document.removeEventListener('visibilitychange', hide)
    window.removeEventListener('blur', stop)
  })
  return { playing, paused, index, holdBeat, toggle, stop, previewing, previewChord, stopChord }
}
