<script setup lang="ts">
import { Archive, DatabaseBackup, Download, FolderOpen, LockKeyhole, RotateCcw } from '@lucide/vue'
import { identifier } from '../../src-tauri/tauri.conf.json'
import { readTone } from '../tones'
import { readLevel } from '../samples'
import { toneChoice, level } from '../tonePreference'
import { ref } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Settings } from '../learning/session'
import type { Preferences } from '../learning/preferences'
import { snapshot, restoreFull, maxArchive } from '../learning/archive'
import {
  vault,
  unlock,
  vaultOverhead,
  writeEncrypted,
  autoBackup,
  lastCopy,
  backupStatus,
} from '../learning/vault'
const secret = ref(''),
  confirmSecret = ref('')
async function protect(mode: 'auto' | 'stop' | 'now') {
  if (busy.value) return
  busy.value = true
  info.value = ''
  try {
    if (mode === 'stop') {
      await autoBackup(preferences(), null)
      return
    }
    if (secret.value !== confirmSecret.value || secret.value.length < 10) {
      info.value = '请两次输入相同的口令，至少 10 个字符。'
      return
    }
    const v = await vault(secret.value)
    if (mode === 'auto') await autoBackup(preferences(), v)
    else
      info.value =
        '已加密保存至 Backups · ' + (await snapshot(preferences(), (s) => writeEncrypted(s, v)))
  } catch {
    info.value = '加密备份失败，请检查空间及权限。'
  } finally {
    busy.value = false
    secret.value = confirmSecret.value = ''
  }
}
const full = ref<File>(),
  fullPicker = ref<HTMLInputElement>(),
  info = ref('')
function chooseFull() {
  full.value = fullPicker.value?.files?.[0]
  if (fullPicker.value) fullPicker.value.value = ''
  info.value = ''
}
async function archive(restore = false) {
  if (busy.value) return
  busy.value = true
  try {
    if (!restore) info.value = '已保存到下载文件夹 · ' + (await snapshot(preferences()))
    else if (full.value) {
      const encrypted = full.value.name.toLowerCase().endsWith('.msvault')
      if (full.value.size > maxArchive + (encrypted ? vaultOverhead : 0)) throw Error()
      const source = encrypted
        ? await unlock(new Uint8Array(await full.value.arrayBuffer()), secret.value)
        : await full.value.text()
      const v = encrypted ? await vault(secret.value) : undefined
      const result = await restoreFull(
        source,
        preferences(),
        v ? (s) => writeEncrypted(s, v) : undefined,
      )
      alert(
        '完整恢复成功，即将重新加载。恢复前快照已保存在' +
          (v ? 'Backups' : '下载文件夹') +
          ' · ' +
          result.before,
      )
      location.reload()
    }
  } catch {
    info.value = restore
      ? '恢复未完成。请检查口令、文件完整性和存储空间，已合并的记录可安全重试。'
      : '备份失败，请检查下载文件夹权限、空间或备份大小。'
  } finally {
    secret.value = confirmSecret.value = ''
    busy.value = false
  }
}
const props = defineProps<{ settings: Settings }>()
const emit = defineEmits<{ restore: [s: Settings] }>()
const busy = ref(false),
  message = ref(''),
  file = ref<File | null>(null)
