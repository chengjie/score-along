// Acoustic piano, including the three keys below C1. MIDI stays absolute
// even when the score uses an enharmonic spelling or a transposed part.
export const pianoLow = 21
export const pianoHigh = 108
export const pianoNotes = Array.from({ length: pianoHigh - pianoLow + 1 }, (_, i) => pianoLow + i)

export function pianoKey(midi: number | null) {
  if (midi !== null && Number.isInteger(midi) && midi >= pianoLow && midi <= pianoHigh)
    return { number: midi - pianoLow + 1, black: [1, 3, 6, 8, 10].includes(midi % 12) }
}

// White keys start at the next slot. A black key straddles that same edge.
export function pianoLayout(notes: readonly number[]) {
  let whiteCount = 0
  const keys = notes.map((midi) => {
    const key = pianoKey(midi)!
    const offset = whiteCount
    if (!key.black) whiteCount++
    return { midi, ...key, offset }
  })
  return { whiteCount, keys }
}
