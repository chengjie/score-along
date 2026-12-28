import { onBeforeUnmount, shallowRef } from 'vue'
import { barAt } from './scoreSession'
import type { Step } from './score'

export type ScoreSpan = { left: number; right: number }

// One gesture spans the entire reader, including separate virtualized rows.
// Keep point selection and keyboard clicks as the non-drag alternative.
export function useScoreSelection(
  steps: () => Step[],
  enabled: () => boolean,
  select: (span: ScoreSpan) => void,
  // The composer has insertion targets between notes and may show just
  // one row. It resolves these gaps and scrolls while dragging at an edge.
  dragTarget?: (host: HTMLElement, x: number, y: number) => HTMLElement | null,
) {
  const preview = shallowRef<ScoreSpan>()
  const origin = shallowRef<number>()
  let scrollFrame = 0
  let drag: { id: number; start: number; note: HTMLElement } | undefined
  let preventClick = false

  function noteAt(el: EventTarget | null) {
    return el instanceof Element ? el.closest<HTMLElement>('button[data-note]') : null
  }
  function down(e: PointerEvent) {
    preventClick = false
    if (
      drag ||
      !enabled() ||
      e.button ||
      !e.isPrimary ||
      e.pointerType === 'touch' ||
      e.ctrlKey ||
      e.metaKey
    )
      return
    const note = noteAt(e.target)
    if (!note) return
    drag = { id: e.pointerId, start: Number(note.dataset.note), note }
    origin.value = drag.start
    note.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    track(e.currentTarget as HTMLElement, e.clientX, e.clientY)
  }
  function track(el: HTMLElement, x: number, y: number) {
    if (!drag) return
    if (!enabled()) return cancel()
    if (dragTarget) {
      cancelAnimationFrame(scrollFrame)
      const { top, bottom } = el.getBoundingClientRect()
      const distance = y < top + 20 ? -9 : y > bottom - 20 ? 9 : 0
      if (distance)
        scrollFrame = requestAnimationFrame(() => {
          const previous = el.scrollTop
          el.scrollTop += distance
          if (previous !== el.scrollTop) track(el, x, y)
        })
    }
    const note = dragTarget ? dragTarget(el, x, y) : noteAt(document.elementFromPoint(x, y))
    if (!note || !el.contains(note)) return
    const i = Number(note.dataset.note)
    if (i === drag.start && !preview.value) return
    const left = Math.min(i, drag.start)
    const right = Math.max(i, drag.start)
    if (left !== preview.value?.left || right !== preview.value?.right) preview.value = { left, right }
  }
  function cancel() {
    if (scrollFrame) cancelAnimationFrame(scrollFrame)
    origin.value = undefined
    if (drag?.note.hasPointerCapture(drag.id)) drag.note.releasePointerCapture(drag.id)
    drag = undefined
    preview.value = undefined
  }
  function end(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    move(e)
    const range = preview.value
    cancel()
    if (!range || !enabled()) return
    preventClick = true
    if (range.left !== range.right) select(range)
  }
  function beforeClick(e: MouseEvent) {
    if (!enabled() && !preventClick) return
    if (!e.detail) return
    const note = noteAt(e.target)
    if (!note || (!preventClick && e.detail !== 2)) return
    e.preventDefault()
    e.stopPropagation()
    if (!preventClick) {
      const range = barAt(steps(), Number(note.dataset.note))
      if (range) select(range)
    }
    preventClick = false
  }
  onBeforeUnmount(cancel)
  return {
    preview,
    origin,
    beforeClick,
    gestures: {
      pointerdown: down,
      pointermove: move,
      pointerup: end,
      pointercancel: cancel,
      lostpointercapture: cancel,
    },
  }
}
