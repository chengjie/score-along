<script setup lang="ts">
import { tr } from '../i18n'
import { invoke } from '@tauri-apps/api/core'
import { ExternalLink, PackageCheck, RefreshCw } from '@lucide/vue'
import { version } from '../../src-tauri/tauri.conf.json'
import { onMounted, ref } from 'vue'
import { feed, checking, installing, updateMessage, checkUpdates, install } from '../updates'

const confirm = ref(false)
const openFailed = ref(false)
async function openReleases() {
  openFailed.value = false
  try {
    await invoke('open_github_releases')
  } catch {
    openFailed.value = true
  }
}
onMounted(() => {
  if (!updateMessage.value) void checkUpdates()
})
</script>
<template>
  <section class="panel lesson release">
    <div class="row">
      <h2><PackageCheck :size="18" />{{ tr('updatePanel.heading') }}</h2>
      <small>{{ tr('updatePanel.current', { version }) }}</small>
    </div>
    <p>{{ tr('updatePanel.githubHint', { repo: 'chengjie/score-along' }) }}</p>
    <p v-if="confirm">{{ tr('updatePanel.saveFirst', { version: feed?.version }) }}</p>
    <div class="sources">
      <button
        :disabled="checking || installing"
        @click="
          confirm = false;
          openFailed = false;
          checkUpdates()
        "
      >
        <RefreshCw :size="16" />{{ tr('updatePanel.checkGithub') }}
      </button>
      <button class="primary" v-if="feed?.version && !feed.manual && !confirm" @click="confirm = true">
        {{ tr('updatePanel.download', { v0: feed.version }) }}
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
      <button v-else :class="{ primary: feed?.manual }" :disabled="installing" @click="openReleases">
        <ExternalLink :size="16" />{{ tr('updatePanel.viewReleases') }}
      </button>
    </div>
    <p role="status">{{ updateMessage }}</p>
    <p v-if="openFailed" role="alert">{{ tr('update.githubOpenFailed') }}</p>
  </section>
</template>
