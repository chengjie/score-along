import { tr } from '../i18n'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export type StripState = {
  bpm: number
  accents: number[]
  beat: number
  volume: number
  running: boolean
  silent: boolean
  night: boolean
  blocked: boolean
  clock: string
  notice: string
}
export type StripAction =
  | 'toggle'
  | 'mute'
  | 'expand'
  | 'pin'
  | 'close'
  | { bpm: number }
  | { accent: number }

type StripInput = StripAction | 'ready' | 'rendered' | 'overflow'

export function stripInput(payload: StripInput) {
  return invoke<void>('metronome_relay', { payload })
}

async function waitFor<T>(signal: Promise<T>, message: string) {
  let timer = 0
  try {
    return await Promise.race([
      signal,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error(message)), 3500)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Subscribe before creation. The strip requests a snapshot once its own listener
// is ready, including on WebView reload. Only hand off after the first render.
export async function openStrip(
  initial: StripState,
  action: (value: StripAction) => void,
  closed: () => void,
) {
  if (!isTauri()) throw Error(tr('metronomeWindow.useTheMacAppToPin'))
  let snapshot = initial
  let created = false
  let active = false
  let ended = false
  let closing: Promise<void> | undefined
  let rendered!: (ok: boolean) => void
  let destroyed!: () => void
  const ready = new Promise<boolean>((resolve) => (rendered = resolve))
  const gone = new Promise<void>((resolve) => (destroyed = resolve))
  const stops: UnlistenFn[] = []

  function release() {
    ended = true
    for (const stop of stops.splice(0)) stop()
  }
  function send(payload: StripState) {
    if (ended || closing) return
    snapshot = payload
    void invoke('metronome_relay', { payload }).catch(() => rendered(false))
  }
  async function destroy() {
    try {
      await invoke('metronome_window', { open: false })
      await waitFor(gone, tr('metronomeWindow.theMiniBarTookTooLong'))
    } finally {
      release()
    }
  }
  function close() {
    if (ended) return Promise.resolve()
    return (closing ??= destroy())
  }

  try {
    stops.push(
      await listen<StripInput>(
        'metronome-input',
        ({ payload }) => {
          if (closing || ended) return
          if (payload === 'ready') send(snapshot)
          else if (payload === 'rendered' || payload === 'overflow') rendered(payload === 'rendered')
          else if (active) action(payload)
        },
        { target: { kind: 'WebviewWindow', label: 'main' } },
      ),
    )
    stops.push(
      await listen(
        'metronome-closed',
        () => {
          destroyed()
          rendered(false)
          release()
          if (active && !closing) closed()
        },
        { target: { kind: 'WebviewWindow', label: 'main' } },
      ),
    )
    await invoke('metronome_window', { open: true })
    created = true
    if (!(await waitFor(ready, tr('metronomeWindow.theMiniBarTookTooLong2'))) || ended)
      throw Error(tr('metronomeWindow.theMiniBarDidnTFit'))
    active = true
    return { send, close }
  } catch (error) {
    if (created) await close()
    else release()
    throw error
  }
}
