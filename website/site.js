const $ = (query, root = document) => root.querySelector(query)
const all = (query) => [...document.querySelectorAll(query)]
const html = document.documentElement
const icon = (button, id) => $('use', button).setAttribute('href', '#' + id)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const menu = $('#menu')
const toggle = $('.nav__toggle')
const score = $('#performance')
const lesson = $('#lesson')
const listen = $('#listen')
const range = $('.timeline input')
const chapters = all('[data-seek]')
const tabs = all('[role=tab]')
const viewer = $('#viewer')
const lang = $('#language')
const theme = $('#theme')

// The same HTML serves as the Chinese page and the fallback when scripts are disabled.
const translations = all('[data-en]').map((el) => {
  const text = [...el.childNodes].find(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim(),
  )
  return [text, text.textContent, el.dataset.en]
})
const labels = all('[data-label]').map((el) => [el, el.getAttribute('aria-label'), el.dataset.label])
const imageAlts = all('[data-alt]').map((el) => [el, el.alt, el.dataset.alt])
const title = document.title
const description = $('meta[name=description]')
const originalDescription = description.content
let english = false
const words = (zh, en) => (english ? en : zh)
function preference(key, value) {
  try {
    if (value != null) localStorage.setItem('scorealong.site.' + key, value)
    return localStorage.getItem('scorealong.site.' + key)
  } catch {
    return null
  }
}

function setLanguage(useEnglish) {
  english = useEnglish
  html.lang = words('zh-CN', 'en')
  document.title = words(title, 'ScoreAlong · Offline sheet music practice and ear training for Mac')
  description.content = words(
    originalDescription,
    'Slow down and loop a passage of Ode to Joy with staff and numbered notation. Preview ear training in ScoreAlong 1.0.5 with pitch, solfège and interval exercises.',
  )
  for (const [el, zh, en] of translations) el.textContent = words(zh, en)
  for (const [el, zh, en] of labels) el.setAttribute('aria-label', words(zh, en))
  for (const [el, zh, en] of imageAlts) el.alt = words(zh, en)
  $('span', lang).textContent = words('EN', '中')
  lang.title = words('English', '简体中文')
  lang.setAttribute('aria-label', words('Switch to English', '切换为简体中文'))
  renderInstaller()
  updateListen()
  updateThemeButton()
  instrumentLabel()
}

function updateThemeButton() {
  const light = html.dataset.theme === 'light'
  icon(theme, light ? 'moon' : 'sun')
  theme.title = light ? words('切换到深色', 'Use dark theme') : words('切换到浅色', 'Use light theme')
  theme.setAttribute('aria-label', theme.title)
  theme.setAttribute('aria-pressed', light)
  $('meta[name=theme-color]').content = light ? '#f5f9fc' : '#080b12'
}

lang.onclick = () => {
  setLanguage(!english)
  preference('lang', html.lang)
}
theme.onclick = () => {
  html.dataset.theme = html.dataset.theme === 'light' ? 'dark' : 'light'
  preference('theme', html.dataset.theme)
  updateThemeButton()
  paintStaff()
}

function openMenu(open) {
  menu.classList.toggle('open', open)
  toggle.setAttribute('aria-expanded', open)
  icon(toggle, open ? 'close' : 'bars')
}
toggle.onclick = () => openMenu(!menu.classList.contains('open'))
document.addEventListener('click', (e) => {
  if (!toggle.contains(e.target)) openMenu(false)
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.classList.contains('open')) {
    openMenu(false)
    toggle.focus()
  }
})
const navLinks = all('#menu a[href^="#"]:not(.menu-get)')
const footer = $('#get')
function markSection() {
  const line = innerHeight * 0.38
  const active =
    footer.getBoundingClientRect().top > line &&
    navLinks.findLast((a) => $(a.hash).getBoundingClientRect().top <= line)
  for (const a of navLinks) {
    if (a === active) a.setAttribute('aria-current', 'location')
    else a.removeAttribute('aria-current')
  }
}
addEventListener('scroll', markSection, { passive: true })

// Excerpt from the app's 1826 Schott teaching edition. The bars show the piano track's RMS envelope.
const levels = [
  15, 9, 5, 3, 11, 11, 7, 4, 3, 13, 8, 5, 3, 8, 5, 4, 4, 3, 10, 5, 4, 3, 11, 10, 6, 3, 3, 13, 8, 5, 3,
  13, 11, 4, 3, 3, 18, 8, 4, 3, 12, 12, 5, 3, 3, 15, 6, 3, 3, 11, 11, 7, 4, 3, 15, 9, 5, 3, 3, 2, 8, 14,
  5, 15, 6, 3, 3, 3, 3, 3, 2, 2,
]
const bars = levels
  .filter((_, i) => i % 2 === 0)
  .map((level, i) => {
    const bar = document.createElement('i')
    bar.style.height = Math.max(level, levels[i * 2 + 1]) * 1.7 + 'px'
    $('.waveform').append(bar)
    return bar
  })
