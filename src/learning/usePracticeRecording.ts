import { tr, locale } from '../i18n'
import { reactive } from 'vue'
import { selectedInput } from '../audio'
import { PhraseRecorder } from './phraseRecorder'
import type { ScoreSamples } from './scoreInput'
import { ScoreRecording, type ScoreExcerpt } from './scoreRecording'
import type { ScorePlayer } from './scorePlayback'
import { put } from './shelf'
import { makeTape, rate, tapeUrl } from './tape'

type Source = {
  id: string
  title: string
  range: string
  bpm: number
  guided: boolean
  harmonicaShift?: number
}

export function usePracticeRecording() {
  const state = reactive({
    enabled: false,
    pending: false,
    joining: false,
    paused: false,
    elapsed: 0,
    active: false,
    scored: false,
    previousScore: false,
    capped: false,
    partial: false,
    seconds: 0,
    range: '',
    replaying: false,
    replayIndex: null as number | null,
    saving: false,
    saved: false,
    reviewId: '',
    tapeId: '',
    error: '',
  })
  let recorder: PhraseRecorder | undefined
  let scored: ScoreRecording | undefined
  let clip: { audio: Int16Array; source: Source; time: number; reviewId?: string } | undefined
  let source: Source
  let player: HTMLAudioElement | undefined

  // Keep the last take until the replacement is playable. Its audio must
  // never be paired with a later score, even when recording is turned off.
  function beginScoreAttempt() {
    state.tapeId = state.reviewId = ''
    state.previousScore = !!clip && state.scored
    state.error = ''
  }

  function startScore(info: Source, originMs: number, durationMs: number): ScoreSamples {
    state.tapeId = state.reviewId = ''
    const input = (scored = new ScoreRecording(originMs, durationMs))
    source = info
    state.scored = state.active = true
    state.error = ''
    return (block, startMs, sampleRate) => {
      if (scored !== input) return
      input.write(block, startMs, sampleRate)
      state.elapsed = Math.floor(input.elapsed * 10) / 10
      state.capped = input.limited && input.complete
    }
  }
  function start(info: Source, midPractice = false) {
    state.tapeId = state.reviewId = ''
    if (!recorder) {
      recorder = new PhraseRecorder(selectedInput.value, !info.guided)
      source = info
    }
    state.active = true
    state.pending = !midPractice
    state.joining = midPractice
    state.paused = false
    state.error = ''
    return recorder
  }
  function progress() {
    if (recorder) state.elapsed = Math.floor(recorder.elapsed * 10) / 10
  }
  function hold() {
    progress()
    if (state.joining && !recorder?.elapsed) {
      state.enabled = false
      return clear()
    }
    state.joining = false
    state.paused = true
  }
  async function toggleInput(clock: ScorePlayer, info: Source) {
    if (state.pending || state.saving || clip) return
    if (state.active && !state.paused) {
      clock.pauseRecording()
      return hold()
    }
    const input = start(info, true)
    const connected = await clock.startRecording(input, (message) => {
      if (recorder !== input) return
      hold()
      state.error = message
    })
    if (connected && recorder === input) state.joining = false
  }
  function finish(early = false) {
    const input = scored ?? recorder
    if (!input) return
    const { audio, limited } = input
    const partial = scored ? !scored.complete : early
    recorder?.stop()
    recorder = undefined
    const skipped = !audio && (!!scored || state.joining || state.paused)
    scored = undefined
    state.capped = false
    state.joining = state.paused = state.pending = state.active = false
    state.elapsed = 0
    if (skipped) {
      state.scored = state.previousScore
      return
    }
    if (!audio) {
      state.error = tr('usePracticeRecording.lessThan025SecondsOf')
      return
    }
    state.previousScore = state.saved = false
    state.tapeId = state.reviewId = ''
    state.partial = partial || limited
    clip = { audio, source, time: Date.now() }
    state.range = source.range
    state.seconds = audio.length / rate
    if (limited && !partial)
      state.error = state.scored
        ? tr('usePracticeRecording.onlyTheFirst10MinutesWere')
        : tr('usePracticeRecording.the10MinuteRecordingLimitEnded')
  }
  // Attach an opaque identifier in memory only. The tape is still written
  // exclusively by the explicit Save action, in either order with the review.
  function linkReview(id: string) {
    if (
      !id ||
      !clip ||
      !state.scored ||
      state.active ||
      state.previousScore ||
      state.partial ||
      state.saved ||
      state.saving ||
      (clip.reviewId && clip.reviewId !== id)
    )
      return false
    clip.reviewId = id
    return true
  }
  function stopReplay() {
    if (!player) return false
    const audio = player
    player = undefined
    state.replaying = false
    state.replayIndex = null
    audio.onended = audio.onerror = null
    audio.pause()
    URL.revokeObjectURL(audio.src)
    audio.removeAttribute('src')
    return true
  }
  function cueNote(part: ScoreExcerpt) {
    // Start playback in the click handler. A second click selecting a bar
    // goes through the reader's normal pause/seek path.
    void replay(part, true)
  }
  function stopNote() {
    if (state.replayIndex !== null) stopReplay()
  }
  async function replay(part?: ScoreExcerpt, singleNote = false) {
    if (player) {
      const same = state.replayIndex === (part?.index ?? null)
      stopReplay()
      if (same && !singleNote) return
    }
    if (!clip) return
    const audio = (player = new Audio())
    const failed = () => {
      if (player !== audio) return
      stopReplay()
      state.error = tr('usePracticeRecording.playbackFailedCheckYourOutputDevice')
    }
    state.error = ''
    try {
      let samples = part
        ? clip.audio.subarray(Math.floor(part.from * rate), Math.ceil(part.to * rate))
        : clip.audio
      if (singleNote) {
        // Cut edges need a brief fade. Never edit the underlying recording.
        samples = samples.slice()
        const fade = Math.min(Math.floor(samples.length / 2), Math.round(rate * 0.003))
        for (let i = 0; i < fade; i++) {
          samples[i] *= i / fade
          samples[samples.length - 1 - i] *= i / fade
        }
      }
      audio.src = tapeUrl(samples)
      audio.onended = stopReplay
      audio.onerror = failed
      state.replaying = true
      state.replayIndex = part?.index ?? null
      await audio.play()
    } catch {
      failed()
    }
  }
  async function save(sheetId?: string) {
    const take = clip
    if (!take || state.saving || state.saved) return
    state.saving = true
    state.error = ''
    try {
      const { source: info, audio, time } = take
      const title =
        info.title.slice(0, 48) +
        ' · ' +
        info.range +
        ' · ' +
        new Date(time).toLocaleString(locale.value)
      const tape = makeTape(
        audio,
        title,
        info.bpm,
        info.id === sheetId ? sheetId : undefined,
        info.guided
          ? tr('scorePractice.slowPhrases')
          : state.scored
            ? tr('usePracticeRecording.playAlongScoring')
            : tr('usePracticeRecording.sightReading'),
      )
      if (info.harmonicaShift) tape.harmonicaShift = info.harmonicaShift
      if (take.reviewId) tape.reviewId = take.reviewId
      await put(tape)
      if (clip === take) {
        state.saved = true
        state.reviewId = tape.reviewId ?? ''
        state.tapeId = tape.id
      }
    } catch {
      if (clip === take) state.error = tr('usePracticeRecording.couldnTSaveTheRecordingCheck')
    } finally {
      state.saving = false
    }
  }
  function clear() {
    stopReplay()
    recorder?.stop()
    recorder = undefined
    scored = undefined
    clip = undefined
    state.tapeId = state.reviewId = ''
    state.previousScore = state.scored = state.capped = false
    state.pending = state.active = state.partial = state.saved = false
    state.joining = state.paused = false
    state.seconds = state.elapsed = 0
    state.error = state.range = ''
  }
  function warning() {
    if (state.saving) return tr('usePracticeRecording.savingTheRecordingPleaseWait')
    if ((state.seconds && !state.saved) || state.active)
      return tr('usePracticeRecording.thisRecordingIsUnsavedDiscardingIt')
    return ''
  }
  return {
    state,
    start,
    beginScoreAttempt,
    linkReview,
    startScore,
    progress,
    hold,
    toggleInput,
    finish,
    cueNote,
    stopNote,
    stopReplay,
    replay,
    save,
    clear,
    warning,
  }
}
export type PracticeRecordingState = ReturnType<typeof usePracticeRecording>['state']
