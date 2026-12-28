import { inspect } from './analysis'
import { catalog, study } from './repertoire'
import type { Sheet } from './scoreFiles'
import { keyName, meter } from './scoreLibrary'

// Only an edition ID identifies a published example. Two imports can share a title.
export function defaultIntroduction(sheet: Pick<Sheet, 'id' | 'steps'>) {
  const work = catalog.find((item) => sheet.id === 'edition-' + item.id)
  if (work) return study[work.id][3] + work.guide + work.harmony

  const { steps } = sheet
  if (!steps.length) return '这份曲谱还没有音符。'
  const count = steps.reduce((n, step, i) => n + Number(!i || step.offset === 0), 0)
  const key = keyName(sheet)
  const time = meter(sheet)
  const opening = [key && '1=' + key, time && time + ' 拍'].filter(Boolean).join('、')
  const summary = `全谱共 ${count} 小节` + (opening ? `，以 ${opening} 开始。` : '。')
  const { high, low, signatures, leaps, motives } = inspect(steps)
  if (high < 0) return summary + '主声部只有休止符，可以跟着节拍器默数每一拍。'

  // Imported measure numbers can be arbitrary text. Never fill the editor with a long label.
  const at = (bar: string) => (bar && bar.length <= 16 ? `第 ${bar} 小节` : '谱中')
  const change = signatures.find((s) => s.meter !== signatures[0].meter || s.key !== signatures[0].key)
  if (change) {
    const changes = [
      change.meter !== signatures[0].meter && `拍号变为 ${change.meter}`,
      change.key !== signatures[0].key && '调号有变化',
    ].filter(Boolean)
    if (changes.length)
      return summary + `${at(change.bar)}${changes.join('，')}。把变化前后的两个小节连起来慢练。`
  }
  const leap = leaps[0]
  if (leap) {
    const direction = steps[leap.left].midi! < steps[leap.right].midi! ? '上行' : '下行'
    return (
      summary +
      `旋律在${at(leap.bar)}${direction}跳进 ${leap.interval} 个半音。先找准落点，再接回原句。`
    )
  }
  if (high === low) return summary + '主旋律只有一个音高。跟着节拍器数拍，听清每次起音和收音。'
  const repeated = motives[0]
  if (
    repeated &&
    repeated[0].bar !== repeated[1].bar &&
    repeated.slice(0, 2).every((r) => r.bar.length <= 16)
  )
    return (
      summary +
      `第 ${repeated[0].bar} 和第 ${repeated[1].bar} 小节有相似的四音动机。对比两处的起音和节奏。`
    )
  const entry = steps.find((step, i) => step.midi !== null && steps[i - 1]?.midi === null)
  if (entry) return summary + `${at(entry.bar)}有休止后的起音。休止时继续数拍，按拍进入下一音。`
  return summary + `旋律最高音首次出现在${at(steps[high].bar)}。慢练时留意旋律走向，保持拍速平稳。`
}

// Store only the user's wording. Default text follows future edits to the score.
export function customIntroduction(text: string, fallback: string) {
  const value = text.trim()
  return value === fallback ? '' : value
}