function updateListen() {
  const stopped = score.paused || score.ended
  icon(listen, stopped ? 'play' : 'pause')
  listen.title = stopped
    ? words('试听欢乐颂', 'Play Ode to Joy')
    : words('暂停试听', 'Pause Ode to Joy')
  listen.setAttribute('aria-label', listen.title)
}
function updateTime() {
  const position = score.ended ? 0 : score.currentTime
  const remaining = Math.ceil(Math.max(0, 10 - position))
  range.value = position
  range.setAttribute('aria-valuetext', Math.floor(position) + words(' 秒，共 10 秒', ' seconds of 10'))
  $('#time').textContent = '0:' + String(remaining).padStart(2, '0')
  bars.forEach((bar, i) => bar.classList.toggle('past', i < (position / 10) * bars.length))
}
function mediaError(video) {
  const host = video === score ? '.showcase' : '.movie'
  $(host + ' .media-error').hidden = false
  if (video === lesson) $('#start').hidden = true
}
async function playVideo(video) {
  try {
    await video.play()
  } catch (err) {
    if (err.name !== 'AbortError') mediaError(video)
  }
}
score.onplay = () => {
  lesson.pause()
  updateListen()
}
score.onpause = updateListen
score.ontimeupdate = updateTime
score.onended = () => {
  updateListen()
  updateTime()
}
score.onerror = () => mediaError(score)
listen.onclick = () => (score.paused ? playVideo(score) : score.pause())
range.oninput = () => {
  score.currentTime = Number(range.value)
}
// Keep the poster unobscured until playback, then hand control to the browser.
lesson.controls = false
lesson.onplay = () => {
  lesson.controls = true
  score.pause()
  $('#start').hidden = true
}
lesson.onerror = () => mediaError(lesson)
lesson.onended = () => {
  lesson.controls = false
  $('#start').hidden = false
}
function selectChapter() {
  const current = chapters.filter((b) => Number(b.dataset.seek) <= lesson.currentTime).pop()
  for (const chapter of chapters) {
    if (chapter === current) chapter.setAttribute('aria-current', 'step')
    else chapter.removeAttribute('aria-current')
  }
}
lesson.ontimeupdate = selectChapter
lesson.onseeked = selectChapter
for (const button of chapters) {
  button.onclick = () => {
    const start = Number(button.dataset.seek)
    lesson.currentTime = start ? start + 0.32 : 0
    playVideo(lesson)
    if (lesson.getBoundingClientRect().top < $('.nav').offsetHeight) $('#guide').scrollIntoView()
  }
}
$('#start').onclick = $('#watch').onclick = () => playVideo(lesson)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    score.pause()
    lesson.pause()
  }
})

function instrumentLabel() {
  const tab = tabs.find((t) => t.getAttribute('aria-selected') === 'true')
  $('#instrument').alt = words(
    '《欢乐颂》' + tab.textContent + '练习画面',
    'Ode to Joy · ' + tab.textContent + ' practice',
  )
}
function selectTab(tab) {
  for (const item of tabs) {
    item.tabIndex = item === tab ? 0 : -1
    item.setAttribute('aria-selected', item === tab)
    document.getElementById(item.getAttribute('aria-controls')).hidden = item !== tab
  }
  $('#instrument').src = 'assets/' + tab.id.slice(4) + '.webp'
  instrumentLabel()
}
tabs.forEach((tab, i) => {
  tab.onclick = () => selectTab(tab)
  tab.onkeydown = (e) => {
    const position = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key]
    if (position === undefined) return
    e.preventDefault()
    const next = tabs[(position + tabs.length) % tabs.length]
    next.focus()
    selectTab(next)
  }
})

// Use the native dialog's focus trap and Escape handling. Keep the inline player at its current position.
for (const button of all('[data-expand]')) {
  button.onclick = () => {
    const original = document.getElementById(button.dataset.expand)
    const large = original.cloneNode()
    large.removeAttribute('id')
    if (original === score) {
      score.pause()
      large.controls = true
      large.preload = 'metadata'
      large.currentTime = score.ended ? 0 : score.currentTime
      large.onplay = () => lesson.pause()
      large.onerror = () => mediaError(score)
    } else large.loading = 'eager'
    viewer.append(large)
    viewer.showModal()
    viewer.onclose = () => {
      if (original === score) {
        large.pause()
        if (large.readyState) score.currentTime = large.ended ? 0 : large.currentTime
      }
      large.remove()
    }
  }
}
viewer.onclick = (e) => {
  if (e.target === viewer || e.target.closest('button')) viewer.close()
}

