<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  AudioWaveform,
  ChartNoAxesColumn,
  Check,
  RefreshCw,
  Save,
  Volume2,
  ArrowRight,
  Plus,
  Download,
  Upload,
  Trash2,
  Square,
} from '@lucide/vue'
import { Harmonica, MixerSliders, VoiceMic } from './musicIcons'
import { useAudio } from '../audio'
import { vReference } from '../referencePress'
import { levels, matchSample, type Level } from '../samples'
import { level, toneChoice } from '../tonePreference'
import { position } from '../learning/harpDrills'
import { pitchError, label, harp, reference, reedText, holes } from '../music'
import {
  activeKey,
  layers,
  slot,
  packLimit,
  pack,
  unpack,
  type Bank,
  type Entry,
} from '../capture/bank'
import LeaveDialog from './LeaveDialog.vue'
import ReedBatch from './ReedBatch.vue'
import { nextReed } from '../capture/batch'
import { addTakes, listBanks, createBank, changeBank, exportBank, readEntry } from '../capture/library'
import { minContrast, quiet, tracePeaks, type Take } from '../capture/process'
import { useWorkbench } from '../capture/workbench'
import TakeEditor from './TakeEditor.vue'
import { maxLength } from '../capture/monitor'

const props = defineProps<{ a4: number; topD: boolean }>()
const audio = useAudio()
const banks = ref<Bank[]>([])
const active = ref(localStorage.getItem(activeKey) || '')
const selected = ref('')
const bank = computed(() => banks.value.find((b) => b.id === selected.value))
const action = ref(0)
const layer = ref<Level>('normal')
const top = computed(() => bank.value?.topD ?? props.topD)
const reed = computed(() => position(action.value))
const key = computed(() => slot(reed.value, layer.value))
const target = computed(() => harp(reed.value, top.value))
const goal = computed(() => reference(target.value, props.a4))
const current = shallowRef<Entry>()
const bench = useWorkbench()
const {
  rumble,
  native,
  device,
  devices,
  gain,
  calibration,
  calibrating,
  continuous,
  meter,
  deviceError,
  attempts,
  choice,
  editor,
  draft,
  report,
  alternative,
} = bench
const desktop = isTauri()
const livePitch = computed(() => {
  const hz = meter.value?.hz
  if (!hz) return '等待清晰单音'
  const delta = Math.round(pitchError(hz, goal.value))
  return (
    label(Math.round(69 + 12 * Math.log2(hz / props.a4))) +
    ' · ' +
    hz.toFixed(1) +
    ' Hz · ' +
    (delta > 0 ? '+' : '') +
    delta +
    ' ¢'
  )
})
const limit = computed(() => meter.value?.limit ?? maxLength)
const batchNext = computed(() => {
  const todo = cells.value.filter((c) => !c.filled && c.i !== action.value)
  return todo.find((c) => c.i > action.value) ?? todo[0]
})
const take = computed(() => report.value?.take ?? current.value)
const busy = ref(false),
  message = ref(''),
  error = ref(''),
  manage = ref(false),
  name = ref(''),
  newTop = ref(props.topD)
const confirm = ref<'note' | 'bank'>()
const file = ref<HTMLInputElement>()
const request = shallowRef<AbortController>()
const recording = computed(() => !!request.value)
const importer = ref<InstanceType<typeof ReedBatch>>()
const reading = ref(false)
const batchWarning = computed(() => importer.value?.warning || '')
const draftWarning = computed(() =>
  attempts.value.length
    ? '当前有 ' + attempts.value.length + ' 条候选尚未保存。'
    : alternative.value
      ? '本次录音有可用的低频处理版本，尚未确认。'
      : '',
)
const leaveWarning = computed(() =>
  [
    recording.value ? (calibrating.value ? '离开将取消输入校准。' : '离开将停止本次录制。') : '',
    draftWarning.value,
    batchWarning.value,
  ].join(''),
)
defineExpose({ leaveWarning, audioBusy: recording })
const locked = computed(() => busy.value || recording.value || !!batchWarning.value)
const confirmDiscard = shallowRef<(ok: boolean) => void>()
function canDiscard() {
  if (!draftWarning.value) return true
  if (confirmDiscard.value) return false
  return new Promise<boolean>((resolve) => {
    confirmDiscard.value = resolve
  })
}
function decide(ok: boolean) {
  const handler = confirmDiscard.value
  confirmDiscard.value = undefined
  handler?.(ok)
}
async function switchBank(event: Event) {
  const select = event.target as HTMLSelectElement
  const nextId = select.value
  select.value = selected.value
  if (!locked.value && nextId !== selected.value && (await canDiscard())) selected.value = nextId
}
async function switchLayer(value: Level) {
  if (!locked.value && layer.value !== value && (await canDiscard())) layer.value = value
}

const seconds = ref(0),
  peak = ref(0),
  deviceName = ref('')
