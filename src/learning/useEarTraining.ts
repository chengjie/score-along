import { tr } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { createEarPlayback } from './earPlayback'
import type { EarReview } from './earReview'
import { earStats } from './earStats'
import {
  earConfig,
  earDrill,
  earLabel,
  earNotes,
  earRound,
  validEarConfig,
  type EarAnswer,
  type EarConfig,
  type EarMode,
  type EarQuestion,
} from './earTraining'
import { listEarReviews, put } from './shelf'

type Source = EarReview['source']
type View = Source | 'history'
type Round = {
  review: EarReview
  questions: EarQuestion[]
  index: number
  ready: boolean
}
const preference = 'studio.ear.v1'
function initial(): { config: EarConfig; tone: EarReview['tone'] } {
  try {
    const pref = JSON.parse(localStorage.getItem(preference) ?? 'null')
    if (validEarConfig(pref?.config) && (pref.tone === 'piano' || pref.tone === 'harmonica'))
      return { config: pref.config, tone: pref.tone }
  } catch {
    /* Practice can run without preferences. */
  }
  return { config: earConfig('degree'), tone: 'piano' }
}

export function useEarTraining(a4: number) {
  const saved = initial()
  const config = ref(saved.config)
  const tone = ref<EarReview['tone']>(saved.tone)
  const view = ref<View>('free')
  const rounds = ref<Partial<Record<Source, Round>>>({})
  const round = computed(() => (view.value === 'history' ? undefined : rounds.value[view.value]))
  const question = computed(() => round.value?.questions[round.value.index])
  const answer = computed(() => round.value?.review.answers[round.value.index])
  const reviews = shallowRef<EarReview[]>([])
  const stats = computed(() => earStats(reviews.value, config.value))
  const loading = ref(true)
  const loadError = ref(false)
  const pending = shallowRef(new Map<string, EarReview>())
  const playback = createEarPlayback()
  const playing = ref<'demo' | 'ask' | 'compare' | 'slow'>()
  const playingLabel = ref('')
  const error = ref('')
  let token = 0

  function stop() {
    token++
    playback.stop()
    playing.value = undefined
    playingLabel.value = ''
    error.value = ''
  }
  onBeforeUnmount(() => {
    stop()
    playback.dispose()
  })

  function begin(source: Source, pair?: number[]) {
    stop()
    const c = {
      ...config.value,
      choices: pair ? [...pair].sort((a, b) => a - b) : [...config.value.choices],
    }
    const review: EarReview = {
      id: crypto.randomUUID(),
      kind: 'earReview',
      version: 1,
      time: Date.now(),
      source,
      tone: tone.value,
      a4,
      config: c,
      answers: [],
    }
    const questions =
      source === 'weak' ? earDrill(c) : earRound(c, source === 'daily' ? stats.value : undefined)
    rounds.value[source] = { review, questions, index: 0, ready: false }
    view.value = source
  }
  function open(tab: View) {
    stop()
    view.value = tab
    if (tab === 'weak') delete rounds.value.weak
    if ((tab === 'daily' || tab === 'free') && !rounds.value[tab]) begin(tab)
  }
  function apply(c: EarConfig, sound = tone.value) {
    if (!validEarConfig(c)) return
    config.value = c
    tone.value = sound
    try {
      localStorage.setItem(preference, JSON.stringify({ config: c, tone: sound }))
    } catch {
      /* Optional. */
    }
    rounds.value = {}
    open(view.value)
  }
  function change(mode: EarMode, level = 0) {
    const c = earConfig(mode, level)
    if (mode === 'degree' && level < 5 && config.value.mode === 'degree') c.tonic = config.value.tonic
    c.octave = config.value.octave
    apply(c)
  }

  // Keep an immutable snapshot for each answer. Quick back-to-back commits
  // share a round ID, so an older write must never replace a later one.
  let queue = Promise.resolve()
  function persist(row: EarReview) {
    queue = queue.then(async () => {
      try {
        await put(row)
        if (pending.value.has(row.id)) {
          const next = new Map(pending.value)
          next.delete(row.id)
          pending.value = next
        }
      } catch {
        pending.value = new Map(pending.value).set(row.id, row)
      }
    })
  }
  async function load() {
    loading.value = true
    await queue
    try {
      const rows = await listEarReviews()
      reviews.value = [...pending.value.values(), ...rows.filter((r) => !pending.value.has(r.id))].sort(
        (a, b) => b.time - a.time,
      )
      loadError.value = false
    } catch {
      loadError.value = true
    } finally {
      loading.value = false
    }
  }
  function retry() {
    for (const row of pending.value.values()) persist(reviews.value.find((r) => r.id === row.id) ?? row)
    if (loadError.value) void load()
  }
  onMounted(async () => {
    await load()
    open('free')
  })

  async function play(kind: NonNullable<typeof playing.value>, groups: number[][], labels: string[]) {
    stop()
    const current = token
    playing.value = kind
    playingLabel.value = labels[0]
    try {
      const ended = await playback.play(
        groups,
        tone.value,
        a4,
        (i) => {
          playingLabel.value = labels[i]
        },
        kind === 'slow',
      )
      if (ended && token === current && kind === 'ask' && round.value) round.value.ready = true
    } catch {
      if (token === current) error.value = tr('useEarTraining.playbackFailedCheckYourAudioOutput')
    } finally {
      if (token === current) {
        playing.value = undefined
        playingLabel.value = ''
      }
    }
  }
  function ask() {
    if (playing.value && playing.value !== 'demo') return stop()
    const q = question.value
    if (q) void play('ask', [earNotes(config.value, q.root, q.answer)], [tr('useEarTraining.playing')])
  }
  function compare(a: EarAnswer) {
    const c = config.value
    const result = earNotes(c, a.root, a.answer)
    if (a.choice === a.answer) void play('slow', [result], [tr('earTraining.replaySlowly')])
    else
      void play(
        'compare',
        [earNotes(c, a.root, a.choice), result],
        [
          tr('useEarTraining.yourChoice') + earLabel(c, a.choice),
          tr('useEarTraining.correctAnswer') + earLabel(c, a.answer),
        ],
      )
  }
  function select(value: number) {
    const state = round.value,
      q = question.value
    if (
      !state ||
      !q ||
      answer.value ||
      playing.value === 'ask' ||
      !state.review.config.choices.includes(value)
    )
      return
    if (!state.ready) {
      void play(
        'demo',
        [earNotes(config.value, q.root, value)],
        [tr('useEarTraining.testNote') + earLabel(config.value, value)],
      )
      return
    }
    stop()
    const row = {
      ...state.review,
      time: Date.now(),
      answers: [...state.review.answers, { ...q, choice: value }],
    }
    state.review = row
    reviews.value = [row, ...reviews.value.filter((r) => r.id !== row.id)]
    persist(row)
  }
  function next() {
    if (!round.value || !answer.value) return
    stop()
    round.value.ready = false
    round.value.index++
    if (question.value) ask()
  }
  return {
    config,
    tone,
    view,
    round,
    question,
    answer,
    reviews,
    stats,
    loadError,
    loading,
    pending,
    retry,
    begin,
    apply,
    change,
    open,
    playing,
    playingLabel,
    error,
    stop,
    select,
    ask,
    compare,
    next,
  }
}
