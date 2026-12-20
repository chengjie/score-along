import { expect, it } from 'vitest'
import { canStore, put, saveGroup } from '../src/learning/shelf'

it('only documents, manual recordings and song settings can be saved during practice', async () => {
  for (const kind of ['sheet', 'tape', 'vocalSetup']) expect(canStore(kind)).toBe(true)
  const obsolete = ['study', 'exam', 'performance', 'singing', 'ear', 'activity', 'attempt'].map(
    (kind) => ({ id: kind, kind, time: 1 }),
  )
  // No IndexedDB is present here. Even opening a write transaction would fail.
  for (const row of obsolete) {
    expect(canStore(row.kind)).toBe(false)
    await put(row)
  }
  await saveGroup(obsolete)
})
