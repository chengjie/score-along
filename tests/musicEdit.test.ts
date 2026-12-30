import { describe, expect, it } from 'vitest'
import {
  confirmNext,
  confirmOrdinary,
  draggedNote,
  mergeNote,
  orderedPhrases,
  originalAt,
  pendingIndex,
  replaceNotes,
  selectNote,
  splitNote,
  stepHistory,
} from '../src/learning/musicEdit'
import type { Melody, Note } from '../src/learning/musicTypes'
import { pcmWave } from '../src/learning/musicPlayback'
import { reviewRisk } from '../src/learning/vocalReview'

function example(): Melody {
  const notes: Note[] = [
    { start: 0.05, end: 0.21, midi: 68, risk: 'check' },
    { start: 1, end: 1.3, midi: 69, risk: 'check' },
    { start: 1.35, end: 1.6, midi: 70, risk: 'high', review: 'pitch' },
    { start: 1.7, end: 1.9, midi: 69, risk: 'check' },
    { start: 2.8, end: 3.2, midi: 68, risk: 'pass' },
  ]
  return {
    notes,
    index: 2,
    draft: { ...notes[2] },
    position: 1.35,
    undo: [],
    highOnly: false,
    standard: false,
    timing: { bpm: 100, meter: '4/4', downbeat: 0, fifths: 0 },
  }
}

describe('saved music edits', () => {
  it('never silently acknowledges high risk during a phrase action', () => {
    const original = example()
    const p = orderedPhrases(original)[0]
    expect(p.pending).toEqual([1, 2, 3])
    expect(confirmOrdinary({ ...original, highOnly: true }, p).notes).toBe(original.notes)
    const first = confirmOrdinary(original, p)
    expect(first.notes.map(reviewRisk)).toEqual(['check', 'pass', 'high', 'pass', 'pass'])
    expect(first.index).toBe(2)
    expect(original.notes[1].reviewed).toBeUndefined()
    const second = confirmNext(first)
    expect(second.notes[2].risk).toBe('high')
    expect(second.index).toBe(0)
    expect(stepHistory(stepHistory(second)).notes).toEqual(original.notes)
  })

  it('orders the list by risk or by time and keeps confirmations in the current phrase', () => {
    const original = example()
    expect(orderedPhrases(original).map((p) => p.first)).toEqual([1, 0])
    expect(orderedPhrases({ ...original, timeOrder: true }).map((p) => p.first)).toEqual([0, 1])
    expect(pendingIndex(original, 1)).toBe(3)
    expect(pendingIndex(original, -1)).toBe(1)
    expect(pendingIndex({ ...original, highOnly: true }, 1)).toBe(2)
    const first = confirmNext(original)
    expect(first.index).toBe(3)
    expect(confirmNext(first).index).toBe(1)
    expect(confirmNext({ ...original, highOnly: true }).highOnly).toBe(false)
    const next = selectNote({ ...original, highOnly: true }, 1)
    expect(confirmNext(next)).toBe(next)
  })

  it('shares no mutable corrections between score modes and restores both edit stacks', () => {
    const original = example()
    const edited = replaceNotes(original, 2, 1, [{ ...original.notes[2], midi: 72 }])
    const restored = originalAt(edited, 4)
    expect(restored?.midi).toBe(70)
    expect(original.notes[2].midi).toBe(70)
    const split = splitNote(edited, 1.5)
    expect(split.notes.slice(2, 4).map(reviewRisk)).toEqual(['high', 'high'])
    expect(originalAt(split, 4)).toBeUndefined()
    expect(mergeNote(selectNote(split, 2)).notes).toEqual(edited.notes)
    const removed = replaceNotes(split, 3, 1, [])
    const recovered = stepHistory(JSON.parse(JSON.stringify(removed)))
    expect(recovered.notes).toEqual(split.notes)
    expect(stepHistory(recovered, true).notes).toEqual(removed.notes)
    const branch = mergeNote(recovered)
    expect(branch.redo).toEqual([])
    expect(reviewRisk(mergeNote(selectNote(original, 1)).notes[1])).toBe('high')
  })

  it('clamps edge drags to adjacent events and pitch changes to MIDI bounds', () => {
    const { notes } = example()
    expect(draggedNote(notes, 2, 'start', -20, 4).start).toBe(1.3)
    expect(draggedNote(notes, 2, 'end', 20, 4).end).toBe(1.7)
    expect(draggedNote(notes, 2, 'end', -20, 4).end).toBeCloseTo(1.37)
    expect(draggedNote(notes, 2, 'pitch', 100, 4).midi).toBe(127)
    expect(draggedNote(notes, 2, 'pitch', -100, 4).midi).toBe(0)
    expect(draggedNote(notes, 2, 'start', NaN, 4)).toBe(notes[2])
    expect(notes[2]).toMatchObject({ start: 1.35, end: 1.6, midi: 70 })
  })

  it('preserves local loops, caps history, and supports undo of an empty score', () => {
    let m: Melody = { ...example(), loop: [1, 2] }
    expect(selectNote(m, 1).loop).toEqual([1, 2])
    expect(selectNote(m, 4).loop).toBeUndefined()
    for (let i = 0; i < 108; i++) m = replaceNotes(m, 2, 1, [{ ...m.notes[2], midi: 60 + (i % 2) }])
    expect(m.undo.length).toBe(100)
    const empty = replaceNotes(m, 0, m.notes.length, [])
    expect(empty.index).toBe(0)
    expect(stepHistory(empty).notes).toEqual(m.notes)
  })

  it('passes stereo PCM at its original sample rate to the pitch-preserving slow player', () => {
    const audio = {
      numberOfChannels: 2,
      length: 2,
      sampleRate: 44100,
      getChannelData: (channel: number) => new Float32Array(channel ? [1, -1] : [0, 0.5]),
    } as AudioBuffer
    const data = new DataView(pcmWave(audio))
    expect(data.getUint16(22, true)).toBe(2)
    expect(data.getUint32(24, true)).toBe(44100)
    expect(data.getUint32(40, true)).toBe(8)
    const subclip = new DataView(pcmWave(audio, 1, 2))
    expect(subclip.getUint32(40, true)).toBe(4)
    expect(subclip.getInt16(44, true)).toBe(16384)
    expect(subclip.getInt16(46, true)).toBe(-32767)
    expect([44, 46, 48, 50].map((i) => data.getInt16(i, true))).toEqual([0, 32767, 16384, -32767])
  })
})
