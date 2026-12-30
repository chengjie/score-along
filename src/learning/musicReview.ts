import { ref } from 'vue'
import { changeSong, readSession, saveSession, songById } from './musicLibrary'
import { bytesOf, readResult, summarize, transferEdits, validate, coerceError } from './musicState'
import { musicRead } from './musicStore'
import type { Song, SongSession, Version, Melody } from './musicTypes'

type Pending = { id: string; version: string; session: SongSession }
const key = 'studio.music.pending.1'

// One editor is active at a time. Keep a small crash recovery record until
// the SQLite/IndexedDB transaction for the newest snapshot has committed.
export function useReviewSave() {
  const saving = ref(false)
  const failure = ref('')
  let pending: Pending | undefined
  let write: Promise<void> | undefined
  async function drain() {
    saving.value = true
    try {
      while (pending) {
        const item: Pending = pending
        await saveSession(item.id, item.version, item.session)
        if (item === pending) {
          pending = undefined
          try {
            localStorage.removeItem(key)
          } catch {
            /* storage unavailable */
          }
        }
      }
      failure.value = ''
    } catch (e) {
      failure.value = coerceError(e)
    } finally {
      saving.value = false
      write = undefined
    }
  }
  async function flush() {
    while (pending || write) {
      await (write ??= drain())
      if (failure.value) return false
    }
    return true
  }
  function change(id: string, version: string, session: SongSession) {
    pending = { id, version, session }
    try {
      localStorage.setItem(key, JSON.stringify(pending))
    } catch {
      /* a full quota still permits a native save */
    }
    void flush()
  }
  async function recover() {
    let raw
    try {
      raw = localStorage.getItem(key)
    } catch {
      return
    }
    if (!raw) return
    const { id, version, session } = JSON.parse(raw) as Pending
    const v = songById(id)?.versions.find((v) => v.id === version)
    if (!v) return
    const bytes = bytesOf(session)
    readResult(bytes, { ...v, resultBytes: bytes.length })
    change(id, version, session)
    await flush()
  }
  function rescue() {
    if (!pending) return
    const link = document.createElement('a')
    link.download = 'ScoreAlong-review.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(pending)], { type: 'application/json' }))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  return { saving, failure, change, recover, flush, rescue }
}

function contrast(a: Melody, b: Melody) {
  // Compare at phrase boundaries, including insertions in gaps and at the end.
  const cuts = new Set<number>([0])
  for (const m of [a, b]) {
    let start = 0
    for (const [i, n] of m.notes.entries()) {
      if (i && (n.start - m.notes[i - 1].end >= 0.45 || n.end - start > 4.5)) {
        cuts.add(n.start)
        start = n.start
      }
    }
  }
  const sorted = [...cuts].sort((x, y) => x - y).filter((x, i, all) => !i || x - all[i - 1] > 0.05)
  const result = []
  for (const [i, start] of sorted.entries()) {
    const part = (m: Melody) =>
      m.notes
        .filter((n) => n.start >= start && n.start < (sorted[i + 1] ?? Infinity))
        .map((n) => [n.midi, Math.round(n.start * 100), Math.round(n.end * 100)])
    const before = part(a),
      after = part(b)
    if (JSON.stringify(before) !== JSON.stringify(after))
      result.push({ start, before: before.length, after: after.length })
  }
  return result
}
export async function compareVersions(song: Song, base: Version, v: Version) {
  const [from, to] = await Promise.all([readSession(song, base), readSession(song, v)])
  const main = (s: SongSession) => (s.originalMode ? s.other! : s.active)
  const detail = (s: SongSession) => (s.originalMode ? s.active : s.other)
  const a = detail(from),
    b = detail(to)
  const { output, copied, skipped } = transferEdits(from, to)
  return {
    diff: contrast(main(from), main(to)),
    detail: a && b ? contrast(a, b) : undefined,
    copied,
    skipped,
    async apply() {
      const bytes = bytesOf(output)
      const copy = {
        ...v,
        ...summarize(output),
        id: crypto.randomUUID(),
        resultBytes: bytes.length,
        created: Date.now(),
      }
      readResult(bytes, copy)
      const files: Record<string, Uint8Array> = { [copy.id + '.json']: bytes }
      if (v.leadBytes) files[copy.id + '.pcm'] = await musicRead(song.id, v.id + '.pcm')
      return changeSong(
        song.id,
        (s) => {
          validate(s.current === base.id && s.versions.some((item) => item.id === v.id))
          s.versions.unshift(copy)
          s.current = copy.id
          s.lastVersion = copy.id
        },
        files,
      )
    },
  }
}
