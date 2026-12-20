import type { ObjectDirective } from 'vue'

// Vue emits synchronously. Capture the gesture before resuming the AudioContext,
// so even a first click that ends during decode gets the right duration.
type Press = { end?: (mode: 'tap' | 'release' | 'cancel') => void }
let current: Press | undefined
export const referencePress = () => current
export function pressReference(play: () => void, event: PointerEvent | KeyboardEvent) {
  const press: Press = {}
  const start = performance.now()
  const controller = new AbortController()
  const options = { signal: controller.signal, capture: true }
  function finish(cancel: boolean) {
    controller.abort()
    press.end?.(cancel ? 'cancel' : performance.now() - start >= 250 ? 'release' : 'tap')
  }
  if ('pointerId' in event) {
    window.addEventListener(
      'pointerup',
      (e) => {
        if (e.pointerId === event.pointerId) finish(false)
      },
      options,
    )
    window.addEventListener(
      'pointercancel',
      (e) => {
        if (e.pointerId === event.pointerId) finish(true)
      },
      options,
    )
  } else {
    window.addEventListener(
      'keyup',
      (e) => {
        if (e.code === event.code) finish(false)
      },
      options,
    )
  }
  window.addEventListener('blur', () => finish(true), { signal: controller.signal })
  const timeout = window.setTimeout(() => finish(true), 15000)
  controller.signal.addEventListener('abort', () => clearTimeout(timeout))
  current = press
  try {
    play()
  } finally {
    current = undefined
  }
}
function bind(el: HTMLElement | SVGElement, play: () => void) {
  el.onpointerdown = (e) => {
    if (e.button === 0 && e.isPrimary && !el.matches(':disabled')) pressReference(play, e)
  }
  el.onclick = (e) => {
    if (!e.detail) play()
  }
  el.onkeydown = (e) => {
    if (e.code !== 'Space' && e.code !== 'Enter') return
    e.preventDefault()
    if (!e.repeat) pressReference(play, e)
  }
}
export const vReference: ObjectDirective<HTMLElement | SVGElement, () => void> = {
  mounted(el, { value }) {
    bind(el, value)
  },
  updated(el, { value }) {
    bind(el, value)
  },
}
