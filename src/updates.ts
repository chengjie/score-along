import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
type Feed = { version: string | null; folder: string; https: string | null }
export const feed = ref<Feed>(),
  autoInstall = ref(localStorage.getItem('studio.updates') === '1')
export const checking = ref(false),
  installing = ref(false),
  updateMessage = ref('')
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
    updateMessage.value = version ? '发现本地更新 ' + version : '当前文件夹没有更高版本。'
    if (startup && version && autoInstall.value) await install()
  } catch {
    updateMessage.value = '无法检查本地更新，请确认发布目录可用。'
  } finally {
    checking.value = false
  }
}
export async function install() {
  const version = feed.value?.version
  if (!version || installing.value) return
  installing.value = true
  updateMessage.value = '正在验证签名和新版启动状态…'
  try {
    await invoke('install_update', { version })
    updateMessage.value = '更新已安装，正在重新启动…'
  } catch (e) {
    updateMessage.value = '更新未完成 · ' + String(e)
  } finally {
    installing.value = false
  }
}
