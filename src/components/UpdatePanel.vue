<script setup lang="ts">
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
    <h2><FolderSync :size="18" />本机更新</h2>
    <p>启动时检查以下文件夹。请放入配套的 arm64.zip 和 .zip.sig，安装时会验证签名、版本和启动状态。</p>
    <code>{{ feed?.folder || '~/Library/Application Support/' + identifier + '/Releases' }}</code>
    <p v-if="feed?.https">预留 HTTPS 地址（未联网） · {{ feed.https }}</p>
    <label
      ><input
        type="checkbox"
        :checked="autoInstall"
        @change="toggleAuto"
      />启动时自动安装通过验证的新版并重启</label
    >
    <div class="sources">
      <button
        :disabled="checking || installing"
        @click="
          confirm = false;
          checkUpdates()
        "
      >
        <RefreshCw :size="16" />检查本地更新
      </button>
      <button class="primary" v-if="feed?.version && !confirm" @click="confirm = true">
        安装 {{ feed.version }}
      </button>
      <button
        class="primary"
        v-if="confirm"
        @click="
          confirm = false;
          install()
        "
      >
        确认安装并重启
      </button>
      <button v-if="confirm" @click="confirm = false">取消</button>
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