// Each request enhances existing links. Either can fail without blocking the other.
async function github(path) {
  try {
    const response = await fetch('https://api.github.com/repos/chengjie/score-along' + path, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    if (response.ok) return await response.json()
  } catch {
    // Keep the static links when GitHub is unreachable.
  }
}

async function loadRepoCounts() {
  const repo = await github('')
  if (!repo) return
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
  for (const element of all('[data-count]')) {
    const count = repo[element.dataset.count]
    if (!Number.isSafeInteger(count) || count < 0) continue
    element.textContent = compact.format(count)
    element.title = String(count)
  }
}

const downloads = all('[data-chip]')
const releasesUrl = $('#releases').href
const notice = $('.get-app .notice')
const manualHint = notice.textContent
let recommendedChip
let latest

// Safari can report “Intel Mac” on Apple silicon. Only trust explicit macOS architecture hints.
async function detectChip() {
  const hints = navigator.userAgentData
  if (hints?.platform !== 'macOS' || hints.mobile || navigator.maxTouchPoints > 1) return
  try {
    const { architecture, bitness } = await hints.getHighEntropyValues(['architecture', 'bitness'])
    if (bitness !== '64') return
    if (architecture === 'arm') recommendedChip = 'arm64'
    if (architecture === 'x86') recommendedChip = 'x86_64'
  } catch {
    // Some browsers decline high-entropy hints. The manual choices still work.
    return
  }
  renderInstaller()
}

function macInstallers(release) {
  const tag = release?.tag_name
  if (
    release?.draft !== false ||
    release.prerelease !== false ||
    typeof tag !== 'string' ||
    !/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) ||
    !Array.isArray(release.assets)
  )
    return null
  const files = {}
  for (const chip of ['arm64', 'x86_64']) {
    if (chip === 'x86_64' && /^v(?:0\.|1\.0\.[0-8]$)/.test(tag)) continue
    const name = 'ScoreAlong-' + tag.slice(1) + '-' + chip + '.dmg'
    const asset = release.assets.find(
      (file) =>
        file?.state === 'uploaded' &&
        file.name === name &&
        Number.isSafeInteger(file.size) &&
        file.size > 0 &&
        file.browser_download_url === releasesUrl + '/download/' + tag + '/' + name,
    )
    if (asset) files[chip] = asset.browser_download_url
  }
  return { tag, files }
}

function renderInstaller() {
  if (!latest) {
    const failure =
      latest === null ? words('未能获取最新版本。', 'Could not check the latest release. ') : ''
    notice.textContent =
      failure + words(manualHint, 'Choose arm64 for Apple silicon or x86_64 for Intel.')
    return
  }
  const { tag, files } = latest
  const recommended = files[recommendedChip]
  const names = { arm64: words('Apple 芯片', 'Apple silicon'), x86_64: 'Intel' }
  for (const link of downloads) {
    const { chip } = link.dataset
    link.hidden = !files[chip]
    if (link.hidden) continue
    link.href = files[chip]
    link.title = link.href.split('/').pop()
    link.classList.toggle('btn--primary', chip === recommendedChip)
    link.setAttribute('aria-label', words('下载 ', 'Download ') + names[chip] + ' DMG ' + tag)
  }
  $('.installers').hidden = !files.arm64 && !files.x86_64
  let message = ''
  if (recommended) {
    const chip = names[recommendedChip]
    message = words('推荐下载 ' + chip + '版。', chip + ' recommended for this Mac.')
    for (const link of all('.nav-get, .menu-get')) {
      link.href = recommended
      const label = $('span', link) || link
      label.textContent = words('下载 ' + chip + '版', chip + ' DMG')
    }
  } else if (files.arm64 && files.x86_64) {
    message = words('请选择 Mac 的芯片类型。', 'Choose your Mac chip.')
  }
  if (!files.arm64 && !files.x86_64) {
    message = words('暂无 DMG 安装包。', 'No DMG is available for this release.')
  } else if (!files.arm64 || !files.x86_64) {
    const missing = files.arm64 ? 'Intel' : names.arm64
    message += words(
      '此版本暂未提供 ' + missing + '版。',
      ' No ' + missing + ' DMG is available for this release.',
    )
  }
  notice.textContent = tag + ' · ' + message.trim()
}

async function loadInstaller() {
  latest = macInstallers(await github('/releases/latest'))
  renderInstaller()
}

