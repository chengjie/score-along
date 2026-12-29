import { tr } from './i18n'
import { nativeMessage } from './i18n/native'
import { computed, ref, shallowRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
type Feed = { version: string | null; folder: string; https: string | null }
export const feed = ref<Feed>(),
  autoInstall = ref(localStorage.getItem('studio.updates') === '1')
// The check usually runs at startup, before Preferences is opened. Resolve its
// message at display time so a language change needs no additional IPC.
const status = shallowRef<() => string>(() => '')
export const checking = ref(false),
  installing = ref(false),
  updateMessage = computed(() => status.value())
export function toggleAuto() {
  autoInstall.value = !autoInstall.value
  localStorage.setItem('studio.updates', autoInstall.value ? '1' : '0')
}
export async function checkUpdates(startup = false) {
  if (checking.value || installing.value) return
  checking.value = true
  try {
    feed.value = await invoke<Feed>('check_update')
    const version = feed.value.version
    status.value = () =>
      version ? tr('updates.localUpdateAvailable') + version : tr('updates.noNewerVersionInThisFolder')
    if (startup && version && autoInstall.value) await install()
  } catch (e) {
    status.value = () => nativeMessage(e, tr('updates.canTCheckForLocalUpdates'))
  } finally {
    checking.value = false
  }
}
export async function install() {
  const version = feed.value?.version
  if (!version || installing.value) return
  installing.value = true
  status.value = () => tr('updates.verifyingTheSignatureAndCheckingThat')
  try {
    await invoke('install_update', { version })
    status.value = () => tr('updates.updateInstalledRestarting')
  } catch (e) {
    status.value = () => tr('updates.updateIncomplete') + nativeMessage(e)
  } finally {
    installing.value = false
  }
}
