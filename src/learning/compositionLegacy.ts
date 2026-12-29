import { tr } from '../i18n'
import {
  checkMelody,
  compositionDrafts,
  compositionLayout,
  dismissedEditorDraft,
  newComposition,
  storeComposition,
  type Note,
} from './composition'
import { transposePhrase } from './compositionPhrases'
import type { Part } from './scoreFiles'

type EditorDraft = {
  title: string
  raw: string
  notes: Note[]
  tempo: number
  width: number
  root: number
  shift: number
  other?: Part[]
}

// The old editor applied shift only when rendering the main part. Bake
// it into the notes once, keeping unparsed text and other parts untouched.
export function importEditorDraft() {
  try {
    const source = localStorage.getItem('studio.editor.draft')
    if (source === null || localStorage.getItem(dismissedEditorDraft)) return ''
    const drafts = compositionDrafts()
    if (drafts.some((d) => d.legacy)) return ''
    const old: EditorDraft = JSON.parse(source)
    if (
      typeof old.title !== 'string' ||
      typeof old.raw !== 'string' ||
      !Array.isArray(old.notes) ||
      !Number.isFinite(old.tempo) ||
      old.tempo < 30 ||
      old.tempo > 200 ||
      !Number.isInteger(old.shift) ||
      Math.abs(old.shift) > 24
    )
      throw Error()
    const draft = newComposition()
    const music = {
      ...draft.music,
      notes: old.notes.map((n) => ({ ...n, length: Math.round(n.length * 960) / 960 })),
      parts: old.other,
      bpm: Math.round(old.tempo),
      beats: old.width,
      root: old.root,
      cursor: old.notes.length,
    }
    checkMelody(music)
    // A title or custom meter can be the only work in a newly started score.
    if (
      !music.notes.length &&
      !music.parts?.length &&
      !old.raw.trim() &&
      (!old.title.trim() || old.title === draft.name) &&
      old.tempo === draft.music.bpm &&
      old.width === draft.music.beats &&
      old.root === draft.music.root &&
      !old.shift
    )
      return ''
    draft.music = old.shift ? transposePhrase(music, old.shift, true) : music
    compositionLayout(draft.music)
    draft.name = old.title
    draft.category = '编辑谱'
    draft.raw = old.raw
    const octave = (old.root + old.shift - draft.music.root) / 12
    if (old.raw && octave) draft.rawOctave = octave
    draft.legacy = true
    draft.modified = drafts.length ? drafts.at(-1)!.modified - 1 : Date.now()
    try {
      storeComposition(draft)
    } catch {
      return tr('compositionLegacy.couldnTImportAnOlderEditing')
    }
    return ''
  } catch {
    return tr('compositionLegacy.couldnTReadTheOlderEditing')
  }
}