// A static field of fine, crossing strings. Render at the screen's pixel density only on resize.
const canvas = $('#strings')
function paintStaff() {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const w = canvas.clientWidth,
    h = canvas.clientHeight
  const scale = Math.min(devicePixelRatio, 2, 3000 / w)
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  ctx.scale(scale, scale)
  const light = html.dataset.theme === 'light'
  const mobile = w <= 900 || (w < 1024 && h > w)
  let seed = 3599
  const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 4294967296
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
  function mist(x, y, radius, rgb, alpha) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius)
    fill.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')')
    fill.addColorStop(1, 'rgba(' + rgb + ',0)')
    ctx.fillStyle = fill
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }
  const blue = light ? '38,99,206' : '45,102,255'
  const mint = light ? '13,151,159' : '48,218,211'
  mist(w * 0.75, h * 0.49, w * 0.34, blue, light ? 0.12 : 0.32)
  mist(w * 0.94, h * (mobile ? 0.56 : 0.28), w * 0.22, mint, 0.14)
  const gradient = ctx.createLinearGradient(0, 0, w, 0)
  for (const [pos, col] of [
    [0, blue],
    [0.2, mint],
    [0.43, blue],
    [0.65, mint],
    [0.84, blue],
    [1, mint],
  ]) {
    gradient.addColorStop(pos, 'rgb(' + col + ')')
  }
  ctx.strokeStyle = gradient
  // Families of cubic curves widen and cross like bundles of vibrating strings.
  function bundle(path, count, opacity) {
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1)
      const points = path(t)
      ctx.globalAlpha = opacity * (0.42 + 0.58 * Math.cos(t * 3.14) ** 2)
      ctx.lineWidth = i % 12 ? 0.65 : 1.25
      ctx.beginPath()
      ctx.moveTo(0, points[0] * h)
      for (let j = 1; j < points.length; j += 6) {
        ctx.bezierCurveTo(
          points[j] * w,
          points[j + 1] * h,
          points[j + 2] * w,
          points[j + 3] * h,
          points[j + 4] * w,
          points[j + 5] * h,
        )
      }
      ctx.stroke()
    }
  }
  if (mobile) {
    bundle(
      (t) => [0.6 + t * 0.16, 0.28, 0.4 + t * 0.21, 0.68, 0.9 - t * 0.2, 1, 0.44 + t * 0.21],
      54,
      0.23,
    )
    bundle(
      (t) => [0.94 - t * 0.1, 0.48, 0.65 + t * 0.35, 0.52, 0.44 - t * 0.11, 1, 0.72 - t * 0.23],
      36,
      0.2,
    )
  } else {
    bundle(
      (t) => [
        0.77 + t * 0.14,
        0.21,
        0.98 - t * 0.28,
        0.33,
        0.92 + t * 0.12,
        0.51,
        0.48 + t * 0.25,
        0.72,
        0.04 + t * 0.17,
        0.77,
        0.48 - t * 0.45,
        1,
        0.19 + t * 0.24,
      ],
      74,
      0.26,
    )
    bundle(
      (t) => [
        0.94 - t * 0.17,
        0.21,
        0.67 + t * 0.26,
        0.38,
        1.04 - t * 0.24,
        0.55,
        0.81 - t * 0.27,
        0.74,
        0.59 + t * 0.52,
        0.86,
        0.98 - t * 0.11,
        1,
        0.56 + t * 0.28,
      ],
      50,
      0.2,
    )
    bundle(
      (t) => [
        0.19 + t * 0.26,
        0.34,
        -0.21 + t * 0.12,
        0.52,
        0.62 - t * 0.22,
        0.71,
        0.27 + t * 0.11,
        0.85,
        0.01 + t * 0.16,
        0.88,
        0.22,
        1,
        0.12 + t * 0.08,
      ],
      17,
      0.061,
    )
  }
  ctx.globalAlpha = 1
  for (let i = 0; i < w * 1.3; i++) {
    const x = random() * w,
      y = random() * h
    const size = random() ** 5
    const hot = !mobile && x / w < 0.4 && y / h < 0.77 ? 0.18 : 1
    ctx.fillStyle = 'rgba(' + (random() > 0.5 ? mint : blue) + ',' + (0.18 + size * 0.7) * hot + ')'
    ctx.beginPath()
    ctx.arc(x, y, 0.25 + size * 0.92, 0, Math.PI * 2)
    ctx.fill()
    if (size > 0.9) mist(x, y, 5, mint, 0.18 * hot)
  }
}
if (preference('theme') === 'light') html.dataset.theme = 'light'
setLanguage(preference('lang') === 'en')
detectChip()
loadInstaller()
loadRepoCounts()
updateTime()
markSection()
new ResizeObserver(paintStaff).observe(canvas)

// Keep the closing headline still on touch screens and for reduced motion.
if (location.protocol !== 'file:' && !reduced.matches && matchMedia('(pointer:fine)').matches) {
  import('./assets/moments/liquid-type/moment.js').then(({ default: ripple }) => {
    ripple(
      $('[data-moment]'),
      { strength: 0.32 },
      {
        reduced: () => reduced.matches,
        coarse: () => matchMedia('(pointer:coarse)').matches,
        clamp: (n, min = 0, max = 1) => Math.max(min, Math.min(max, n)),
      },
    )
  })
}
