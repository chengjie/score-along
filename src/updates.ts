import { tr } from './i18n'
import { nativeMessage } from './i18n/native'
import { computed, ref, shallowRef } from 'vue'
import { Channel, invoke } from '@tauri-apps/api/core'

type GitHubRelease = { version: string | null; published: boolean; manual: boolean }
export const feed = ref<GitHubRelease>()
// The check usually runs at startup, before Preferences is opened. Resolve its
// message at display time so a language change needs no additional IPC.
const status = shallowRef<() => string>(() => '')
export const checking = ref(false),
  installing = ref(false),
  updateMessage = computed(() => status.value())

export async function checkUpdates() {
  if (checking.value || installing.value) return
  checking.value = true
  feed.value = undefined
  status.value = () => tr('updates.checking')
  try {
    const release = await invoke<GitHubRelease>('check_github_update')
    feed.value = release
    status.value = () => {
      if (!release.version) return tr(release.published ? 'updates.upToDate' : 'updates.noRelease')
      return tr(release.manual ? 'updates.githubManual' : 'updates.githubAvailable', {
        version: release.version,
      })
    }
  } catch (e) {
    status.value = () => nativeMessage(e, tr('update.githubNetwork'))
  } finally {
    checking.value = false
  }
}

export async function install() {
  const version = feed.value?.version
  if (!version || feed.value?.manual || installing.value) return
  installing.value = true
  // A release or its assets may change. Require a fresh check before retrying.
  feed.value = undefined
  const percent = ref(0)
  status.value = () =>
    percent.value < 100
      ? tr('updates.downloading', { percent: percent.value })
      : tr('updates.verifyingTheSignatureAndCheckingThat')
  try {
    const progress = new Channel<number>((value) => {
      percent.value = value
    })
    await invoke('install_github_update', { version, progress })
    status.value = () => tr('updates.updateInstalledRestarting')
  } catch (e) {
    status.value = () => tr('updates.updateIncomplete') + nativeMessage(e)
  } finally {
    installing.value = false
  }
}
