<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
import { version } from '../../package.json'
import { isTauri } from '@tauri-apps/api/core'
import { CircleCheck, Keyboard, ShieldCheck, SlidersVertical } from '@lucide/vue'
import UpdatePanel from './UpdatePanel.vue'
import LanguagePanel from './LanguagePanel.vue'
import TonePanel from './TonePanel.vue'
import BackupPanel from './BackupPanel.vue'
defineProps<{ playing: boolean }>()
defineEmits<{ audition: [] }>()
const a4 = defineModel<number>('a4', { required: true })
const topD = defineModel<boolean>('topD', { required: true })
const tolerance = defineModel<number>('tolerance', { required: true })
const shortcuts = [
  ['切换页面', '⌘1–5'],
  ['偏好设置', '⌘6'],
  ['练耳', '⌘7'],
  ['搜索曲谱、标签和工具', '⌘K'],
  ['切换沉浸模式', '⌘⇧F'],
  ['使用指南', '?'],
  ['移动焦点', 'Tab'],
  ['确认', '回车 / 空格'],
  ['取消麦克风连接、停止测音和试听', 'Esc'],
]
</script>
<template>
  <div class="preferences">
    <LanguagePanel />
    <section class="panel lesson pitch-settings">
      <div class="row">
        <h2><SlidersVertical :size="18" />{{ tr('preferencesView.pitchInstruments') }}</h2>
        <small class="auto-save"
          ><CircleCheck :size="14" />{{ tr('preferencesView.changesSavedAutomatically') }}</small
        >
      </div>
      <div class="pitch-fields">
        <label>
          {{ tr('preferencesView.referencePitchA4') }}
          <select v-model.number="a4">
            <option v-for="v in [432, 438, 439, 440, 441, 442, 443, 444]" :key="v" :value="v">
              {{ v }} Hz
            </option>
          </select>
        </label>
        <label>
          {{ tr('preferencesView.hole12DrawWithSlideIn') }}
          <select v-model="topD">
            <option :value="false">C7</option>
            <option :value="true">D7</option>
          </select>
        </label>
        <label>
          {{ tr('preferencesView.pitchTolerance') }}
          <select v-model.number="tolerance">
            <option v-for="v in [15, 25, 35, 50]" :value="v" :key="v">
              {{ tr('preferencesView.cents', { v0: v }) }}
            </option>
          </select>
        </label>
      </div>
      <p class="privacy">
        <ShieldCheck :size="15" />{{ tr('preferencesView.scoresCanBeSavedLocallyWithout') }}
      </p>
    </section>
    <TonePanel :a4="a4" :playing="playing" @audition="$emit('audition')" />
    <section class="panel lesson keyboard-help">
      <h2><Keyboard :size="18" />{{ tr('preferencesView.keyboardControls') }}</h2>
      <div class="key-grid">
        <div v-for="[action, key] in shortcuts" :key="key">
          {{ uiLabel(action) }}<kbd>{{ uiLabel(key) }}</kbd>
        </div>
      </div>
      <p>{{ tr('preferencesView.turnOnComputerKeyboardInInstruments') }}</p>
      <dl>
        <dt>{{ tr('common.harmonica') }}</dt>
        <dd>{{ tr('preferencesView.blowWith1ToAndDraw') }}</dd>
        <dt>{{ tr('common.piano') }}</dt>
        <dd>{{ tr('preferencesView.zToMAndQTo') }}</dd>
        <dt>{{ tr('common.guitar') }}</dt>
        <dd>{{ tr('preferencesView.press16ForOpenStrings') }}</dd>
      </dl>
    </section>
    <UpdatePanel v-if="isTauri()" />
    <BackupPanel
      :settings="{ a4, topD, tolerance }"
      @restore="
        a4 = $event.a4;
        topD = $event.topD;
        tolerance = $event.tolerance
      "
    />
    <footer class="about">
      <img src="/mark.svg" width="38" height="38" alt="" draggable="false" />
      <div>
        <h2>{{ tr('app.brand') }}</h2>
        <small>{{ tr('preferencesView.versionMitIncludesOpenSourceModules', { v0: version }) }}</small>
      </div>
    </footer>
  </div>
</template>
<style scoped>
.preferences {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
  container: preferences / inline-size;
}
.preferences :deep(.lesson) {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}
.preferences :deep(.lesson p) {
  margin: 10px 0 0;
  font-size: 13px;
}
.preferences :deep(.lesson [role='status']:empty) {
  margin: 0;
}
.auto-save,
.pitch-settings .privacy,
.about,
.key-grid > div {
  display: flex;
  align-items: center;
  gap: 8px;
}
.auto-save,
.pitch-settings p.privacy {
  font-size: 12px;
}
.auto-save svg {
  color: var(--success);
}
.pitch-fields,
.key-grid {
  display: grid;
  gap: 12px;
  margin: 16px 0;
}
.pitch-fields {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.pitch-fields label {
  display: grid;
  gap: 7px;
  font-size: 13px;
}
.pitch-fields select {
  min-width: 0;
  width: 100%;
  height: var(--control-height);
  font-variant-numeric: tabular-nums;
}
.key-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: clamp(24px, 5cqw, 64px);
  padding-bottom: 16px;
  border-bottom: 1px solid var(--line);
}
.key-grid > div {
  justify-content: space-between;
  font-size: 13px;
}
.key-grid kbd {
  white-space: nowrap;
  background: var(--surface);
  border-color: var(--line);
  box-shadow: 0 1px var(--line);
  min-width: 36px;
}
.keyboard-help dl {
  display: grid;
  grid-template-columns: max-content 1fr;
  gap: 6px 14px;
  margin: 12px 0 0;
  font-size: 13px;
  line-height: 1.6;
}
.keyboard-help dt {
  font-weight: 600;
}
.keyboard-help dd {
  margin: 0;
  color: var(--muted);
}
.about {
  padding: 6px 2px;
}
.about h2 {
  font-size: 14px;
  margin-bottom: 3px;
}
.about small {
  font-size: 12px;
}
/* Desktop-only update and backup panels use the same file paths, actions and status rows. */
.preferences :deep(code) {
  display: block;
  user-select: text;
  -webkit-user-select: text;
  margin-top: 12px;
  color: var(--ink);
  background: var(--surface);
  padding: 9px 12px;
  border-radius: var(--control-radius);
  font-size: 12px;
  line-height: 1.6;
}
.preferences :deep(.sources) {
  margin-top: 14px;
}
.preferences :deep(.sources button) {
  min-height: var(--control-height);
  font-size: 13px;
  padding: 6px 12px;
  border-radius: var(--control-radius);
}
.preferences :deep(.sources button.primary) {
  color: var(--on-primary);
  border-color: transparent;
}
.preferences :deep(.sources button.primary:hover) {
  background: var(--accent);
}
.preferences :deep(.lesson p[role='status']) {
  color: var(--green);
}
@container preferences (max-width: 580px) {
  .pitch-fields,
  .key-grid {
    grid-template-columns: 1fr;
  }
  .pitch-settings p.privacy {
    align-items: flex-start;
  }
}
</style>
