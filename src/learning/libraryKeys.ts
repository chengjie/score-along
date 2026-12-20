// Only the main score button handles preview. Space keeps its native action on
// stars, bookmarks, text inputs and the checkboxes used in batch mode.
export function libraryKeys(event: KeyboardEvent, preview?: () => void) {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  if (preview && (event.code === 'Space' || event.key === ' ')) {
    event.preventDefault()
    if (!event.repeat) preview()
    return
  }
  if (!event.key.startsWith('Arrow')) return
  const button = event.currentTarget as HTMLElement
  const list = button.closest<HTMLElement>('[data-score-collection]')
  if (!list) return
  const items = Array.from(list.querySelectorAll<HTMLElement>('[data-score-entry]'))
  const index = items.indexOf(button)
  const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length
  if (index < 0) return
  event.preventDefault()
  if (event.key === 'ArrowDown') items[index + columns]?.focus()
  if (event.key === 'ArrowUp') items[index - columns]?.focus()
  if (event.key === 'ArrowLeft' && index % columns > 0) items[index - 1]?.focus()
  if (event.key === 'ArrowRight' && (index + 1) % columns) items[index + 1]?.focus()
}
