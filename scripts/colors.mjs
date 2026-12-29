// Spot-check flat foreground/background pairs across the main routes.
// Gradients, SVG and transparent images still need visual review.
export async function colors(page, click, shot) {
  for (const title of [
    '我的曲谱',
    '演奏练习',
    '歌唱练习',
    '虚拟乐器',
    '乐理百科',
    '练耳',
    '偏好设置',
    '音色采集',
  ]) {
    await click(title)
    await page.waitForTimeout(350)
    const issues = await page.evaluate(() => {
      // CSS color-mix(in srgb, ...) computes to color(srgb r g b) in [0,1].
      // rgb()/rgba() use [0,255]. Alpha is always a fraction.
      const rgb = (s) => {
        const channels = (s.match(/-?(?:\d*\.)?\d+(?:e[+-]?\d+)?/gi) || []).map(Number)
        return s.startsWith('color(srgb ') ? channels.map((v, i) => (i < 3 ? 255 * v : v)) : channels
      }
      const lum = (rgb) =>
        rgb
          .slice(0, 3)
          .map((i) => i / 255)
          .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
          .reduce((a, x, i) => a + [0.2126, 0.7152, 0.0722][i] * x, 0)
      const list = []
      for (const el of document.querySelectorAll('main *')) {
        if (
          !(el instanceof HTMLElement) ||
          !el.offsetWidth ||
          !el.offsetHeight ||
          !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.nodeValue.trim())
        )
          continue
        let node = el,
          bg = null
        while (node) {
          const css = getComputedStyle(node)
          if (css.backgroundImage !== 'none') break
          const c = rgb(css.backgroundColor)
          if (c.length === 3 || c[3] > 0.92) {
            bg = c
            break
          }
          node = node.parentElement
        }
        if (!bg) continue
        const col = getComputedStyle(el).color
        const a = lum(rgb(col)),
          b = lum(bg)
        if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 3.55)
          list.push(
            el.parentElement.className +
              '>' +
              el.tagName +
              '.' +
              el.className +
              ' ' +
              el.innerText.slice(0, 6) +
              ' ' +
              col +
              '/' +
              bg,
          )
      }
      return [...new Set(list)].slice(0, 12)
    })
    if (issues.length) throw Error(title + ' ' + issues.join(', '))
    await shot('audit4-' + title)
  }
}
