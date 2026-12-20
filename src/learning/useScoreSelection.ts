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
) {
  const preview = shallowRef<ScoreSpan>()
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
    note.setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return
    if (!enabled()) return cancel()
    const el = e.currentTarget as HTMLElement
    const note = noteAt(document.elementFromPoint(e.clientX, e.clientY))
    if (!note || !el.contains(note)) return
    const i = Number(note.dataset.note)
    if (i === drag.start && !preview.value) return
    const left = Math.min(i, drag.start)
    const right = Math.max(i, drag.start)
    if (left !== preview.value?.left || right !== preview.value?.right) preview.value = { left, right }
  }
  function cancel() {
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