const desktop = isTauri()
const picker = ref<HTMLInputElement>()
function preferences(): Preferences {
  return {
    ...props.settings,
    tone: toneChoice.value,
    dynamics: level.value,
    low: Number(localStorage.getItem('voice.low')) || 48,
    high: Number(localStorage.getItem('voice.high')) || 72,
    minutes: Number(localStorage.getItem('studio.minutes')) || 5,
  }
}
function save() {
  return invoke<string>('save_backup', { preferences: preferences() })
}
async function run(restore: boolean) {
  if (busy.value) return
  busy.value = true
  try {
    if (restore && file.value) {
      if (file.value.size > 64 * 1024 * 1024) throw Error()
      const source = await file.value.text()
      await save()
      const [, p] = await invoke<[number, Preferences]>('restore_backup', { source })
      toneChoice.value = readTone(p.tone)
      level.value = readLevel(p.dynamics)
      localStorage.setItem('voice.low', String(p.low))
      localStorage.setItem('voice.high', String(p.high))
      localStorage.setItem('studio.minutes', String(p.minutes))
      emit('restore', p)
      message.value = '已恢复偏好设置并合并旧版数据。'
      file.value = null
    } else message.value = '备份已保存 · ' + (await save())
  } catch {
    message.value = restore ? '未完成恢复，请核对备份格式与磁盘空间。' : '备份失败，请检查磁盘空间。'
  } finally {
    busy.value = false
  }
}
function pick() {
  file.value = picker.value?.files?.[0] ?? null
  if (picker.value) picker.value.value = ''
  message.value = ''
}
</script>
<template>
  <section v-if="desktop" class="panel lesson full">
    <h2><DatabaseBackup :size="18" />完整数据备份</h2>
    <p>
      包含已入库曲谱、书签、偏好、练耳记录、已保存的评分与录音、自录音色。升级前的旧版数据也会随备份保留。普通导出未加密，保存在下载文件夹，请妥善保管。上限
      256 MB。
    </p>
    <div class="sources">
      <button :disabled="busy" @click="archive()"><Download :size="16" />导出完整备份</button>
      <button :disabled="busy" @click="fullPicker?.click()">
        <FolderOpen :size="16" />选择完整备份
      </button>
      <input ref="fullPicker" hidden type="file" accept=".json,.msvault" @change="chooseFull" />
    </div>
    <details :open="full?.name.toLowerCase().endsWith('.msvault')">
      <summary>加密备份 · {{ lastCopy ? '每日自动备份已开启' : '按需启用' }}</summary>
      <p>
        加密文件保存在下方 Backups 目录。启用后立即保存，此后在应用运行期间每隔至少 24
        小时保存一次。请定期整理旧文件。忘记口令无法恢复。
      </p>
      <div class="sources">
        <input
          type="password"
          v-model="secret"
          autocomplete="new-password"
          placeholder="备份或恢复口令"
          aria-label="备份或恢复口令"
        />
        <input
          v-if="!full"
          type="password"
          v-model="confirmSecret"
          autocomplete="new-password"
          placeholder="再次输入口令"
          aria-label="再次输入口令"
        />
        <button v-if="!full" :disabled="busy" @click="protect('now')">
          <LockKeyhole :size="16" />加密导出
        </button>
        <button v-if="!lastCopy && !full" :disabled="busy" @click="protect('auto')">
          开启每日加密备份
        </button>
        <button v-if="lastCopy" :disabled="busy" @click="protect('stop')">停用自动备份</button>
      </div>
      <p v-if="lastCopy">上次自动备份 · {{ new Date(lastCopy).toLocaleString() }}</p>
      <p role="status">{{ backupStatus }}</p>
    </details>
    <template v-if="full">
      <p>
        从
        {{ full.name }}
        恢复设置，补入缺失的曲谱、评分、录音、采样和旧版数据。已有同一编号的内容优先。恢复前自动备份，完成后重新加载。
      </p>
      <div class="sources">
        <button :disabled="busy" @click="archive(true)" class="primary">
          <RotateCcw :size="16" />确认完整恢复
        </button>
        <button :disabled="busy" @click="full = undefined">取消</button>
      </div>
    </template>
    <p v-if="busy || info" role="status">{{ busy ? '处理中…' : info }}</p>
  </section>
  <section class="panel lesson legacy-backup">
    <h2><Archive :size="18" />本地备份与恢复</h2>
    <p>
      轻量备份仅包含标准音、口琴末孔、音准容差、试听音色、舒适音区和旧版数据。备份曲谱、评分和音频请使用完整备份。
    </p>
    <template v-if="desktop">
      <code>~/Library/Application Support/{{ identifier }}/Backups/</code>
      <p>在访达按 ⇧⌘G，粘贴上方目录可查看 JSON 备份。</p>
      <div class="sources">
        <button :disabled="busy" @click="run(false)"><Download :size="16" />立即备份</button>
        <button :disabled="busy" @click="picker?.click()"><FolderOpen :size="16" />选择备份文件</button>
        <input ref="picker" hidden type="file" accept=".json" @change="pick" />
      </div>
      <template v-if="file">
        <p>
          将从
          {{ file.name }} 补入缺失的旧版数据，并恢复上述偏好。操作前自动备份当前数据，已有记录优先。
        </p>
        <div class="sources">
          <button :disabled="busy" @click="run(true)" class="primary">
            <RotateCcw :size="16" />确认恢复
          </button>
          <button :disabled="busy" @click="file = null">取消</button>
        </div>
      </template>
      <p role="status">{{ busy ? '处理中…' : message }}</p>
    </template>
    <p v-else>请在 Mac 桌面版中备份和恢复 SQLite 数据。</p>
  </section>
</template>
<style scoped>
.full details {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}
.full summary {
  color: var(--green);
  font-size: 13px;
  font-weight: 550;
  cursor: pointer;
}
.full input[type='password'] {
  flex: 1 1 150px;
  min-width: 0;
  height: var(--control-height);
  padding: 0 10px;
  font-size: 13px;
  background: var(--field);
  border: 1px solid var(--line);
  border-radius: var(--control-radius);
}
</style>
