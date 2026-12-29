import { tr } from '../i18n'
import { ref, shallowRef, computed, watch, onBeforeUnmount, onMounted } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { capture, type Progress } from './record'
import { nativeCapture } from './native'
import { retryFiltered } from './rumble'
import { Monitor, calibrate, applyGain, type Meter } from './monitor'
import { analyze, quiet, type Report, type Take } from './process'
import { bounds, editable, edit, clean, type Source, type Cut } from './editor'

type Candidate = {
  id: number
  report: Report
  original: Take
  source: Source
  cut: Cut
  noise?: Float32Array
  filtered?: Source
  denoise: boolean
  take: Take
}
export function useWorkbench() {
  const native = ref(false),
    device = ref(''),
    devices = ref<{ id: string; name: string }[]>([])
  const gain = ref(0),
    calibration = shallowRef<ReturnType<typeof calibrate>>(),
    calibrating = ref(false)
  const rumble = ref(false),
    continuous = ref(false),
    meter = shallowRef<Meter>(),
    deviceError = ref('')
  const attempts = shallowRef<Candidate[]>([]),
    choice = ref(0),
    editor = ref(false)
  const draft = computed(() => attempts.value[choice.value])
  const report = shallowRef<Report>()
  const alternative = shallowRef<ReturnType<typeof retryFiltered>>()
  let ticket = 0,
    counter = 0
  function clear() {
    attempts.value = []
    editor.value = false
    choice.value = counter = 0
    report.value = meter.value = undefined
    alternative.value = undefined
  }
  function clearMeter() {
    calibration.value = meter.value = undefined
    gain.value = 0
  }
  async function refresh() {
    const id = ++ticket
    try {
      const list = native.value
        ? (await invoke<[number, string][]>('capture_devices')).map(([id, name]) => ({
            id: String(id),
            name,
          }))
        : ((await navigator.mediaDevices?.enumerateDevices?.()) ?? [])
            .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
            .map((d, i) => ({ id: d.deviceId, name: d.label || tr('inputDevice.input') + (i + 1) }))
      if (id !== ticket) return
      devices.value = list
      deviceError.value =
        device.value && !list.some((d) => d.id === device.value)
          ? tr('workbench.selectedInputDisconnectedSelectItAgain')
          : ''
    } catch {
      if (id === ticket) deviceError.value = tr('workbench.couldnTListInputsUseThe')
    }
  }
  watch(native, () => {
    devices.value = []
    device.value = ''
    clearMeter()
    void refresh()
  })
  watch(device, () => {
    deviceError.value = ''
    clearMeter()
  })
  onMounted(() => {
    void refresh()
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh)
  })
  onBeforeUnmount(() => {
    ticket++
    navigator.mediaDevices?.removeEventListener?.('devicechange', refresh)
  })
  function select(i: number) {
    const a = attempts.value[i]
    choice.value = i
    report.value = { ...a.report, take: a.take }
  }
  function add(take: Take, result: Report, source: Source, noise?: Float32Array) {
    const item: Candidate = {
      id: ++counter,
      original: take,
      take,
      report: result,
      source,
      noise,
      denoise: false,
      cut: bounds(take),
    }
    attempts.value = [...attempts.value, item]
    select(attempts.value.length - 1)
  }
  function revise(cut: Cut, denoise: boolean) {
    const a = draft.value
    if (!a) return
    if (denoise && a.noise && !a.filtered)
      a.filtered = { ...a.source, samples: clean(a.source.samples, a.noise) }
    a.take = edit(denoise && a.filtered ? a.filtered : a.source, cut)
    a.cut = cut
    a.denoise = denoise
    attempts.value = [...attempts.value]
    select(choice.value)
  }
  function restore() {
    const a = draft.value
    if (!a) return
    a.take = a.original
    a.cut = bounds(a.take)
    a.denoise = false
    attempts.value = [...attempts.value]
    select(choice.value)
  }
  function discard() {
    attempts.value = attempts.value.filter((_, i) => i !== choice.value)
    if (attempts.value.length) select(0)
    else clear()
  }
  function useSaved(t: Take) {
    add(t, { seconds: t.pcm.length / t.rate, noise: -100, peak: 0 }, editable(t))
    editor.value = true
  }
  function accept(result: Report, data: Float32Array, rate: number) {
    if (!result.take || !result.region) return
    const { start, end } = result.region
    const source = { samples: data.slice(start, end), rate, hz: result.take.hz }
    add(
      result.take,
      result,
      source,
      data.slice(Math.round(rate * 0.1), Math.round((quiet - 0.04) * rate)),
    )
  }
  function useAlternative() {
    const alt = alternative.value
    if (!alt || attempts.value.length >= 4) return
    alternative.value = undefined
    accept(alt.result, alt.data, alt.rate)
  }
  async function run(signal: AbortSignal, progress: Progress, target: number, check: boolean) {
    const suppress = rumble.value
    const gainAtStart = check ? 0 : gain.value
    const monitor = new Monitor(
      target,
      gainAtStart,
      check,
      (m) => {
        meter.value = m
      },
      suppress,
    )
    const name =
      devices.value.find((d) => d.id === device.value)?.name ?? tr('inputDevice.systemDefault')
    const raw =
      native.value && isTauri()
        ? await nativeCapture(signal, progress, Number(device.value), name, monitor)
        : await capture(signal, progress, device.value, undefined, monitor)
    signal.throwIfAborted()
    void refresh()
    if (check) {
      if (raw.endReason) throw Error(raw.endReason + tr('workbench.recalibrate'))
      const result = calibrate(raw.data, raw.rate)
      calibration.value = result
      if (!result.error) gain.value = result.gain
    } else {
      const data = applyGain(raw.data, gainAtStart)
      const result = analyze(data, raw.rate, target)
      report.value = result
      alternative.value = undefined
      if (result.take) accept(result, data, raw.rate)
      else if (!suppress) alternative.value = retryFiltered(data, raw.rate, target)
    }
    return raw
  }
  return {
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
    refresh,
    attempts,
    choice,
    editor,
    draft,
    report,
    alternative,
    useAlternative,
    clear,
    select,
    discard,
    revise,
    restore,
    useSaved,
    run,
  }
}
