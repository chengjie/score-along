<script setup lang="ts">
import { tr, locale } from '../i18n'
import { nativeMessage } from '../i18n/native'
import { Archive, DatabaseBackup, Download, FolderOpen, LockKeyhole, RotateCcw } from '@lucide/vue'
import { identifier } from '../../src-tauri/tauri.conf.json'
import { readTone } from '../tones'
import { readLevel } from '../samples'
import { toneChoice, level } from '../tonePreference'
import { ref, shallowRef } from 'vue'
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

type Notice = { key: string; file?: string; error?: unknown }
function notice(value?: Notice) {
  if (!value) return ''
  // Retain the recovery guidance and append only recognized native causes.
  // Filenames are data and must not be looked up in the language pack.
  const reason = nativeMessage(value.error, '')
  return tr(value.key) + (value.file ?? '') + (reason ? ' · ' + reason : '')
}
const secret = ref(''),
  confirmSecret = ref('')
async function protect(mode: 'auto' | 'stop' | 'now') {
  if (busy.value) return
  busy.value = true
  info.value = undefined
  try {
    if (mode === 'stop') {
      await autoBackup(preferences(), null)
      return
    }
    if (secret.value !== confirmSecret.value || secret.value.length < 10) {
      info.value = { key: 'backupPanel.enterTheSamePassphraseTwiceUse' }
      return
    }
    const v = await vault(secret.value)
    if (mode === 'auto') await autoBackup(preferences(), v)
    else
      info.value = {
        key: 'backupPanel.encryptedBackupSavedToBackups',
        file: await snapshot(preferences(), (s) => writeEncrypted(s, v)),
      }
  } catch (error) {
    info.value = { key: 'backupPanel.encryptedBackupFailedCheckAvailableSpace', error }
  } finally {
    busy.value = false
    secret.value = confirmSecret.value = ''
  }
}
const full = ref<File>(),
  fullPicker = ref<HTMLInputElement>(),
  info = shallowRef<Notice>()
