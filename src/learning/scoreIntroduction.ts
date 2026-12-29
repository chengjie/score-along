import { tr, uiLabel } from '../i18n'
import { inspect } from './analysis'
import { editionWork, study } from './repertoire'
import type { Sheet } from './scoreFiles'
import { keyName, meter } from './scoreLibrary'

function combine(v0: string, v1: string) {
  return tr('scoreIntroduction.combine', { v0, v1 })
}

export function defaultIntroduction(sheet: Pick<Sheet, 'id' | 'steps'>) {
  const work = editionWork(sheet.id)
  if (work) return [study[work.id][3], work.guide, work.harmony].map(uiLabel).reduce(combine)

  const { steps } = sheet
  if (!steps.length) return tr('scoreIntroduction.thisScoreHasNoNotesYet')
  const count = steps.reduce((n, step, i) => n + Number(!i || step.offset === 0), 0)
  const key = keyName(sheet)
  const time = meter(sheet)
  const tonic = key && '1=' + key
  const meterText = time && tr('scoreIntroduction.meter', { v0: time })
  const opening =
    tonic && meterText
      ? tr('scoreIntroduction.opening', { v0: tonic, v1: meterText })
      : tonic || meterText
  const summary = opening
    ? tr('scoreIntroduction.totalBarsInThisScore', { v0: count }) +
      tr('scoreIntroduction.startingIn', { v0: opening })
    : tr('scoreIntroduction.barCount', { v0: count })
  const describe = (tip: string) => combine(summary, tip)
  const { high, low, signatures, leaps, motives } = inspect(steps)
  if (high < 0) return describe(tr('scoreIntroduction.theMainPartContainsOnlyRests'))

  // Imported measure numbers can be arbitrary text. Never fill the editor with a long label.
  const at = (bar: string) =>
    bar && bar.length <= 16 ? tr('recorder.bar', { v0: bar }) : tr('scoreIntroduction.inThisScore')
  const change = signatures.find((s) => s.meter !== signatures[0].meter || s.key !== signatures[0].key)
  if (change) {
    const changes = [
      change.meter !== signatures[0].meter &&
        tr('scoreIntroduction.theMeterChangesTo', { v0: change.meter }),
      change.key !== signatures[0].key && tr('scoreIntroduction.theKeySignatureChanges'),
    ].filter(Boolean)
    if (changes.length)
      return describe(
        tr('scoreIntroduction.practiceSlowlyAcrossTheTwoBars', {
          v0: at(change.bar),
          v1:
            changes.length === 1
              ? changes[0]
              : tr('scoreIntroduction.changes', { v0: changes[0], v1: changes[1] }),
        }),
      )
  }
  const leap = leaps[0]
  if (leap) {
    const direction =
      steps[leap.left].midi! < steps[leap.right].midi!
        ? tr('phrasing.ascending')
        : tr('hands.descending')
    return describe(
      tr('scoreIntroduction.hasALeapOfSemitonesFind', {
        v0: at(leap.bar),
        v1: direction,
        v2: leap.interval,
      }),
    )
  }
  if (high === low) return describe(tr('scoreIntroduction.theMainMelodyUsesASingle'))
  const repeated = motives[0]
  if (
    repeated &&
    repeated[0].bar !== repeated[1].bar &&
    repeated.slice(0, 2).every((r) => r.bar.length <= 16)
  )
    return describe(
      tr('scoreIntroduction.barsAndShareASimilarFour', { v0: repeated[0].bar, v1: repeated[1].bar }),
    )
  const entry = steps.find((step, i) => step.midi !== null && steps[i - 1]?.midi === null)
  if (entry) return describe(tr('scoreIntroduction.hasAnEntranceAfterARest', { v0: at(entry.bar) }))
  return describe(tr('scoreIntroduction.theHighestNoteFirstAppearsIn', { v0: at(steps[high].bar) }))
}

// Store only the user's wording. Default text follows future edits to the score.
export function customIntroduction(text: string, fallback: string) {
  const value = text.trim()
  return value === fallback ? '' : value
}