const peaks = ref<number[]>([])
const bars = computed(() =>
  recording.value
    ? Array.from({ length: 80 }, (_, i) => Math.max(1, Math.min(28, (peaks.value[i] || 0) * 28)))
    : take.value
      ? tracePeaks(take.value.pcm)
      : Array(80).fill(1),
)
const rows = ['松键吹', '松键吸', '按键吹', '按键吸']
const cells = computed(() =>
  Array.from({ length: 48 }, (_, i) => {
    const r = position(i),
      m = harp(r, top.value)
    const root = matchSample('harmonica', reference(m, 440), 'normal')!
    return {
      i,
      m,
      filled: bank.value?.slots.includes(slot(r, layer.value)) ?? false,
      priority: Math.abs(root.midi - m) === 2,
    }
  }),
)
const count = computed(() => cells.value.filter((c) => c.filled).length)
const next = computed(() => nextReed(cells.value, action.value))
const liveHint = computed(() => {
  const m = meter.value
  if (calibrating.value) return '按平常音量保持单音，用于校准。'
  if (!m) return '等待目标音，请平稳发声。'
  if (m.peak >= 0) return '电平过高，请远离麦克风或调低输入。'
  if (m.released) return '已收到持续单音，请停气等待检测。'
  if (m.hz && !m.voiced) return '音高偏离目标，请核对孔位、吹吸与推键。'
  if (m.voiced && m.snr !== null && m.snr < minContrast)
    return '琴声与背景声接近，请靠近麦克风并避开气流。'
  if (m.held >= 2) return '已保持 2 秒，停气后自动检测。'
  if (m.onset !== null && m.voiced) return '正在保持单音 · ' + m.held.toFixed(1) + ' / 2 秒'
  if (m.voiced) return '检测到 ' + label(target.value) + '，请平稳保持。'
  return '等待 ' + label(target.value) + '，请平稳发声。'
})
const cue = computed(() => (reed.value.draw ? '现在吸气' : '现在吹气'))
const readyCaption = computed(() => {
  const m = meter.value
  if (!calibrating.value && m) {
    if (m.released) return '等待检测'
    if (m.held >= 2 && m.peak < 0 && (m.snr ?? 0) >= minContrast) return '可以停气'
  }
  return cue.value
})
const status = computed(() => {
  if (!recording.value) return ''
  if (!seconds.value) return '正在连接麦克风…'
  if (seconds.value < quiet) return '请安静 · 正在测底噪'
  return (
    (reed.value.draw ? '吸气' : '吹气') +
    '保持单音 · 最多还可采集 ' +
    Math.max(0, limit.value - seconds.value).toFixed(1) +
    ' 秒'
  )
})
let ticket = 0,
  disposed = false