function chooseFull() {
  full.value = fullPicker.value?.files?.[0]
  if (fullPicker.value) fullPicker.value.value = ''
  info.value = undefined
}
async function archive(restore = false) {
  if (busy.value) return
  busy.value = true
  try {
    if (!restore)
      info.value = { key: 'backupPanel.savedToDownloads', file: await snapshot(preferences()) }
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
        tr('backupPanel.fullRestoreCompleteReloadingShortlyPrevious') +
          (v ? 'Backups' : tr('backupPanel.downloads')) +
          ' · ' +
          result.before,
      )
      location.reload()
    }
  } catch (error) {
    info.value = {
      key: restore
        ? 'backupPanel.restoreIncompleteCheckThePassphraseFile'
        : 'backupPanel.backupFailedCheckDownloadsPermissionsAvailable',
      error,
    }
  } finally {
    secret.value = confirmSecret.value = ''
    busy.value = false
  }
}
const props = defineProps<{ settings: Settings }>()
const emit = defineEmits<{ restore: [s: Settings] }>()
const busy = ref(false),
  message = shallowRef<Notice>(),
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
      message.value = { key: 'backupPanel.preferencesRestoredAndLegacyDataMerged' }
      file.value = null
    } else message.value = { key: 'backupPanel.backupSaved', file: await save() }
  } catch (error) {
    message.value = {
      key: restore
        ? 'backupPanel.restoreIncompleteCheckTheBackupFormat'
        : 'backupPanel.backupFailedCheckAvailableDiskSpace',
      error,
    }
  } finally {
    busy.value = false
  }
}
function pick() {
  file.value = picker.value?.files?.[0] ?? null
  if (picker.value) picker.value.value = ''
  message.value = undefined
}
</script>
<template>
  <section v-if="desktop" class="panel lesson full">
    <h2><DatabaseBackup :size="18" />{{ tr('backupPanel.fullBackup') }}</h2>
    <p>{{ tr('backupPanel.includesSavedScoresBookmarksPreferencesEar') }}</p>
    <div class="sources">
      <button :disabled="busy" @click="archive()">
        <Download :size="16" />{{ tr('backupPanel.exportFullBackup') }}
      </button>
      <button :disabled="busy" @click="fullPicker?.click()">
        <FolderOpen :size="16" />{{ tr('backupPanel.chooseFullBackup') }}
      </button>
      <input ref="fullPicker" hidden type="file" accept=".json,.msvault" @change="chooseFull" />
    </div>
    <details :open="full?.name.toLowerCase().endsWith('.msvault')">
      <summary>
        {{
          tr('backupPanel.encryptedBackup', {
            v0: lastCopy ? tr('backupPanel.dailyBackupEnabled') : tr('backupPanel.optional'),
          })
        }}
      </summary>
      <p>{{ tr('backupPanel.encryptedFilesGoToTheBackups') }}</p>
      <div class="sources">
        <input
          type="password"
          v-model="secret"
          autocomplete="new-password"
          :placeholder="tr('backupPanel.backupOrRestorePassphrase')"
          :aria-label="tr('backupPanel.backupOrRestorePassphrase')"
        />
        <input
          v-if="!full"
          type="password"
          v-model="confirmSecret"
          autocomplete="new-password"
          :placeholder="tr('backupPanel.repeatPassphrase')"
          :aria-label="tr('backupPanel.repeatPassphrase')"
        />
        <button v-if="!full" :disabled="busy" @click="protect('now')">
          <LockKeyhole :size="16" />{{ tr('backupPanel.exportEncryptedBackup') }}
        </button>
        <button v-if="!lastCopy && !full" :disabled="busy" @click="protect('auto')">
          {{ tr('backupPanel.enableDailyEncryptedBackups') }}
        </button>
        <button v-if="lastCopy" :disabled="busy" @click="protect('stop')">
          {{ tr('backupPanel.disableAutomaticBackups') }}
        </button>
      </div>
      <p v-if="lastCopy">
        {{ tr('backupPanel.lastAutomaticBackup', { v0: new Date(lastCopy).toLocaleString(locale) }) }}
      </p>
      <p role="status">{{ backupStatus }}</p>
    </details>
    <template v-if="full">
      <p>{{ tr('backupPanel.restorePreferencesFromAndAddMissing', { v0: full.name }) }}</p>
      <div class="sources">
        <button :disabled="busy" @click="archive(true)" class="primary">
          <RotateCcw :size="16" />{{ tr('backupPanel.confirmFullRestore') }}
        </button>
        <button :disabled="busy" @click="full = undefined">{{ tr('common.cancel') }}</button>
      </div>
    </template>
    <p v-if="busy || info" role="status">{{ busy ? tr('backupPanel.processing') : notice(info) }}</p>
  </section>
  <section class="panel lesson legacy-backup">
    <h2><Archive :size="18" />{{ tr('backupPanel.localBackupAndRestore') }}</h2>
    <p>{{ tr('backupPanel.aLightweightBackupIncludesOnlyReference') }}</p>
    <template v-if="desktop">
      <code>~/Library/Application Support/{{ identifier }}/Backups/</code>
      <p>{{ tr('backupPanel.inFinderPressGAndPaste') }}</p>
      <div class="sources">
        <button :disabled="busy" @click="run(false)">
          <Download :size="16" />{{ tr('backupPanel.backUpNow') }}
        </button>
        <button :disabled="busy" @click="picker?.click()">
          <FolderOpen :size="16" />{{ tr('backupPanel.chooseBackupFile') }}
        </button>
        <input ref="picker" hidden type="file" accept=".json" @change="pick" />
      </div>
      <template v-if="file">
        <p>{{ tr('backupPanel.addMissingLegacyDataFromAnd', { v0: file.name }) }}</p>
        <div class="sources">
          <button :disabled="busy" @click="run(true)" class="primary">
            <RotateCcw :size="16" />{{ tr('backupPanel.confirmRestore') }}
          </button>
          <button :disabled="busy" @click="file = null">{{ tr('common.cancel') }}</button>
        </div>
      </template>
      <p role="status">{{ busy ? tr('backupPanel.processing') : notice(message) }}</p>
    </template>
    <p v-else>{{ tr('backupPanel.useTheMacAppToBack') }}</p>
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
