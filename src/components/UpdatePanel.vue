<script setup lang="ts">
import { tr } from '../i18n'
import { FolderSync, RefreshCw } from '@lucide/vue'
import { identifier } from '../../src-tauri/tauri.conf.json'
import { onMounted, ref } from 'vue'
import {
  feed,
  autoInstall,
  checking,
  installing,
  updateMessage,
  checkUpdates,
  install,
  toggleAuto,
} from '../updates'
const confirm = ref(false)
onMounted(() => {
  if (!feed.value) void checkUpdates()
})
</script>
<template>
  <section class="panel lesson release">
    <h2><FolderSync :size="18" />{{ tr('updatePanel.localUpdates') }}</h2>
    <p>{{ tr('updatePanel.thisFolderIsCheckedAtStartup') }}</p>
    <code>{{ feed?.folder || '~/Library/Application Support/' + identifier + '/Releases' }}</code>
    <p v-if="feed?.https">{{ tr('updatePanel.reservedHttpsAddressOffline', { v0: feed.https }) }}</p>
    <label
      ><input type="checkbox" :checked="autoInstall" @change="toggleAuto" />{{
        tr('updatePanel.automaticallyInstallVerifiedUpdatesAtStartup')
      }}</label
    >
    <div class="sources">
      <button
        :disabled="checking || installing"
        @click="
          confirm = false;
          checkUpdates()
        "
      >
        <RefreshCw :size="16" />{{ tr('updatePanel.checkLocalUpdates') }}
      </button>
      <button class="primary" v-if="feed?.version && !confirm" @click="confirm = true">
        {{ tr('updatePanel.install', { v0: feed.version }) }}
      </button>
      <button
        class="primary"
        v-if="confirm"
        @click="
          confirm = false;
          install()
        "
      >
        {{ tr('updatePanel.installRestart') }}
      </button>
      <button v-if="confirm" @click="confirm = false">{{ tr('common.cancel') }}</button>
    </div>
    <p role="status">{{ updateMessage }}</p>
  </section>
</template>
<style scoped>
.release label {
  min-height: 0;
  justify-content: flex-start;
  gap: 8px;
  margin: 14px 0;
  border: 0;
  font-size: 13px;
}
</style>