async function refresh(id?: string) {
  const list = await listBanks()
  if (disposed) return
  banks.value = list
  const chosen = list.find((b) => b.id === id) ?? list.find((b) => b.id === active.value) ?? list[0]
  selected.value = chosen?.id ?? ''
  name.value = chosen?.name ?? '我的口琴'
  newTop.value = chosen?.topD ?? props.topD
}
async function update(fn: () => Promise<void>, importing = false) {
  if (busy.value || recording.value || (!importing && batchWarning.value)) return
  busy.value = true
  audio.silence()
  message.value = error.value = ''
  try {
    await fn()
  } catch {
    error.value = '操作未完成，请检查本地存储空间、文件或写入权限。'
  } finally {
    busy.value = false
  }
}
function reset() {
  audio.silence()
  audio.problem.value = ''
  bench.clear()
  message.value = error.value = ''
  confirm.value = undefined
}
watch(
  [selected, key, bank],
  async ([bankId, slotId], [previousBank, previousSlot]) => {
    const id = ++ticket
    if (bankId !== previousBank || slotId !== previousSlot) reset()
    current.value = undefined
    reading.value = false
    if (!bank.value) return
    name.value = bank.value.name
    newTop.value = bank.value.topD
    if (!bank.value.slots.includes(key.value)) return
    try {
      reading.value = true
      const entry = await readEntry(selected.value, key.value)
      if (id === ticket) current.value = entry
    } catch {
      if (id === ticket) error.value = '无法读取这个单音。'
    } finally {
      if (id === ticket) reading.value = false
    }
  },
  { flush: 'sync' },
)
async function choose(i: number) {
  if (!locked.value && (action.value === i || (await canDiscard()))) {
    action.value = i
    manage.value = false
  }
}
function activate(id: string) {
  active.value = id
  localStorage.setItem(activeKey, id)
  if (id) {
    toneChoice.value = 'auto'
    level.value = layer.value
  }
  audio.silence()
}
async function add() {
  const title = name.value.trim()
  if (!title || !(await canDiscard())) return
  void update(async () => {
    const b = await createBank(title, newTop.value)
    await refresh(b.id)
    action.value = 0
    manage.value = false
    message.value = '已新建音色库，录好后可用于练习。'
  })
}
function rename() {
  const title = name.value.trim()
  if (!title) return
  void update(async () => {
    await changeBank(selected.value, { name: title })
    await refresh(selected.value)
    message.value = '名称已更新。'
  })
}
async function remove() {
  const kind = confirm.value
  if (!kind || !(await canDiscard())) return
  void update(async () => {
    const id = selected.value
    await changeBank(id, kind === 'note' ? { remove: key.value } : { delete: true })
    if (kind === 'bank' && id === active.value) activate('')
    await refresh(id)
    reset()
    confirm.value = undefined
    message.value = kind === 'note' ? '已移除该单音。' : '已删除音色库。'
  })
}
let batch = 0
async function addBatch(entries: Entry[], importing = true) {
  let committed = false
  await update(async () => {
    let id = selected.value
    const initial = !id
    if (!initial) await addTakes(id, entries)
    else id = (await createBank('我的口琴', top.value, entries)).id
    committed = true
    reset()
    await refresh(id)
    if (!active.value && (initial || localStorage.getItem(activeKey) === null)) activate(id)
    message.value =
      '已追加轮换录音 · ' +
      entries.length +
      ' 个位置，共 ' +
      entries.reduce((n, e) => n + 1 + (e.variations?.length ?? 0), 0) +
      ' 条。'
  }, importing)
  return committed
}
async function appendSelected() {
  if (locked.value || !report.value?.take || !current.value) return
  const { pcm, hz, loop, rate } = report.value.take
  const entry = { pcm, hz, loop, rate, key: key.value }
  try {
    await unpack(pack({ id: '', name: '录音校验', topD: top.value, slots: [key.value] }, [entry]))
  } catch {
    error.value = '循环段的音高不够稳定，请移动循环点或还原剪辑再追加。'
    return
  }
  if (!disposed) await addBatch([entry], false)
}
async function save() {
  const run = ++batch
  const following = continuous.value ? batchNext.value : undefined
  let committed = false
  const sample = report.value?.take
  if (!sample) return
  await update(async () => {
    const entry = { ...sample, key: key.value, variations: current.value?.variations }
    // Reuse the import checks so every edited loop can be restored from backup.
    try {
      await unpack(pack({ id: '', name: '录音校验', topD: top.value, slots: [entry.key] }, [entry]))
    } catch {
      error.value = '循环段的音高不够稳定，请移动循环点或还原剪辑再保存。'
      return
    }
    const initial = !selected.value
    let id = selected.value
    if (initial) id = (await createBank('我的口琴', top.value, [entry])).id
    else await changeBank(id, { entry })
    await refresh(id)
    if (!active.value && (initial || localStorage.getItem(activeKey) === null)) activate(id)
    reset()
    current.value = entry
    message.value =
      '已保存 ' +
      label(target.value) +
      ' · ' +
      levels[layer.value] +
      (active.value === id ? '，已用于口琴试听。' : '。')
    committed = true
  })
  if (
    committed &&
    following &&
    batch === run &&
    !disposed &&
    !document.hidden &&
    !cells.value[following.i].filled
  ) {
    await choose(following.i)
    if (!disposed && !document.hidden && batch === run) await record()
  }
}
function audition(sample?: Take) {
  if (!locked.value)
    void audio.listen(goal.value, 'harmonica', reed.value, { take: sample, level: layer.value })
}
function cancel() {
  batch++
  const pending = request.value
  request.value = undefined
  pending?.abort()
  audio.silence()
  calibrating.value = false
  if (pending)
    message.value = attempts.value.length ? '已取消录制，之前的候选仍可回听。' : '已取消录制，未保存。'
}
function escape(e: KeyboardEvent) {
  if (e.key === 'Escape' && !confirmDiscard.value && !document.querySelector('dialog[open]')) {
    cancel()
    confirm.value = undefined
  }
}
function visibility() {
  if (document.hidden) cancel()
}
async function record(check = false) {
  if (locked.value || reading.value || (!check && (attempts.value.length >= 4 || alternative.value)))
    return
  audio.silence()
  manage.value = false
  audio.problem.value = message.value = error.value = ''
  confirm.value = undefined
  meter.value = undefined
  if (!check && !attempts.value.length && !alternative.value) report.value = undefined
  if (check) calibration.value = undefined
  calibrating.value = check
  const controller = new AbortController()
  request.value = controller
  seconds.value = peak.value = 0
  deviceName.value = ''
  peaks.value = []
  try {
    const raw = await bench.run(
      controller.signal,
      (time, v, deviceLabel) => {
        if (!time) {
          peaks.value = []
          meter.value = undefined
        }
        seconds.value = time
        peak.value = v
        deviceName.value = deviceLabel
        const index = Math.min(79, Math.floor((time / (check ? 3 : maxLength)) * 80))
        peaks.value[index] = Math.max(peaks.value[index] || 0, Math.sqrt(v))
      },
      goal.value,
      check,
    )
    if (controller.signal.aborted) return
    if (!check && report.value?.error && attempts.value.length) {
      if (!alternative.value) error.value = report.value.error + ' 已保留之前的候选。'
      bench.select(choice.value)
    }
    if (raw.endReason) {
      message.value =
        raw.endReason + '，已检测前 ' + (raw.data.length / raw.rate).toFixed(1) + ' 秒的连续录音。'
    }
  } catch (e) {
    if (controller.signal.aborted) return
    const err = e as Error
    error.value =
      err.name === 'NotAllowedError'
        ? '麦克风未获授权，请在系统设置中允许访问。'
        : err.name === 'OverconstrainedError' || err.name === 'NotFoundError'
          ? '所选设备不可用，请重新选择。'
          : err.name === 'Error'
            ? err.message
            : '无法使用麦克风，请检查输入设备。'
  } finally {
    if (request.value === controller) {
      request.value = undefined
      calibrating.value = false
    }
  }
}
function selectTake(index: number) {
  audio.silence()
  error.value = message.value = ''
  bench.select(index)
  audition(report.value?.take)
}
function download() {
  void update(async () => {
    const source = await exportBank(selected.value)
    if (isTauri()) {
      const filename = await invoke<string>('export_harp', { source })
      message.value = '已保存到下载文件夹 · ' + filename
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([source], { type: 'application/json' }))
      link.download = 'ScoreAlong-Harp.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 3000)
      message.value = '音色包已导出。'
    }
  })
}
function importFile() {
  const chosen = file.value?.files?.[0]
  if (!chosen) return
  file.value!.value = ''
  void update(async () => {
    let data
    try {
      if (chosen.size > packLimit) throw Error()
      data = await unpack(await chosen.text())
    } catch {
      error.value = '音色包无效。请选择本应用导出的口琴音色包（上限 192 MB）。'
      return
    }
    if (disposed || !(await canDiscard())) return
    let title = data.name
    for (let i = 2; banks.value.some((b) => b.name === title); i++)
      title = data.name.slice(0, 28) + ' (' + i + ')'
    const b = await createBank(title, data.topD, data.entries)
    await refresh(b.id)
    manage.value = false
    action.value = b.slots.length ? b.slots[0] % 48 : 0
    layer.value = b.slots.length ? layers[Math.floor(b.slots[0] / 48)] : 'normal'
    message.value = '已导入 ' + data.entries.length + ' 个单音，原有音色库未改动。'
  })
}
onMounted(() => {
  window.addEventListener('keydown', escape)
  window.addEventListener('pagehide', cancel)
  document.addEventListener('visibilitychange', visibility)
  void update(() => refresh(active.value))
})
onBeforeUnmount(() => {
  disposed = true
  decide(false)
  ticket++
  cancel()
  window.removeEventListener('keydown', escape)
  window.removeEventListener('pagehide', cancel)
  document.removeEventListener('visibilitychange', visibility)
})
</script>
<template>
  <div class="capture">
    <LeaveDialog
      v-if="confirmDiscard"
      :warning="draftWarning + '继续操作将丢弃候选。'"
      discard-label="放弃并继续"
      @stay="decide(false)"
      @discard="decide(true)"
    />
    <div class="toolbar row">
      <div class="tools">
        <Harmonica :size="21" />
        <select
          v-if="banks.length"
          aria-label="口琴音色库"
          :value="selected"
          @change="switchBank"
          :disabled="locked"
        >
          <option v-for="b in banks" :key="b.id" :value="b.id">
            {{ b.name }} · {{ b.topD ? 'D7' : 'C7' }}{{ active === b.id ? ' · 使用中' : '' }}
          </option>
        </select>
        <b v-else>我的口琴 · {{ top ? 'D7' : 'C7' }}</b>
        <button
          class="mini"
          :disabled="locked"
          :aria-expanded="manage"
          @click="
            manage = !manage;
            confirm = undefined
          "
        >
          <MixerSliders :size="16" />管理音色库
        </button>
      </div>
      <button
        class="mini"
        v-if="bank"
        :disabled="locked"
        :aria-pressed="active === selected"
        @click="activate(active === selected ? '' : selected)"
      >
        <Check v-if="active === selected" :size="15" />{{
          active === selected ? '使用中 · 切回内置' : '用于练习'
        }}
      </button>
      <small v-else>首次保存将创建本地音色库</small>
    </div>
    <div class="panel admin" v-if="manage">
      <div class="tools">
        <input
          aria-label="音色库名称"
          v-model="name"
          maxlength="36"
          placeholder="音色库名称"
          :disabled="locked"
        />
        <button class="mini" v-if="bank" :disabled="locked || !name.trim()" @click="rename">
          重命名
        </button>
        <select v-model="newTop" aria-label="新口琴末孔按键吸音" :disabled="locked">
          <option :value="false">末孔 C7</option>
          <option :value="true">末孔 D7</option>
        </select>
        <button class="mini" :disabled="locked || !name.trim()" @click="add">
          <Plus :size="15" />新建音色库
        </button>
      </div>
      <div class="tools">
        <button class="mini" :disabled="locked" @click="file?.click()">
          <Upload :size="15" />导入音色包
        </button>
        <input
          ref="file"
          type="file"
          hidden
          accept=".json"
          aria-label="导入口琴音色包"
          @change="importFile"
        />
        <button class="mini" :disabled="locked || !bank" @click="download">
          <Download :size="15" />导出音色包
        </button>
        <button class="mini danger" v-if="bank" :disabled="locked" @click="confirm = 'bank'">
          <Trash2 :size="15" />删除音色库
        </button>
      </div>
      <small>导入会创建独立副本。音色包与完整备份包含已保存的单音，轻量备份不含音频。</small>
    </div>
    <div v-if="confirm" class="confirm row" role="alert">
      确认删除{{
        confirm === 'bank' ? '「' + bank?.name + '」及全部录音' : '当前指法的' + levels[layer] + '录音'
      }}？
      <div class="tools">
        <button @click="confirm = undefined">取消</button
        ><button class="danger" :disabled="locked" @click="remove">确认删除</button>
      </div>
    </div>
    <p class="input-hint" v-if="batchWarning">
      {{ batchWarning }}请在「批量补录」中确认或取消后继续录制。
    </p>
    <div class="routing" :class="{ native: desktop }">
      <select v-if="desktop" v-model="native" aria-label="采集通道" :disabled="locked">
        <option :value="false">兼容输入</option>
        <option :value="true">Core Audio · 实验性</option>
      </select>
      <select aria-label="采集麦克风" :disabled="locked" v-model="device">
        <option value="">系统默认输入</option>
        <option v-for="d in devices" :key="d.id" :value="d.id">{{ d.name }}</option>
      </select>
      <button
        class="mini refresh"
        aria-label="刷新"
        title="刷新输入设备"
        :disabled="locked"
        @click="bench.refresh"
      >
        <RefreshCw :size="15" />
      </button>
      <label
        >增益<input
          type="range"
          aria-label="采集增益"
          min="-12"
          max="18"
          v-model.number="gain"
          :disabled="locked"
        /><b>{{ gain > 0 ? '+' : '' }}{{ gain }} dB</b></label
      >
      <button class="mini" :disabled="locked" @click="record(true)">
        <AudioWaveform :size="16" />校准输入
      </button>
      <label title="同步处理实时仪表、单音采集和校准。切换后重新校准。"
        ><input
          type="checkbox"
          v-model="rumble"
          :disabled="locked"
          @change="
            calibration = undefined;
            gain = 0
          "
        />抑制低频风噪</label
      >
      <label><input type="checkbox" v-model="continuous" :disabled="locked" />连续逐孔</label>
    </div>
    <p v-if="deviceError" class="input-hint danger">{{ deviceError }}</p>
    <p v-if="calibration" class="input-hint" :class="{ danger: calibration.error }">
      校准 · 底噪 {{ calibration.noise }} dBFS　峰值 {{ calibration.peak }} dBFS　电平差
      {{ calibration.contrast }} dB　{{
        calibration.error || '建议增益 ' + calibration.gain + ' dB，已自动应用，可微调。'
      }}
    </p>
    <p class="input-hint" v-if="continuous">
      连续模式 · 每次确认保存后自动开始下一空格，按 Esc 可停止。{{
        batchNext ? '下一格 ' + reedText(position(batchNext.i)) : '本档已到最后一格。'
      }}
    </p>
    <section class="desk panel">
      <div class="console">
        <div class="row">
          <span class="eyebrow"><AudioWaveform :size="17" />C 调 · 12 孔半音阶</span
          ><span class="badge">{{ levels[layer] }} · {{ current ? '已采集' : '待采集' }}</span>
        </div>
        <div class="pitch">
          <strong>{{ label(target) }}</strong>
          <div>
            <b>{{ reedText(reed) }}</b><small>{{ goal.toFixed(2) }} Hz · A4 = {{ a4 }} Hz</small>
          </div>
        </div>
        <svg class="wave" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
          <path
            v-for="(v, i) in bars"
            :key="i"
            :d="'M' + (2 + 5 * i) + ' ' + (30 - v) + 'v' + 2 * v"
            stroke-width="2.7"
            stroke-linecap="round"
            :stroke="
              recording && i >= (seconds / (calibrating ? 3 : maxLength)) * 80 ? '#726893' : '#8df6da'
            "
          />
        </svg>
        <div class="row live">
          <span>{{
            status || (report?.take ? '本次录音 · 待保存' : current ? '已保存单音' : '等待录制')
          }}</span>
          <span v-if="recording"
            >{{ meter?.peak ?? Math.round(20 * Math.log10(Math.max(0.00001, peak))) }} dBFS</span
          >
          <span v-else-if="take"
            >{{ take.hz.toFixed(1) }} Hz · {{ (take.pcm.length / take.rate).toFixed(2) }} 秒</span
          >
        </div>
        <div v-if="recording && meter" class="bands">
          <div class="row">
            <b>{{ livePitch }}</b
            ><span>{{ meter.noise === null ? '测量中' : '底噪 ' + meter.noise + ' dBFS' }}</span>
          </div>
          <svg viewBox="0 0 400 52" role="img" aria-label="实时频谱 0 至 8 千赫">
            <rect
              v-for="(v, i) in meter.bands"
              :key="i"
              :x="i * 10"
              :y="51 - Math.max(1, Math.min(50, (v + 85) * 0.62))"
              width="7"
              :height="Math.max(1, Math.min(50, (v + 85) * 0.62))"
              rx="2"
              :fill="meter.voiced ? '#8df6da' : '#efa96c'"
            />
          </svg>
          <div class="row">
            <span>0</span><span>2k</span><span>4k</span><span>6k</span><span>8 kHz</span>
          </div>
        </div>
      </div>
      <div class="controls">
        <div class="tools">
          <button class="mini" :disabled="locked" v-reference="() => audition()">
            <Volume2 :size="15" />内置参考
          </button>
          <button class="mini" v-if="take" :disabled="locked" v-reference="() => audition(take)">
            <Volume2 :size="15" />{{ report?.take ? '回听录音' : '回听已保存' }}
          </button>
        </div>
        <div v-if="report && !recording && (!draft || draft.noise)" class="stats">
          <span>音差 <b>{{ report.cents ?? '—' }} ¢</b></span
          ><span>波动 <b>{{ report.spread ?? '—' }} ¢</b></span>
          <span>底噪 <b>{{ report.noise }} dBFS</b></span>
          <span>峰值 <b>{{ report.peak }} dBFS</b></span>
          <span class="contrast" v-if="report.seconds > 0"
            >稳定片段 {{ report.seconds.toFixed(2) }} 秒</span
          >
          <span class="contrast" v-if="report.contrast !== undefined"
            >稳定段比底噪高 <b>{{ report.contrast }} dB</b> · 需 {{ minContrast }} dB</span
          >
        </div>
        <div v-else-if="recording" class="guide" :class="{ ready: seconds >= quiet }">
          <strong role="status">{{
            seconds >= quiet ? readyCaption : seconds ? '请先保持安静' : '正在连接麦克风'
          }}</strong>
          <p>
            {{
              seconds >= quiet
                ? liveHint
                : seconds
                  ? '等绿色提示出现再发声'
                  : deviceName || '请允许使用麦克风'
            }}
          </p>
        </div>
        <p v-else-if="draft && !draft.noise">正在编辑已保存的单音。确认替换前原版本保持不变。</p>
        <p v-else>先保持安静，看到绿色「{{ cue }}」再发声约 2 秒。停气后自动结束。</p>
        <p
          v-if="!recording && !error && !alternative && report && (!draft || draft.noise)"
          :class="{ danger: report.error }"
          role="status"
        >
          {{
            report.error ||
            ((report.contrast ?? 0) < 18
              ? '检测通过，可能有背景声，请先回听。'
              : '检测通过，回听满意后保存。')
          }}
        </p>
        <div v-if="alternative && !recording" class="recheck">
          <p>
            低频风噪处理版通过检测，稳定段比底噪高
            {{ alternative.result.contrast }} dB。请回听或跳过后再录。
          </p>
          <button
            class="link"
            :disabled="locked"
            @click="
              bench.useAlternative();
              error = '';
              message = '已加入候选，请回听后确认保存。';
              audition(report?.take)
            "
          >
            回听低频处理版
          </button>
          <button class="link" :disabled="locked" @click="alternative = undefined">跳过处理版</button>
        </div>
        <small v-if="recording && meter"
          >{{ deviceName }} · {{ meter.rate / 1000 }} kHz · 估计信噪比 {{ meter.snr ?? '—' }} dB</small
        >
        <div class="tools">
          <button
            v-if="!recording && current && report?.take && (current.variations?.length ?? 0) < 3"
            :disabled="busy"
            class="rec"
            @click="appendSelected"
          >
            追加轮换
          </button>
          <button v-if="recording" class="rec stop" @click="cancel">
            <Square :size="15" />取消录制
          </button>
          <template v-else>
            <button
              class="rec"
              :disabled="locked || reading || !!alternative || attempts.length >= 4"
              @click="record(false)"
            >
              <VoiceMic :size="16" />{{ report || current ? '重新录制' : '开始录制' }}
            </button>
            <button class="rec save" v-if="report?.take" :disabled="busy" @click="save">
              <Save :size="16" />
              {{
                continuous && batchNext
                  ? current
                    ? '替换并继续'
                    : '保存并继续'
                  : current
                    ? '替换已保存'
                    : '保存单音'
              }}
            </button>
            <button
              v-else-if="next"
              class="mini next"
              :title="reedText(position(next.i)) + ' · ' + label(next.m)"
              :disabled="locked"
              @click="choose(next.i)"
            >
              下一个缺音<ArrowRight :size="15" />
            </button>
          </template>
        </div>
      </div>
    </section>
    <div v-if="current && !recording" class="tools panel rotation">
      <strong>循环轮换 · {{ 1 + (current.variations?.length ?? 0) }} / 4</strong>
      <button
        v-for="(t, i) in [current, ...(current.variations ?? [])]"
        :key="i"
        class="mini"
        :disabled="locked"
        @click="audition(t)"
      >
        试听第 {{ i + 1 }} 条
      </button>
    </div>
    <section v-if="draft && !recording" class="panel candidates">
      <div class="tools">
        <b>对比试听</b>
        <button
          class="mini"
          v-for="(a, i) in attempts"
          :key="a.id"
          :aria-pressed="choice === i"
          :disabled="locked"
          @click="selectTake(i)"
        >
          {{ 'ABCD'[i] }} · {{ a.take.hz.toFixed(1) }} Hz
        </button>
        <button v-if="current" class="link" :disabled="locked" @click="audition(current)">
          听原版
        </button>
        <button class="mini" :aria-expanded="editor" :disabled="locked" @click="editor = !editor">
          剪辑与降噪
        </button>
        <button
          v-if="attempts.length > 1"
          class="link danger"
          :disabled="locked"
          @click="
            audio.silence();
            bench.discard()
          "
        >
          移除候选
        </button>
      </div>
      <p v-if="attempts.length === 4" class="input-hint">已保留 4 条候选，移除一条后可以继续录制。</p>
      <TakeEditor
        v-if="editor"
        :source="draft.source"
        :cut="draft.cut"
        :denoise="draft.denoise"
        :hasNoise="!!draft.noise"
        :locked="locked"
        @edit="
          (cut, clean) => {
            audio.silence()
            bench.revise(cut, clean)
          }
        "
        @restore="
          audio.silence();
          bench.restore()
        "
      />
    </section>
    <div class="notice row">
      <span role="status" :class="{ danger: error || audio.problem.value }">{{
        error ||
        audio.problem.value ||
        message ||
        (report?.take
          ? '只保存当前候选，其他候选会被丢弃。'
          : '只保存你确认的单音，原始录音不会写入磁盘。')
      }}</span>
      <button v-if="report && !locked" @click="reset">
        {{ attempts.length > 1 ? '放弃全部' : report.take ? '放弃本次' : '清除结果' }}
      </button>
      <button v-if="current && !report && !locked" class="link" @click="bench.useSaved(current)">
        编辑单音
      </button>
      <button v-if="current && !report && !locked" class="danger" @click="confirm = 'note'">
        移除单音
      </button>
    </div>
    <section class="panel map">
      <div class="row">
        <h2>
          <ChartNoAxesColumn :size="18" />
          {{ levels[layer] }}力度 · 采集进度
          <small
            >{{ count }} / 48 · {{ count === 48 ? '本档已齐' : '还差 ' + (48 - count) + ' 格' }}</small
          >
        </h2>
        <div class="levels" role="group" aria-label="采集力度">
          <button
            v-for="(title, k) in levels"
            :key="k"
            :aria-pressed="layer === k"
            :disabled="locked"
            @click="switchLayer(k)"
          >
            {{ title }}
          </button>
        </div>
      </div>
      <div class="matrix">
        <span>孔位</span><span v-for="hole in holes" :key="hole">{{ hole }}</span>
        <template v-for="(row, j) in rows" :key="row">
          <b :class="{ draw: position(j * 12).draw }">{{ row }}</b>
          <button
            v-for="c in cells.slice(j * 12, j * 12 + 12)"
            :key="c.i"
            :class="{ filled: c.filled, priority: !c.filled && c.priority }"
            :disabled="locked"
            :aria-pressed="action === c.i"
            :aria-label="reedText(position(c.i)) + ' ' + label(c.m) + (c.filled ? ' 已录' : ' 待录')"
            @click="choose(c.i)"
          >
            {{ label(c.m) }}
          </button>
        </template>
      </div>
      <div class="row legend">
        <span><i />建议先录，内置音色需移调两个半音</span
        ><span title="每档 12 孔，每孔有松键吹、松键吸、按键吹和按键吸 4 种指法"
          >三档力度合计 {{ bank?.slots.length ?? 0 }} / 144 格</span
        >
      </div>
    </section>
    <p class="foot">
      同音指法分别采集。缺少当前力度时先用同指法自然音，再用内置 Super 64。
      <span v-if="top !== topD" class="danger">末孔配置与偏好设置不一致，请先核对。</span>
      <span v-else>按 Esc 取消录制。</span>
    </p>
    <ReedBatch
      ref="importer"
      :key="selected + String(top)"
      :bank="bank"
      :locked="busy || recording || !!draftWarning"
      :top-d="top"
      :a4="a4"
      :commit="addBatch"
    />
  </div>
