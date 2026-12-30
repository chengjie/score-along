import {
  addMusic,
  changeSong,
  enqueueMusic,
  libraryFailure,
  loadMusic,
  musicActivity,
  musicIndex,
  readSession,
  saveSession,
  songById,
  trashSong,
} from './musicLibrary'
import { musicList, musicRead, musicPurge } from './musicStore'
import { songInfo } from './musicMetadata'
import { activeVersion, validate, clone, makeSession } from './musicState'
import { reviewRisk } from './vocalReview'
import { createApp, nextTick, watch } from 'vue'
import { exportMusic, importMusic } from './musicBackup'
import MusicLibrary from '../components/MusicLibrary.vue'

// --verify-launch --verify-music. Add --verify-vocal only for first analysis. Rust
// supplies an isolated catalog. No file path or audio traverses a log.
export async function verifyMusic(log: (stage: string) => void) {
  const rows = await musicList<{ id: string; fixture?: string; filename?: string }>()
  const incoming = rows.filter((row) => row.fixture)
  const samples: File[] = []
  for (const { id, fixture, filename } of incoming) {
    validate(fixture === 'flac' || fixture === 'mp3')
    const data = await musicRead(id, 'fixture.' + fixture)
    samples.push(
      new File([data.slice().buffer], filename || 'Sample.' + fixture, {
        type: fixture === 'mp3' ? 'audio/mpeg' : 'audio/flac',
      }),
    )
    await musicPurge(id)
  }
  const started = performance.now()
  await loadMusic()
  log('library catalog ms=' + Math.round(performance.now() - started))
  const ids: string[] = []
  for (const file of samples) {
    const type = file.name.split('.').pop()
    const then = performance.now()
    const { song, duplicate } = await addMusic(file)
    validate(!duplicate)
    const id = song.id
    ids.push(id)
    const t = performance.now()
    log('library ' + type + ' copied ms=' + Math.round(t - then))
    await enqueueMusic(id, { mode: 'mix', method: 'auto', a4: 440 })
    let checkpoint = -1
    const step = watch(musicActivity, (state) => {
      if (state && Math.floor(state.progress * 10) !== checkpoint) {
        checkpoint = Math.floor(state.progress * 10)
        log('library ' + type + ' ' + state.stage + ' ' + Math.round(state.progress * 100) + '%')
      }
    })
    const running = () =>
      !!songById(id)?.job && songById(id)?.job?.state !== 'failed' && !libraryFailure.value
    if (running())
      await new Promise<void>((resolve) => {
        const stop = watch(running, (value) => {
          if (!value) {
            stop()
            resolve()
          }
        })
      })
    step()
    const error = songById(id)?.job?.error || libraryFailure.value
    if (error) throw Error('analysis: ' + error)
    const done = songById(id)!
    const v = activeVersion(done)
    validate(v?.engine === 'native' && v.leadBytes > 0 && !done.job)
    log(
      'library ' +
        type +
        ' ' +
        JSON.stringify({
          firstMs: Math.round(performance.now() - then),
          analysisAndSaveMs: Math.round(performance.now() - t),
          notes: v.notes,
          pending: v.pending,
        }),
    )
    const repeat = await addMusic(new File([file], 'duplicate.' + type, { type: file.type }))
    validate(repeat.duplicate && repeat.song.id === id && repeat.song.versions.length === 1)
    await changeSong(id, (s) => {
      s.title = 'Local ' + type
      s.favorite = true
      s.tags = ['Test']
    })
    await trashSong(id)
    validate(songById(id)?.removed)
    await trashSong(id, true)
    const snapshot = await readSession(done, v)
    const main = snapshot.active
    const pending = main.notes.findIndex((n) => reviewRisk(n) !== 'pass')
    validate(snapshot.other && pending >= 0)
    main.notes[pending].reviewed = true
    main.index = pending
    main.draft = clone(main.notes[pending])
    main.position = main.draft.start
    main.highOnly = true
    snapshot.other.highOnly = false
    const next = { ...snapshot, active: snapshot.other, other: main, originalMode: true }
    await saveSession(id, v.id, next)
    const detail = await readSession(songById(id)!, activeVersion(songById(id)!)!)
    validate(detail.originalMode && !detail.active.highOnly && detail.other?.highOnly)
    await saveSession(id, v.id, snapshot)
    log('library ' + type + ' duplicate/rename/favorite/trash/restore/two modes OK')
  }
  if (!ids.length) ids.push(...musicIndex.value.map((s) => s.id))
  validate(ids.length === 2)
  let jobs = 0
  const unwatch = watch(
    musicActivity,
    (activity) => {
      if (activity) jobs++
    },
    { flush: 'sync' },
  )
  const root = document.createElement('div')
  root.className = 'shell'
  document.body.append(root)
  const app = createApp(MusicLibrary, { visible: true, a4: 440, fromVocal: false })
  const library = app.mount(root) as unknown as { flush(): Promise<boolean> }
  const waitFor = (selector: string) =>
    new Promise<void>((resolve, reject) => {
      if (root.querySelector(selector)) {
        resolve()
        return
      }
      const timeout = setTimeout(() => {
        observer.disconnect()
        reject(Error('Expected control: ' + selector))
      }, 15000)
      const observer = new MutationObserver(() => {
        if (!root.querySelector(selector)) return
        observer.disconnect()
        clearTimeout(timeout)
        resolve()
      })
      observer.observe(root, { childList: true, subtree: true, attributes: true })
    })
  await waitFor('.music-row')

  for (const id of ids) {
    const song = songById(id)!
    const v = activeVersion(song)
    validate(
      v &&
        song.favorite &&
        song.tags.includes('Test') &&
        !song.removed &&
        !song.job &&
        song.versions.length === 1,
    )
    const row = [...root.querySelectorAll('.music-row')].find((r) =>
      r.textContent?.includes(song.title),
    )
    validate(row)
    const t = performance.now()
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
    await waitFor('.vocal-import .editor-top .seg button')
    const ms = performance.now() - t
    await waitFor('.sources-picker button:nth-child(2):enabled')
    await waitFor('.sources-picker button:first-child:enabled')
    await waitFor('.sources-picker button:nth-child(3):enabled')
    validate(root.querySelectorAll('.sources-picker button').length === 4)
    const complete = performance.now() - t
    const session = await readSession(song, v)
    const active = session.active
    validate(
      !session.originalMode &&
        session.other &&
        active.highOnly &&
        !session.other.highOnly &&
        active.notes[active.index]?.reviewed &&
        active.position === active.notes[active.index].start &&
        v.reviewed === 1,
    )
    const modes = root.querySelectorAll<HTMLButtonElement>('.editor-top .seg button')
    validate(modes.length === 2 && modes[0].getAttribute('aria-pressed') === 'true')
    for (const i of [1, 0]) {
      modes[i].click()
      await nextTick()
      validate(modes[i].getAttribute('aria-pressed') === 'true' && (await library.flush()))
      const saved = await readSession(songById(id)!, activeVersion(songById(id)!)!)
      validate(saved.originalMode === !!i && saved.active.highOnly === !i)
    }
    root.querySelector<HTMLButtonElement>('.work-head button')!.click()
    await waitFor('.music-row')
    log(
      'library ' +
        song.original +
        ' ' +
        JSON.stringify({
          cold: !samples.length,
          editMs: Math.round(ms),
          audioMs: Math.round(complete),
          originalBytes: song.bytes,
          voiceBytes: v.leadBytes,
          resultBytes: v.resultBytes,
          pending: v.pending,
          reviewed: v.reviewed,
          main: active.notes.length,
          detail: session.other.notes.length,
          versions: song.versions.length,
        }),
    )
  }

  unwatch()
  validate(!jobs)
  log('library reopens analysis jobs=' + jobs)
  app.unmount()
  root.remove()
  validate(await exportMusic(ids))
  const restore = await importMusic()
  validate(restore?.added === 0 && restore.skipped === ids.length)
  log('library backup/validate/deduplicate OK')
  if (!samples.length && !('__studioVoiceCheck' in window)) {
    // End a model-free restart check by exporting the pristine analysis
    // from the isolated catalog. Never retain diagnostic edits in this file.
    for (const id of ids) {
      const s = songById(id)!
      const v = activeVersion(s)!
      const session = await readSession(s, v)
      validate(session.active.baseline && session.other?.baseline && session.estimate)
      const pristine = makeSession(
        {
          notes: session.active.baseline,
          beforeReview: session.active.beforeReview,
          original: { notes: session.other.baseline, beforeReview: session.other.beforeReview },
          detail: session.detail,
        },
        session.estimate,
      )
      const info = await songInfo(await musicRead(s.id, s.original), s.filename)
      await saveSession(s.id, v.id, pristine)
      await changeSong(id, (item) => {
        Object.assign(item, info)
        item.opened = 0
        delete item.lastVersion
        item.tags = []
        item.favorite = false
        validate(activeVersion(item)?.reviewed === 0)
      })
    }
    validate(await exportMusic(ids, true))
    log('library original results with vocal cache exported')
  }
}
