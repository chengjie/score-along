import type { ToneChoice } from '../tones'
import type { Level } from '../samples'
import type { Settings } from './session'
export type Preferences = Settings & {
  low: number
  high: number
  minutes: number
  tone: ToneChoice
  dynamics: Level
}
