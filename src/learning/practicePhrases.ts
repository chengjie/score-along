import { slurStop, type Step } from './score'

export type PracticePhrase = { left: number; right: number }

// Work from the written rhythm, not the current playback speed: a change of
// tempo should never change which notes are selected for the next repetition.
export function practicePhrases(steps: Step[], breaths: number[] = []): PracticePhrase[] {
  const phrases: PracticePhrase[] = []
  const marked = new Set(breaths)
  let left = 0
  let lastNote = -1
  let firstBar = 0
  let bar = 0
  let boundary = false
  for (const [i, step] of steps.entries()) {
    const prev = steps[i - 1]
    const changed = prev && (step.beats !== prev.beats || step.unit !== prev.unit)
    if (prev && (step.offset <= prev.offset || step.bar !== prev.bar || changed)) {
      bar++
      // An incomplete opening measure counts as a pickup, regardless of
      // whether its label is "0", "1", or a non-numeric MusicXML label.
      if (bar === 1 && step.start - steps[0].start < (steps[0].beats ?? 4) * steps[0].unit - 1e-8)
        firstBar = 1
      if (changed || bar - firstBar >= 2) boundary = true
    }
    if (lastNote >= 0 && marked.has(i)) boundary = true
    if (step.midi === null) continue
    if (lastNote >= 0) {
      const last = steps[lastNote]
      const gap = step.start - last.start - last.length
      if (gap >= last.unit - 1e-8 || /[。！？.!?；;，,]$/u.test(last.lyric?.trim() ?? ''))
        boundary = true
      // If a tie or slur crosses the proposed boundary, defer the split
      // until the next attack. Rests belong to the end of the preceding turn.
      const joined = step.tieIn || last.tieOut || step.slur === '连奏' || slurStop(step.slur)
      if (boundary && !joined) {
        phrases.push({ left, right: i - 1 })
        left = i
        firstBar = bar
        boundary = false
      }
    } else {
      // Leading rests are part of the first phrase, never a separate exercise.
      firstBar = Math.max(firstBar, bar)
      boundary = false
    }
    lastNote = i
  }
  if (lastNote >= 0) phrases.push({ left, right: steps.length - 1 })
  return phrases
}

export function practicePhraseIndex(phrases: PracticePhrase[], index: number) {
  return phrases.findIndex(({ left, right }) => index >= left && index <= right)
}