</template>
<style scoped>
.recheck {
  padding: 9px 11px;
  background: var(--sea);
  border-radius: 10px;
}
.recheck button {
  margin: 6px 16px 0 0;
}
.routing,
.routing label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--muted);
}
.routing {
  margin: 0 0 14px;
  gap: 10px;
}
.routing input {
  accent-color: var(--green);
  margin: 0;
}
.routing input[type='range'] {
  width: 90px;
}
.routing b {
  min-width: 45px;
}
.capture .routing select {
  max-width: 155px;
  font-size: 13px;
  padding-inline: 7px;
}
.capture .routing .refresh {
  width: var(--control-height);
  padding: 0;
  color: var(--muted);
}
.routing label:has(input[type='checkbox']) {
  white-space: nowrap;
  cursor: pointer;
}
.routing button + label:has(input[type='checkbox']) {
  margin-left: auto;
}
.input-hint {
  font-size: 13px;
  color: var(--muted);
  margin: 8px 0 12px;
  line-height: 1.55;
}
.bands {
  font-size: 12px;
  margin-top: 14px;
  color: #d7d0ef;
}
.bands svg {
  width: 100%;
  height: 51px;
}
.bands b {
  color: #8df6da;
  font-size: 14px;
}
.rotation,
.candidates {
  padding: 14px 17px;
  margin-top: 12px;
}
.candidates .tools > button[aria-expanded='true'] {
  background: var(--sea);
}
.candidates .tools > b {
  font-size: 13px;
}
.notice button {
  white-space: nowrap;
}
@media (max-width: 1100px) {
  .routing,
  .routing label {
    gap: 6px;
  }
  .routing.native label,
  .capture .routing.native :is(select, button) {
    font-size: 12px;
    gap: 4px;
  }
  .capture .routing.native .mini:not(.refresh) {
    padding-inline: 8px;
  }
  .routing.native .mini:not(.refresh) svg {
    display: none;
  }
  .routing b {
    min-width: 40px;
  }
  .routing input[type='range'] {
    width: 65px;
  }
  .capture .routing select + select {
    max-width: 116px;
    text-overflow: ellipsis;
  }
}

