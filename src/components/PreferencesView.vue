<script setup lang="ts">
import { version } from '../../package.json'
import { isTauri } from '@tauri-apps/api/core'
import UpdatePanel from './UpdatePanel.vue'
import TonePanel from './TonePanel.vue'
import BackupPanel from './BackupPanel.vue'
defineProps<{ playing: boolean }>()
defineEmits<{ audition: [] }>()
const a4 = defineModel<number>('a4', { required: true })
const topD = defineModel<boolean>('topD', { required: true })
const tolerance = defineModel<number>('tolerance', { required: true })
</script>
<template>
  <section class="panel lesson">
    <h2>音高与乐器</h2>
    <label
      >标准音 A4<select v-model.number="a4">
        <option v-for="v in [432, 438, 439, 440, 441, 442, 443, 444]" :key="v" :value="v">
          {{ v }} Hz
        </option>
      </select></label
    >
    <label
      >口琴第 12 孔按键吸音<select v-model="topD">
        <option :value="false">C7</option>
        <option :value="true">D7</option>
      </select></label
    >
    <label
      >音准容差<select v-model.number="tolerance">
        <option v-for="v in [15, 25, 35, 50]" :value="v" :key="v">±{{ v }} 音分</option>
      </select></label
    >
    <p>
      设置自动保存。音准和节奏反馈只在当次练习中显示。麦克风仅在你开启后使用，录音和采样都要手动确认才会保留。
    </p>
  </section>
  <TonePanel :a4="a4" :playing="playing" @audition="$emit('audition')" />
  <section class="panel lesson">
    <h2>键盘操作</h2>
    <p>在「虚拟乐器」打开「电脑键盘」后，照着乐器上的键位标记演奏。长按延音，松键淡出。</p>
    <p>口琴用 1 到 = 吹气，Q 到 ] 吸气。按住 Shift 临时压推键，S 锁定或松开。方向键移动，空格试听。</p>
    <p>
      钢琴用 Z 到 M 和 Q 到 I 两排白键，上方对应键演奏黑键。用 − 和 = 移动八度。降到最低时，逗号、L
      和句点分别弹 A0、A♯0 和 B0。打开「88 键」可点按全部琴键，电脑键盘仍控制标有快捷键的音区。
    </p>
    <p>吉他按 1 到 6 弹空弦，上下方向键选弦，Q 到反斜杠依次对应 0 到 12 品。</p>
    <p>
      用 ⌘1 至 ⌘5 切换页面，⌘6 打开偏好设置，Tab 移动焦点，回车或空格确认。按 Esc
      可取消麦克风连接、停止测音和试听。⌘K 搜索曲谱、标签和工具，⌘⇧F 切换沉浸模式，? 打开使用指南。
    </p>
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
  <section class="panel lesson">
    <h2>ScoreAlong · 循谱</h2>
    <p>版本 {{ version }} · MIT · 使用 Singing Experience、Music Practice 和 OnKey 的开源模块。</p>
  </section>
</template>
