import { createApp } from 'vue'
import './studio.css'
import './style.css'
import './night.css'
import './workspace.css'

// Keep the floating controls independent of the workspace's audio and startup effects.
const mini = new URLSearchParams(location.search).get('metronome') === 'mini'
const root = mini ? import('./components/MetronomeWindow.vue') : import('./App.vue')
void root.then(({ default: App }) => createApp(App).mount('#app'))
