<script setup lang="ts">
import { tr, uiLabel } from '../i18n'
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
  if (!hz) return tr('captureStudio.waitingForAClearSingleNote')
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
    ? tr('captureStudio.youHave') + attempts.value.length + tr('captureStudio.unsavedTakes')
    : alternative.value
      ? tr('captureStudio.aVersionWithLowFrequencyNoise')
      : '',
)
const leaveWarning = computed(() =>
  [
    recording.value
      ? calibrating.value
        ? tr('captureStudio.leavingWillCancelInputCalibration')
        : tr('captureStudio.leavingWillStopThisRecording')
      : '',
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
const rows = computed(() => [
  tr('captureStudio.blowSlideOut'),
  tr('captureStudio.drawSlideOut'),
  tr('captureStudio.blowSlideIn'),
  tr('captureStudio.drawSlideIn'),
])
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
  if (calibrating.value) return tr('captureStudio.holdOneNoteAtYourUsual')
  if (!m) return tr('captureStudio.waitingForTheTargetNotePlay')
  if (m.peak >= 0) return tr('captureStudio.levelTooHighMoveAwayFrom')
  if (m.released) return tr('captureStudio.sustainedNoteDetectedStopPlayingAnd')
  if (m.hz && !m.voiced) return tr('captureStudio.pitchIsOffTargetCheckThe')
  if (m.voiced && m.snr !== null && m.snr < minContrast)
    return tr('captureStudio.backgroundNoiseIsNearlyAsLoud')
  if (m.held >= 2) return tr('captureStudio.heldFor2SecondsStopPlaying')
  if (m.onset !== null && m.voiced)
    return tr('captureStudio.holdingNote') + m.held.toFixed(1) + tr('captureStudio.label2S')
  if (m.voiced)
    return tr('captureStudio.detected') + label(target.value) + tr('captureStudio.holdSteady')
  return tr('captureStudio.waitingFor') + label(target.value) + tr('captureStudio.playSteadily')
})
const cue = computed(() =>
  reed.value.draw ? tr('captureStudio.drawNow') : tr('captureStudio.blowNow'),
)
const readyCaption = computed(() => {
  const m = meter.value
  if (!calibrating.value && m) {
    if (m.released) return tr('captureStudio.awaitingAnalysis')
    if (m.held >= 2 && m.peak < 0 && (m.snr ?? 0) >= minContrast) return tr('captureStudio.stopPlaying')
  }
  return cue.value
})
const status = computed(() => {
  if (!recording.value) return ''
  if (!seconds.value) return tr('captureStudio.connectingMicrophone')
  if (seconds.value < quiet) return tr('captureStudio.stayQuietMeasuringNoiseFloor')
  return (
    (reed.value.draw ? tr('common.draw') : tr('common.blow')) +
    tr('captureStudio.holdTheNoteUpTo') +
    Math.max(0, limit.value - seconds.value).toFixed(1) +
    tr('captureStudio.s')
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
  name.value = chosen?.name ?? tr('captureStudio.myHarmonica')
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
    error.value = tr('captureStudio.actionIncompleteCheckLocalStorageThe')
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
      if (id === ticket) error.value = tr('captureStudio.couldNotReadThisSample')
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
    message.value = tr('captureStudio.sampleLibraryCreatedRecordSamplesTo')
  })
}
function rename() {
  const title = name.value.trim()
  if (!title) return
  void update(async () => {
    await changeBank(selected.value, { name: title })
    await refresh(selected.value)
    message.value = tr('captureStudio.nameUpdated')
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
    message.value =
      kind === 'note' ? tr('captureStudio.sampleRemoved') : tr('captureStudio.sampleLibraryDeleted')
  })
}
let batch = 0
async function addBatch(entries: Entry[], importing = true) {
  let committed = false
  await update(async () => {
    let id = selected.value
    const initial = !id
    if (!initial) await addTakes(id, entries)
    else id = (await createBank(tr('captureStudio.myHarmonica'), top.value, entries)).id
    committed = true
    reset()
    await refresh(id)
    if (!active.value && (initial || localStorage.getItem(activeKey) === null)) activate(id)
    message.value =
      tr('captureStudio.addedAlternateTakes') +
      entries.length +
      tr('captureStudio.slots') +
      entries.reduce((n, e) => n + 1 + (e.variations?.length ?? 0), 0) +
      tr('captureStudio.takesInAll')
  }, importing)
  return committed
}
async function appendSelected() {
  if (locked.value || !report.value?.take || !current.value) return
  const { pcm, hz, loop, rate } = report.value.take
  const entry = { pcm, hz, loop, rate, key: key.value }
  try {
    await unpack(
      pack({ id: '', name: tr('captureStudio.recordingCheck'), topD: top.value, slots: [key.value] }, [
        entry,
      ]),
    )
  } catch {
    error.value = tr('captureStudio.loopPitchIsUnstableMoveThe')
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
      await unpack(
        pack(
          { id: '', name: tr('captureStudio.recordingCheck'), topD: top.value, slots: [entry.key] },
          [entry],
        ),
      )
    } catch {
      error.value = tr('captureStudio.loopPitchIsUnstableMoveThe2')
      return
    }
    const initial = !selected.value
    let id = selected.value
    if (initial) id = (await createBank(tr('captureStudio.myHarmonica'), top.value, [entry])).id
    else await changeBank(id, { entry })
    await refresh(id)
    if (!active.value && (initial || localStorage.getItem(activeKey) === null)) activate(id)
    reset()
    current.value = entry
    message.value =
      tr('captureStudio.saved') +
      label(target.value) +
      ' · ' +
      uiLabel(levels[layer.value]) +
      (active.value === id ? tr('captureStudio.nowUsedForHarmonicaPreviews') : '。')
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
    message.value = attempts.value.length
      ? tr('captureStudio.recordingCanceledPreviousTakesAreStill')
      : tr('captureStudio.recordingCanceledWithoutSaving')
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
      if (!alternative.value) error.value = report.value.error + tr('captureStudio.previousTakesKept')
      bench.select(choice.value)
    }
    if (raw.endReason) {
      message.value =
        raw.endReason +
        tr('captureStudio.analyzedTheFirst') +
        (raw.data.length / raw.rate).toFixed(1) +
        tr('captureStudio.secondsOfContinuousRecording')
    }
  } catch (e) {
    if (controller.signal.aborted) return
    const err = e as Error
    error.value =
      err.name === 'NotAllowedError'
        ? tr('captureStudio.microphoneAccessDeniedAllowAccessIn')
        : err.name === 'OverconstrainedError' || err.name === 'NotFoundError'
          ? tr('captureStudio.selectedDeviceUnavailableChooseAnotherDevice')
          : err.name === 'Error'
            ? err.message
            : tr('captureStudio.microphoneUnavailableCheckTheInputDevice')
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
      message.value = tr('backupPanel.savedToDownloads') + filename
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([source], { type: 'application/json' }))
      link.download = 'ScoreAlong-Harp.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 3000)
      message.value = tr('captureStudio.samplePackExported')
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
      error.value = tr('captureStudio.invalidSamplePackChooseAHarmonica')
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
    message.value =
      tr('captureStudio.imported') +
      data.entries.length +
      tr('captureStudio.samplesYourOriginalLibraryIsUnchanged')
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
      :warning="draftWarning + tr('captureStudio.continuingWillDiscardTheseTakes')"
      :discard-label="tr('captureStudio.discardAndContinue')"
      @stay="decide(false)"
      @discard="decide(true)"
    />
    <div class="toolbar row">
      <div class="tools">
        <Harmonica :size="21" />
        <select
          v-if="banks.length"
          :aria-label="tr('captureStudio.harmonicaSampleLibrary')"
          :value="selected"
          @change="switchBank"
          :disabled="locked"
        >
          <option v-for="b in banks" :key="b.id" :value="b.id">
            {{ b.name }} · {{ b.topD ? 'D7' : 'C7'
            }}{{ active === b.id ? tr('captureStudio.inUse') : '' }}
          </option>
        </select>
        <b v-else>{{ tr('captureStudio.myHarmonica2', { v0: top ? 'D7' : 'C7' }) }}</b>
        <button
          class="mini"
          :disabled="locked"
          :aria-expanded="manage"
          @click="
            manage = !manage;
            confirm = undefined
          "
        >
          <MixerSliders :size="16" />{{ tr('captureStudio.manageLibraries') }}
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
          active === selected ? tr('captureStudio.inUseUseBuiltIn') : tr('captureStudio.useForPractice')
        }}
      </button>
      <small v-else>{{ tr('captureStudio.savingYourFirstSampleCreatesA') }}</small>
    </div>
    <div class="panel admin" v-if="manage">
      <div class="tools">
        <input
          :aria-label="tr('captureStudio.libraryName')"
          v-model="name"
          maxlength="36"
          :placeholder="tr('captureStudio.libraryName')"
          :disabled="locked"
        />
        <button class="mini" v-if="bank" :disabled="locked || !name.trim()" @click="rename">
          {{ tr('captureStudio.rename') }}
        </button>
        <select
          v-model="newTop"
          :aria-label="tr('captureStudio.slideInDrawOnTheLast')"
          :disabled="locked"
        >
          <option :value="false">{{ tr('captureStudio.lastHoleC7') }}</option>
          <option :value="true">{{ tr('captureStudio.lastHoleD7') }}</option>
        </select>
        <button class="mini" :disabled="locked || !name.trim()" @click="add">
          <Plus :size="15" />{{ tr('captureStudio.newLibrary') }}
        </button>
      </div>
      <div class="tools">
        <button class="mini" :disabled="locked" @click="file?.click()">
          <Upload :size="15" />{{ tr('captureStudio.importPack') }}
        </button>
        <input
          ref="file"
          type="file"
          hidden
          accept=".json"
          :aria-label="tr('captureStudio.importHarmonicaSamplePack')"
          @change="importFile"
        />
        <button class="mini" :disabled="locked || !bank" @click="download">
          <Download :size="15" />{{ tr('captureStudio.exportPack') }}
        </button>
        <button class="mini danger" v-if="bank" :disabled="locked" @click="confirm = 'bank'">
          <Trash2 :size="15" />{{ tr('captureStudio.deleteLibrary') }}
        </button>
      </div>
      <small>{{ tr('captureStudio.importsCreateASeparateCopySample') }}</small>
    </div>
    <div v-if="confirm" class="confirm row" role="alert">
      {{
        tr('captureStudio.delete', {
          v0:
            confirm === 'bank'
              ? '「' + bank?.name + tr('captureStudio.andAllItsRecordings')
              : tr('captureStudio.theCurrentFingeringS') +
                uiLabel(levels[layer]) +
                tr('common.recording'),
        })
      }}
      <div class="tools">
        <button @click="confirm = undefined">{{ tr('common.cancel') }}</button
        ><button class="danger" :disabled="locked" @click="remove">
          {{ tr('captureStudio.confirmDeletion') }}
        </button>
      </div>
    </div>
    <p class="input-hint" v-if="batchWarning">
      {{ tr('captureStudio.confirmOrCancelInBatchRecording', { v0: batchWarning }) }}
    </p>
    <div class="routing" :class="{ native: desktop }">
      <select
        v-if="desktop"
        v-model="native"
        :aria-label="tr('captureStudio.inputPath')"
        :disabled="locked"
      >
        <option :value="false">{{ tr('captureStudio.compatibleInput') }}</option>
        <option :value="true">{{ tr('captureStudio.coreAudioExperimental') }}</option>
      </select>
      <select :aria-label="tr('captureStudio.recordingMicrophone')" :disabled="locked" v-model="device">
        <option value="">{{ tr('captureStudio.systemDefaultInput') }}</option>
        <option v-for="d in devices" :key="d.id" :value="d.id">{{ d.name }}</option>
      </select>
      <button
        class="mini refresh"
        :aria-label="tr('captureStudio.refresh')"
        :title="tr('captureStudio.refreshInputDevices')"
        :disabled="locked"
        @click="bench.refresh"
      >
        <RefreshCw :size="15" />
      </button>
      <label
        >{{ tr('captureStudio.gain')
        }}<input
          type="range"
          :aria-label="tr('captureStudio.inputGain')"
          min="-12"
          max="18"
          v-model.number="gain"
          :disabled="locked"
        /><b>{{ gain > 0 ? '+' : '' }}{{ gain }} dB</b></label
      >
      <button class="mini" :disabled="locked" @click="record(true)">
        <AudioWaveform :size="16" />{{ tr('captureStudio.calibrateInput') }}
      </button>
      <label :title="tr('captureStudio.appliesToLiveMetersSampleCapture')"
        ><input
          type="checkbox"
          v-model="rumble"
          :disabled="locked"
          @change="
            calibration = undefined;
            gain = 0
          "
        />{{ tr('captureStudio.reduceLowFrequencyWindNoise') }}</label
      >
      <label
        ><input type="checkbox" v-model="continuous" :disabled="locked" />{{
          tr('captureStudio.recordInSequence')
        }}</label
      >
    </div>
    <p v-if="deviceError" class="input-hint danger">{{ deviceError }}</p>
    <p v-if="calibration" class="input-hint" :class="{ danger: calibration.error }">
      {{
        tr('captureStudio.calibrationNoiseFloorDbfsPeakDbfs', {
          v0: calibration.noise,
          v1: calibration.peak,
          v2: calibration.contrast,
          v3:
            calibration.error ||
            tr('captureStudio.suggestedGainOf') +
              calibration.gain +
              tr('captureStudio.dbAppliedAdjustAsNeeded'),
        })
      }}
    </p>
    <p class="input-hint" v-if="continuous">
      {{
        tr('captureStudio.sequentialModeSavingEachSampleStarts', {
          v0: batchNext
            ? tr('captureStudio.nextSlot') + reedText(position(batchNext.i))
            : tr('captureStudio.lastSlotInThisDynamicLevel'),
        })
      }}
    </p>
    <section class="desk panel">
      <div class="console">
        <div class="row">
          <span class="eyebrow"
            ><AudioWaveform :size="17" />{{ tr('captureStudio.keyOfC12HoleChromatic') }}</span
          ><span class="badge"
            >{{ uiLabel(levels[layer]) }} ·
            {{ current ? tr('captureStudio.recorded') : tr('captureStudio.pending') }}</span
          >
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
            status ||
            (report?.take
              ? tr('captureStudio.currentTakeUnsaved')
              : current
                ? tr('captureStudio.savedSample')
                : tr('captureStudio.readyToRecord'))
          }}</span>
          <span v-if="recording"
            >{{ meter?.peak ?? Math.round(20 * Math.log10(Math.max(0.00001, peak))) }} dBFS</span
          >
          <span v-else-if="take">{{
            tr('captureStudio.hzS', {
              v0: take.hz.toFixed(1),
              v1: (take.pcm.length / take.rate).toFixed(2),
            })
          }}</span>
        </div>
        <div v-if="recording && meter" class="bands">
          <div class="row">
            <b>{{ livePitch }}</b
            ><span>{{
              meter.noise === null
                ? tr('captureStudio.measuring')
                : tr('captureStudio.noiseFloor') + meter.noise + ' dBFS'
            }}</span>
          </div>
          <svg viewBox="0 0 400 52" role="img" :aria-label="tr('captureStudio.liveSpectrumFrom0To8')">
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
            <Volume2 :size="15" />{{ tr('captureStudio.builtInReference') }}
          </button>
          <button class="mini" v-if="take" :disabled="locked" v-reference="() => audition(take)">
            <Volume2 :size="15" />{{
              report?.take ? tr('captureStudio.playRecording') : tr('captureStudio.playSavedSample')
            }}
          </button>
        </div>
        <div v-if="report && !recording && (!draft || draft.noise)" class="stats">
          <span>{{ tr('captureStudio.pitchError') }} <b>{{ report.cents ?? '—' }} ¢</b></span
          ><span>{{ tr('captureStudio.variation') }} <b>{{ report.spread ?? '—' }} ¢</b></span>
          <span>{{ tr('captureStudio.noiseFloor2') }} <b>{{ report.noise }} dBFS</b></span>
          <span>{{ tr('captureStudio.peak') }} <b>{{ report.peak }} dBFS</b></span>
          <span class="contrast" v-if="report.seconds > 0">{{
            tr('captureStudio.stableSegmentS', { v0: report.seconds.toFixed(2) })
          }}</span>
          <span class="contrast" v-if="report.contrast !== undefined"
            >{{ tr('captureStudio.stableSegmentAboveNoiseFloor') }} <b>{{ report.contrast }} dB</b>
            {{ tr('captureStudio.requiresDb', { v0: minContrast }) }}</span
          >
        </div>
        <div v-else-if="recording" class="guide" :class="{ ready: seconds >= quiet }">
          <strong role="status">{{
            seconds >= quiet
              ? readyCaption
              : seconds
                ? tr('captureStudio.stayQuietFirst')
                : tr('captureStudio.connectingMicrophone2')
          }}</strong>
          <p>
            {{
              seconds >= quiet
                ? liveHint
                : seconds
                  ? tr('captureStudio.waitForTheGreenCueBefore')
                  : deviceName || tr('captureStudio.allowMicrophoneAccess')
            }}
          </p>
        </div>
        <p v-else-if="draft && !draft.noise">
          {{ tr('captureStudio.editingASavedSampleTheOriginal') }}
        </p>
        <p v-else>{{ tr('captureStudio.stayQuietUntilYouSeeIn', { v0: cue }) }}</p>
        <p
          v-if="!recording && !error && !alternative && report && (!draft || draft.noise)"
          :class="{ danger: report.error }"
          role="status"
        >
          {{
            report.error ||
            ((report.contrast ?? 0) < 18
              ? tr('captureStudio.checkPassedListenForPossibleBackground')
              : tr('captureStudio.checkPassedListenBackAndSave'))
          }}
        </p>
        <div v-if="alternative && !recording" class="recheck">
          <p>
            {{
              tr('captureStudio.theFilteredTakePassedTheStable', { v0: alternative.result.contrast })
            }}
          </p>
          <button
            class="link"
            :disabled="locked"
            @click="
              bench.useAlternative();
              error = '';
              message = tr('captureStudio.takeAddedListenBackBeforeSaving');
              audition(report?.take)
            "
          >
            {{ tr('captureStudio.playFilteredTake') }}
          </button>
          <button class="link" :disabled="locked" @click="alternative = undefined">
            {{ tr('captureStudio.skipFilteredTake') }}
          </button>
        </div>
        <small v-if="recording && meter">{{
          tr('captureStudio.khzEstimatedSnrDb', {
            v0: deviceName,
            v1: meter.rate / 1000,
            v2: meter.snr ?? '—',
          })
        }}</small>
        <div class="tools">
          <button
            v-if="!recording && current && report?.take && (current.variations?.length ?? 0) < 3"
            :disabled="busy"
            class="rec"
            @click="appendSelected"
          >
            {{ tr('captureStudio.addAlternate') }}
          </button>
          <button v-if="recording" class="rec stop" @click="cancel">
            <Square :size="15" />{{ tr('captureStudio.cancelRecording') }}
          </button>
          <template v-else>
            <button
              class="rec"
              :disabled="locked || reading || !!alternative || attempts.length >= 4"
              @click="record(false)"
            >
              <VoiceMic :size="16" />{{
                report || current ? tr('captureStudio.recordAgain') : tr('captureStudio.startRecording')
              }}
            </button>
            <button class="rec save" v-if="report?.take" :disabled="busy" @click="save">
              <Save :size="16" />
              {{
                continuous && batchNext
                  ? current
                    ? tr('captureStudio.replaceAndContinue')
                    : tr('captureStudio.saveAndContinue')
                  : current
                    ? tr('captureStudio.replaceSavedSample')
                    : tr('captureStudio.saveSample')
              }}
            </button>
            <button
              v-else-if="next"
              class="mini next"
              :title="reedText(position(next.i)) + ' · ' + label(next.m)"
              :disabled="locked"
              @click="choose(next.i)"
            >
              {{ tr('captureStudio.nextMissingNote') }}<ArrowRight :size="15" />
            </button>
          </template>
        </div>
      </div>
    </section>
    <div v-if="current && !recording" class="tools panel rotation">
      <strong>{{
        tr('captureStudio.roundRobin4', { v0: 1 + (current.variations?.length ?? 0) })
      }}</strong>
      <button
        v-for="(t, i) in [current, ...(current.variations ?? [])]"
        :key="i"
        class="mini"
        :disabled="locked"
        @click="audition(t)"
      >
        {{ tr('captureStudio.previewTake', { v0: i + 1 }) }}
      </button>
    </div>
    <section v-if="draft && !recording" class="panel candidates">
      <div class="tools">
        <b>{{ tr('captureStudio.compareTakes') }}</b>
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
          {{ tr('captureStudio.playOriginal') }}
        </button>
        <button class="mini" :aria-expanded="editor" :disabled="locked" @click="editor = !editor">
          {{ tr('captureStudio.editAndDenoise') }}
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
          {{ tr('captureStudio.removeTake') }}
        </button>
      </div>
      <p v-if="attempts.length === 4" class="input-hint">
        {{ tr('captureStudio.youHave4TakesRemoveOne') }}
      </p>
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
          ? tr('captureStudio.onlyTheCurrentTakeWillBe')
          : tr('captureStudio.onlyConfirmedSamplesAreSavedRaw'))
      }}</span>
      <button v-if="report && !locked" @click="reset">
        {{
          attempts.length > 1
            ? tr('captureStudio.discardAll')
            : report.take
              ? tr('captureStudio.discardTake')
              : tr('captureStudio.clearResults')
        }}
      </button>
      <button v-if="current && !report && !locked" class="link" @click="bench.useSaved(current)">
        {{ tr('captureStudio.editSample') }}
      </button>
      <button v-if="current && !report && !locked" class="danger" @click="confirm = 'note'">
        {{ tr('captureStudio.removeSample') }}
      </button>
    </div>
    <section class="panel map">
      <div class="row">
        <h2>
          <ChartNoAxesColumn :size="18" />
          {{ tr('captureStudio.dynamicsProgress', { v0: uiLabel(levels[layer]) }) }}
          <small
            >{{ count }} / 48 ·
            {{
              count === 48
                ? tr('captureStudio.levelComplete')
                : tr('captureStudio.stillNeed') + (48 - count) + tr('captureStudio.slots2')
            }}</small
          >
        </h2>
        <div class="levels" role="group" :aria-label="tr('captureStudio.recordingDynamics')">
          <button
            v-for="(title, k) in levels"
            :key="k"
            :aria-pressed="layer === k"
            :disabled="locked"
            @click="switchLayer(k)"
          >
            {{ uiLabel(title) }}
          </button>
        </div>
      </div>
      <div class="matrix">
        <span>{{ tr('captureStudio.hole') }}</span
        ><span v-for="hole in holes" :key="hole">{{ hole }}</span>
        <template v-for="(row, j) in rows" :key="j">
          <b :class="{ draw: position(j * 12).draw }">{{ row }}</b>
          <button
            v-for="c in cells.slice(j * 12, j * 12 + 12)"
            :key="c.i"
            :class="{ filled: c.filled, priority: !c.filled && c.priority }"
            :disabled="locked"
            :aria-pressed="action === c.i"
            :aria-label="
              reedText(position(c.i)) +
              ' ' +
              label(c.m) +
              (c.filled ? tr('captureStudio.recorded2') : tr('captureStudio.pending2'))
            "
            @click="choose(c.i)"
          >
            {{ label(c.m) }}
          </button>
        </template>
      </div>
      <div class="row legend">
        <span><i />{{ tr('captureStudio.recordThisFirstTheBuiltIn') }}</span
        ><span :title="tr('captureStudio.eachLevelHas12HolesEach')">{{
          tr('captureStudio.allThreeLevels144Slots', { v0: bank?.slots.length ?? 0 })
        }}</span>
      </div>
    </section>
    <p class="foot">
      {{ tr('captureStudio.recordEachAlternateFingeringSeparatelyMissing') }}
      <span v-if="top !== topD" class="danger">{{
        tr('captureStudio.theLastHoleDiffersFromPreferences')
      }}</span>
      <span v-else>{{ tr('captureStudio.pressEscToCancelRecording') }}</span>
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
