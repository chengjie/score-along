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
  if (!shift) return '原谱音高'
  const amount = Math.abs(shift)
  const distance = amount === 12 ? '八度' : ' ' + amount + ' 个半音'
  return '比谱面' + (shift > 0 ? '高' : '低') + distance
}
