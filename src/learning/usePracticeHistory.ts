import { tr } from '../i18n'
import { computed, reactive, ref, shallowRef, watch, type Ref } from 'vue'
import {
  getItem,
  listPracticeReviews,
  put,
  removePracticeReviews,
  removeScoreWithReviews,
} from './shelf'
import { scoreVersion, validPracticeReview, type PracticeReview } from './practiceReview'
import type { Sheet } from './scoreFiles'
import type { usePracticeRecording } from './usePracticeRecording'

export type CompletedReview = Omit<PracticeReview, 'kind' | 'id' | 'time' | 'version' | 'tape'>
export type ReviewBook = ReturnType<typeof usePracticeHistory>

// A recording and a score have independent save buttons. Only their shared take
// ID can link them. In particular the next result may be at a higher ramp speed.
export function usePracticeHistory(
  sheet: Ref<Sheet | undefined>,
  canStore: Ref<boolean>,
  take: ReturnType<typeof usePracticeRecording>,
) {
  const saved = shallowRef<PracticeReview[]>([])
  const latest = shallowRef<Omit<PracticeReview, 'version'>>()
  const version = ref('')
  const live = computed<PracticeReview | undefined>(() =>
    latest.value && version.value ? { ...latest.value, version: version.value } : undefined,
  )
  const recorded = computed(
    () => !!latest.value && saved.value.some((row) => row.id === latest.value?.id),
  )
  const enabled = ref(false)
  const error = ref('')
  const pending = ref(0)
  const busy = computed(() => pending.value > 0)
  const optIn = (id: string) => 'studio.score.reviews.auto.' + id
  let epoch = 0
  let chain = Promise.resolve()
  let loaded = false

  function forget() {
    latest.value = undefined
  }
  watch(
    [() => sheet.value?.id, () => sheet.value?.steps],
    () => {
      epoch++
      forget()
      saved.value = []
      version.value = ''
      loaded = false
      enabled.value = false
      error.value = ''
      try {
        if (sheet.value) enabled.value = localStorage.getItem(optIn(sheet.value.id)) === 'yes'
      } catch {
        error.value = tr('usePracticeHistory.canTReadTheAutoSave')
      }
    },
    { immediate: true },
  )

  // Serialise both orders of saving and deletion. An outstanding write belongs
  // to the score on which it started, even after navigation or a revision.
  function run(task: (s: Sheet, active: () => boolean) => Promise<void>, message: string) {
    const s = sheet.value,
      token = epoch
    if (!s) return Promise.resolve(false)
    pending.value++
    const active = () => token === epoch
    const job = chain.then(async () => {
      if (active()) error.value = ''
      try {
        await task(s, active)
        return true
      } catch {
        if (active()) error.value = message
        return false
      } finally {
        pending.value--
      }
    })
    chain = job.then(() => {})
    return job
  }
  function open() {
    if (loaded) return
    return run(async (s, active) => {
      if (!active() || loaded) return
      const [digest, rows] = await Promise.all([scoreVersion(s), listPracticeReviews(s.id)])
      if (!active()) return
      version.value = digest
      saved.value = rows
      loaded = true
    }, tr('usePracticeHistory.couldnTLoadTheHistoryReopen'))
  }
  function setAutomatic(id: string, value: boolean) {
    try {
      const key = optIn(id)
      if (value) localStorage.setItem(key, 'yes')
      else localStorage.removeItem(key)
      if (sheet.value?.id === id) {
        enabled.value = value
        error.value = ''
      }
    } catch {
      if (sheet.value?.id === id) error.value = tr('usePracticeHistory.canTChangeAutoSaveCheck')
    }
  }
  function toggle(value: boolean) {
    if (sheet.value && (!value || canStore.value)) setAutomatic(sheet.value.id, value)
  }
  function save() {
    const row = latest.value
    if (!row || recorded.value || !canStore.value) return
    return run(async (s, active) => {
      const digest = (active() && version.value) || (await scoreVersion(s))
      const data = { ...row, version: digest }
      if (!validPracticeReview(data)) throw Error()
      await put(data)
      if (!active()) return
      version.value = digest
      saved.value = [data, ...saved.value.filter((x) => x.id !== row.id)]
    }, tr('usePracticeHistory.couldnTSaveTheResultCheck'))
  }
  function finish(result: CompletedReview) {
    if (result.sheet !== sheet.value?.id) return
    const id = crypto.randomUUID()
    take.linkReview(id)
    latest.value = { ...result, id, time: Date.now(), kind: 'practiceReview' }
    if (enabled.value && canStore.value) void save()
  }

  watch(
    () => take.state.tapeId,
    (tape) => {
      const id = take.state.reviewId
      if (!tape || !id) return
      if (latest.value?.id === id) latest.value = { ...latest.value, tape }
      void run(async (s, active) => {
        const data = await getItem<PracticeReview>(id)
        if (!validPracticeReview(data) || data.sheet !== s.id) return
        const linked = { ...data, tape }
        await put(linked)
        if (active()) saved.value = saved.value.map((x) => (x.id === id ? linked : x))
      }, tr('usePracticeHistory.recordingSavedButCouldnTLink'))
    },
    { flush: 'sync' },
  )

  function erase(id?: string) {
    return run(async (s, active) => {
      await removePracticeReviews(s.id, id)
      if (!id) setAutomatic(s.id, false)
      if (!active()) return
      if (recorded.value && (!id || id === latest.value?.id)) forget()
      saved.value = id ? saved.value.filter((r) => r.id !== id) : []
    }, tr('usePracticeHistory.deleteFailedYourOriginalResultIs'))
  }
  async function eraseLibrarySheet(target: Sheet) {
    if (target.id === sheet.value?.id) return eraseSheet(target)
    await removeScoreWithReviews(target.id, target)
    setAutomatic(target.id, false)
    return true
  }
  function eraseSheet(expected?: Sheet) {
    return run(async (s, active) => {
      await removeScoreWithReviews(s.id, expected)
      setAutomatic(s.id, false)
      if (active()) {
        saved.value = []
        forget()
      }
    }, tr('usePracticeHistory.couldnTRemoveTheScoreAnd'))
  }
  return reactive({
    saved,
    latest,
    version,
    live,
    recorded,
    enabled,
    canStore,
    error,
    busy,
    open,
    finish,
    forget,
    save,
    toggle,
    erase,
    eraseSheet,
    eraseLibrarySheet,
  })
}
