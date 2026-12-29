import { tr } from '../i18n'
import { isTauri, invoke } from '@tauri-apps/api/core'
import { partsXML } from './parts'
import type { Sheet } from './scoreFiles'

// The library and editor always export the written pitches of every part.
export async function exportScore({
  steps,
  bpm,
  parts,
  tonicOctave,
}: Pick<Sheet, 'steps' | 'bpm' | 'parts' | 'tonicOctave'>) {
  const source = partsXML(steps, bpm, parts ?? [], tonicOctave)
  if (isTauri())
    return tr('exportScore.exportedToDownloads') + (await invoke<string>('save_xml', { source }))
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([source], { type: 'application/xml' }))
  a.download = 'ScoreAlong-Score.musicxml'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  return tr('exportScore.musicxmlExported')
}
