import { createApp, watchEffect } from 'vue'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { i18n, loadLanguages, storageKey, tr } from './i18n'
import './studio.css'
import './style.css'
import './night.css'
import './workspace.css'
import './languages.css'

// Keep the floating controls independent of the workspace's audio and startup effects.
const mini = new URLSearchParams(location.search).get('metronome') === 'mini'
loadLanguages()
watchEffect(() => {
  const title = tr(mini ? 'metronome.scorealongMetronome' : 'app.brand')
  document.title = title
  if (isTauri())
    void getCurrentWindow()
      .setTitle(title)
      .catch(() => {
        // The native title can remain at its configured default while closing.
      })
})
// The floating metronome and main window share an origin.
window.addEventListener('storage', (event) => {
  if (event.key === storageKey || event.key === null) loadLanguages()
})
const root = mini ? import('./components/MetronomeWindow.vue') : import('./App.vue')
void root.then(({ default: App }) => createApp(App).use(i18n).mount('#app'))
