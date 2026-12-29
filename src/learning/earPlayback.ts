import { tr } from '../i18n'
import { createSampleEvents, prepareSampleVoice } from './demo'

// One audio context per open page. Each play owns a separate output so a new
// question can silence all queued notes without waiting for pending decodes.
export function createEarPlayback() {
  let context: AudioContext | undefined
  let cancel: (() => void) | undefined
  let disposed = false

  function stop() {
    cancel?.()
  }
  function hide() {
    if (document.hidden) stop()
  }

  function play(
    groups: number[][],
    tone: 'piano' | 'harmonica',
    a4: number,
    onGroup?: (index: number) => void,
    slow = false,
  ): Promise<boolean> {
    stop()
    if (disposed || document.hidden) return Promise.resolve(false)
    return new Promise<boolean>((resolve, reject) => {
      if (!groups.length || !Number.isFinite(a4) || a4 < 400 || a4 > 480)
        throw Error(tr('earPlayback.invalidEarTrainingQuestionOrReference'))
      const { events, add } = createSampleEvents(a4)
      const starts: number[] = []
      let duration = 0
      for (const group of groups) {
        if (!group.length) throw Error(tr('earPlayback.thisQuestionHasNoNotes'))
        if (starts.length) duration += 0.45
        starts.push(duration)
        for (const [i, midi] of group.entries()) {
          if (!Number.isInteger(midi) || midi < 0 || midi > 127)
            throw Error(tr('earPlayback.invalidEarTrainingPitch'))
          if (i) duration += slow ? 0.44 : 0.12
          add(duration, duration + 0.56, midi, 1)
          duration += 0.56
        }
      }

      if (!context || context.state === 'closed') context = new AudioContext()
      const ctx = context
      const output = ctx.createGain()
      let frame = 0
      const interrupt = () => finish(false)
      const live = () => cancel === interrupt
      const timeout = setTimeout(() => fail(Error(tr('earPlayback.earTrainingAudioTookTooLong'))), 5000)
      cancel = interrupt
      function finish(completed: boolean, error?: Error) {
        if (!live()) return
        cancel = undefined
        clearTimeout(timeout)
        cancelAnimationFrame(frame)
        output.disconnect()
        if (error) reject(error)
        else resolve(completed)
      }
      function fail(error: unknown) {
        finish(
          false,
          error instanceof Error ? error : Error(tr('earPlayback.couldnTPlayEarTrainingAudio')),
        )
      }

      async function start() {
        if (ctx.state !== 'running') await ctx.resume()
        if (!live()) return
        const voice = await prepareSampleVoice(ctx, events, tone, live)
        if (!live()) return
        clearTimeout(timeout)
        output.connect(ctx.destination)
        // All attacks share one clock, even for comparisons. Animation frames
        // only update labels and completion, never start individual notes.
        const origin = ctx.currentTime + 0.04
        voice.schedule(0, duration, origin, 1, output)
        let next = 0
        function update() {
          if (!live()) return
          try {
            if (ctx.state !== 'running')
              throw Error(tr('earPlayback.playbackStoppedCheckYourAudioOutput'))
            while (next < starts.length && ctx.currentTime >= origin + starts[next]) {
              onGroup?.(next)
              next++
              if (!live()) return
            }
            if (ctx.currentTime >= origin + duration) finish(true)
            else frame = requestAnimationFrame(update)
          } catch (error) {
            fail(error)
          }
        }
        update()
      }
      void start().catch(fail)
    })
  }

  document.addEventListener('visibilitychange', hide)
  function dispose() {
    disposed = true
    stop()
    document.removeEventListener('visibilitychange', hide)
    if (context && context.state !== 'closed') void context.close().catch(() => {})
    context = undefined
  }
  return { play, stop, dispose }
}