.capture {
  --inhale: #9d4e2e;
  --pad: clamp(16px, 2vw, 28px);
  font-variant-numeric: tabular-nums;
}
[data-theme='night'] .capture {
  --inhale: #ffc19f;
}
.toolbar {
  margin-bottom: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--line);
}
.toolbar .tools > svg {
  color: var(--green);
}
.toolbar .tools > b {
  font-size: 16px;
  font-weight: 630;
}
.tools,
.eyebrow,
.pitch,
.levels,
.legend span {
  display: flex;
  align-items: center;
  gap: 10px;
}
.tools {
  flex-wrap: wrap;
}
.capture button,
.capture select {
  font-size: 13px;
}
.capture button:disabled {
  cursor: default;
  opacity: 0.6;
}
.capture select,
.mini,
.admin input {
  height: var(--control-height);
  padding: 0 12px;
  border-radius: var(--control-radius);
  background: var(--field);
  border: 1px solid var(--line);
  color: var(--ink);
  box-shadow: var(--shadow-sm);
}
.capture select,
.admin input {
  font: inherit;
  font-size: 13px;
  max-width: 210px;
  min-width: 0;
}
.mini:enabled:hover,
.capture select:enabled:hover,
.admin input:enabled:hover {
  border-color: var(--accent);
}
.mini[aria-pressed='true'],
.mini[aria-expanded='true'] {
  background: var(--sea);
  border-color: var(--green);
  color: var(--green);
}
.admin {
  display: grid;
  gap: 12px;
  padding: 16px;
  margin-bottom: 14px;
}
.confirm {
  padding: 12px 18px;
  margin-bottom: 14px;
  background: color-mix(in srgb, var(--danger) 10%, var(--panel));
  border-radius: 12px;
}
.desk {
  display: grid;
  grid-template-columns: 1.22fr 1fr;
  overflow: hidden;
}
.console,
.controls {
  padding: var(--pad);
  min-width: 0;
}
.console {
  background: radial-gradient(ellipse at 78% 0%, #483970, transparent 70%), #211f34;
  color: white;
}
.eyebrow,
.live {
  color: #e1dbf5;
  font-size: 13px;
}
.eyebrow svg {
  color: var(--lime);
}
.badge {
  border: 1px solid #ffffff36;
  padding: 4px 11px;
  border-radius: 18px;
  color: var(--lime);
  font-size: 12px;
}
.pitch {
  margin: 13px 0 9px;
  gap: 21px;
}
.pitch strong {
  font-size: 50px;
  line-height: 1.16;
  font-weight: 620;
  letter-spacing: -2px;
}
.pitch b {
  font-weight: 560;
  font-size: 16px;
}
.pitch small {
  display: block;
  margin-top: 6px;
  color: #d7d0ef;
}
.wave {
  width: 100%;
  height: 55px;
  display: block;
  margin-bottom: 10px;
}
.controls {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 12px;
  color: var(--muted);
}
.controls p,
.foot {
  line-height: 1.55;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.controls .tools {
  gap: 8px;
}
.controls .mini {
  padding-inline: 9px;
}
.capture .controls .rec {
  height: 38px;
  border-radius: var(--control-radius);
  background: var(--green);
  color: var(--on-primary);
  padding: 0 16px;
  font-size: 14px;
}
.capture .controls .rec:enabled:hover {
  filter: brightness(1.07);
}
.capture .controls .rec.stop {
  background: var(--danger);
  color: var(--on-primary);
}
.capture .controls .rec.save {
  background: var(--lime);
  color: #153f33;
}
.next {
  margin-left: auto;
  color: var(--green);
}
.guide {
  padding: 12px 14px;
  background: #fff2d9;
  color: #784610;
  border-radius: 11px;
}
.guide.ready {
  background: var(--lime);
  color: #153f33;
}
.guide strong {
  font-size: 20px;
  line-height: 1.4;
}
.guide p {
  margin-top: 2px;
  font-size: 12px;
}
.contrast {
  grid-column: 1/-1;
}
.stats {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
  font-size: 12px;
}
.stats b {
  font-weight: 600;
  color: var(--ink);
}
.notice,
.foot,
.legend {
  color: var(--muted);
  font-size: 12px;
}
.notice {
  min-height: 41px;
  padding: 6px 5px;
  gap: 8px;
  overflow-wrap: anywhere;
}
.capture .danger,
.capture .notice .danger {
  color: var(--danger);
}
.map {
  padding: 18px var(--pad);
}
.map h2 {
  font-size: 17px;
}
.map small {
  margin-left: 8px;
  font-weight: 500;
}
.levels {
  gap: 0;
  padding: 3px;
  background: var(--surface);
  border-radius: var(--control-radius);
}
.levels button {
  padding: 5px 14px;
  color: var(--muted);
  border-radius: 6px;
}
.levels [aria-pressed='true'] {
  background: var(--panel);
  box-shadow: var(--shadow-sm);
  color: var(--green);
}
.matrix {
  display: grid;
  grid-template-columns: 55px repeat(12, minmax(0, 1fr));
  gap: 7px;
  align-items: center;
  text-align: center;
  margin: 12px 0 15px;
}
.matrix span {
  color: var(--muted);
  font-size: 12px;
  font-weight: 500;
}
.capture .map .matrix b {
  color: var(--green);
  text-align: left;
  font-size: 12px;
  font-weight: 560;
}
.capture .map .matrix b.draw {
  color: var(--inhale);
}
.matrix button {
  background: var(--surface);
  border: 1px solid var(--line);
  height: 39px;
  border-radius: var(--control-radius);
  position: relative;
  font-weight: 550;
}
.matrix button.filled {
  background: #d9f7eb;
  color: #125740;
  border-color: #a7e0c8;
}
.matrix button:enabled:hover {
  border-color: var(--green);
}
.matrix button[aria-pressed='true'] {
  background: var(--green);
  color: var(--on-primary);
  border-color: var(--green);
}
.matrix .priority::after,
.legend i {
  content: '';
  display: block;
  width: 5px;
  height: 5px;
  background: #de922f;
  border-radius: 50%;
}
.matrix .priority::after {
  position: absolute;
  right: 4px;
  top: 4px;
}
.legend span {
  gap: 7px;
}
.foot {
  margin-top: 12px;
}
@media (max-width: 1050px), (max-height: 740px) {
  .capture {
    --pad: 16px;
  }
  .matrix {
    gap: 5px;
    margin-block: 10px;
  }
  .matrix button {
    height: 32px;
    font-size: 12px;
  }
  .pitch {
    margin: 9px 0;
  }
  .pitch strong {
    font-size: 40px;
  }
  .pitch b {
    font-size: 14px;
  }
  .map {
    padding-block: 12px;
  }
  .wave {
    height: 36px;
  }
  .notice {
    min-height: 32px;
  }
  .controls {
    gap: 9px;
  }
  .capture .controls .rec {
    padding: 0 12px;
    height: 36px;
  }
  .controls .mini {
    padding: 0 8px;
  }
  .capture button {
    gap: 5px;
  }
  .toolbar {
    margin-bottom: 12px;
  }
}
</style>
