import type { VocalNote } from './vocalImport'
import type { Rhythm, VocalGrid } from './vocalRhythm'

export type Mode = 'mix' | 'dry'
export type Engine = 'native' | 'lite'
export type Note = VocalNote & { reviewed?: boolean }
export type Edit = { index: number; first: number; removed: Note[]; count: number; highOnly: boolean }
export type Melody = {
  notes: Note[]
  baseline?: Note[]
  beforeReview?: Note[]
  highOnly: boolean
  undo: Edit[]
  redo?: Edit[]
  draft: Note
  index: number
  position: number
  timing: VocalGrid
  standard: boolean
  timeOrder?: boolean
  zoom?: number
  loop?: [number, number]
  rate?: number
  hearBeat?: boolean
  audition?: 'song' | 'voice' | 'backing' | 'melody'
  autoListen?: boolean
}
export type SongSession = {
  active: Melody
  other?: Melody
  originalMode: boolean
  detail: string
  estimate?: Rhythm
}
export type Options = { mode: Mode; method: 'auto' | 'lite'; a4: number }
export type Version = Options & {
  id: string
  created: number
  engine: Engine
  signature: string
  duration: number
  notes: number
  pending: number
  high: number
  reviewed: number
  original: boolean
  position: number
  bpm: number
  leadBytes: number
  leadRate: number
  resultBytes: number
  elapsed: number
  warning?: string
}
export type SongRange = { start: number; end: number }
export type SongPlayback = { speed: number; shift: number; octave: number; freeOctave?: boolean }
export type PracticeTarget = Partial<SongPlayback> & { id: string; version?: string; range?: SongRange }
export type SongAttempt = SongRange &
  SongPlayback & {
    at: number
    key: string
    reference: number
    voiced: number
    /** Earlier attempts used ±50 cents and have no stored tolerance. */
    toleranceCents?: 75
    inTune: number
    issue?: SongRange & { direction: 'high' | 'low' }
  }
export type SeparationEngine = 'lite' | 'karaoke' | 'hq' | 'trio'
export type SeparationMethod = SeparationEngine | 'compare'
export type StemChoices = Record<'vocals' | 'harmony' | 'instrumental', 'hq' | 'karaoke'>
export type SongStems = {
  id: string
  engine: SeparationEngine
  created: number
  frames: number
  vocalsBytes: number
  instrumentalBytes: number
  harmonyBytes?: number
  choices?: StemChoices
}
export type StemVolumes = { vocalVolume: number; backingVolume: number; harmonyVolume?: number }
export type SongPracticeSettings = Partial<SongPlayback & StemVolumes> & {
  lrc: string
  offset: number
  range?: SongRange
  ignored?: (SongRange & { key: string })[]
  history?: SongAttempt[]
}

export type Song = {
  practice?: SongPracticeSettings
  libraryMix?: StemVolumes
  stems?: SongStems
  schema: 1
  id: string
  filename: string
  original: string
  type: string
  bytes: number
  duration: number
  title: string
  artist: string
  tags: string[]
  favorite: boolean
  cover?: string
  created: number
  opened: number
  removed?: number
  versions: Version[]
  current?: string
  lastVersion?: string
  links: {
    id: string
    version: string
    original: boolean
    /** Add to audio seconds to get score seconds at the original tempo. */
    scoreOffset?: number
  }[]
  job?: ((Options & { separation?: never }) | { separation: SeparationMethod }) & {
    state: 'queued' | 'running' | 'interrupted' | 'failed'
    order: number
    error?: string
  }
}
