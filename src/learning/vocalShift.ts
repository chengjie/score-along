import { tr, uiLabel } from '../i18n'
export const registers = {
  original: '原谱八度',
  lower: '低八度',
  higher: '高八度',
  free: '自由八度',
}
export type VocalRegister = keyof typeof registers
export type VocalSettings = { register?: VocalRegister; transpose?: number }

// Legacy performances have neither field and are in the original register.
export function validVocalSettings(row: {
  instrument: string
  register?: unknown
  transpose?: unknown
}) {
  if (row.register === undefined && row.transpose === undefined) return true
  return (
    row.instrument === 'voice' &&
    (row.register === undefined ||
      (typeof row.register === 'string' && Object.hasOwn(registers, row.register))) &&
    (row.transpose === undefined ||
      (typeof row.transpose === 'number' &&
        Number.isInteger(row.transpose) &&
        Math.abs(row.transpose) <= 12))
  )
}

export function vocalShift(register: VocalRegister, transpose: number) {
  const key = Number.isFinite(transpose) ? Math.max(-12, Math.min(12, Math.round(transpose))) : 0
  return key + (register === 'lower' ? -12 : register === 'higher' ? 12 : 0)
}

export function vocalLabel({ register = 'original', transpose = 0 }: VocalSettings) {
  const shift = transpose
    ? ' · ' + (transpose > 0 ? '+' : '') + transpose + tr('scoreJudge.semitones')
    : ''
  return uiLabel(registers[register]) + shift
}

export function sameVocalSettings(a: VocalSettings, b: VocalSettings) {
  return (
    (a.register ?? 'original') === (b.register ?? 'original') &&
    (a.transpose ?? 0) === (b.transpose ?? 0)
  )
}

// Keep detected MIDI unchanged. Only free-register singing folds the distance
// to the nearest octave of the shifted target, never the raw pitch trajectory.
export function pitchDistance(midi: number, target: number, free: boolean) {
  const difference = midi - target
  return free ? difference - 12 * Math.round(difference / 12) : difference
}
