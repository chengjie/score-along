import { tr } from '../i18n'
export const maxHarmonicaTranspose = 24

// Saved offsets already include the octave added for C4 notation. Scores
// retaining their legacy C5 reference only include the player's transposition.
export function validHarmonicaShift(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= -maxHarmonicaTranspose &&
    value <= 12 + maxHarmonicaTranspose
  )
}

export function harmonicaShiftLabel(shift = 0) {
  if (!shift) return tr('harmonicaShift.asWritten')
  const amount = Math.abs(shift)
  if (amount === 12) return tr(shift > 0 ? 'harmonicaShift.octaveAbove' : 'harmonicaShift.octaveBelow')
  if (amount === 1) return tr(shift > 0 ? 'harmonicaShift.oneAbove' : 'harmonicaShift.oneBelow')
  return tr(shift > 0 ? 'harmonicaShift.above' : 'harmonicaShift.below', { v0: amount })
}
