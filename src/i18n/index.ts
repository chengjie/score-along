import { createI18n } from 'vue-i18n'
import { computed, shallowRef, toDisplayString } from 'vue'
import { builtIns, defaultPack, validatePack, variable, type LanguagePack, type Messages } from './pack'

// Pack text is data. Pass functions to Vue I18n so its message language, linked
// messages, HTML and code compilation are never involved in user imports.
function messages(pack: LanguagePack) {
  const base = builtIns.get(pack.locale) ?? defaultPack
  const groups: Record<
    string,
    Record<string, (context: { named: (key: string) => unknown }) => string>
  > = {}
  for (const [group, dict] of Object.entries(base.messages)) {
    const target: (typeof groups)[string] = {}
    groups[group] = target
    for (const [key, fallback] of Object.entries(dict)) {
      const text = pack.messages[group]?.[key] ?? fallback
      target[key] = text.includes('{')
        ? (ctx) => text.replace(variable, (_, name) => toDisplayString(ctx.named(name)))
        : () => text
    }
  }
  return groups
}

const originalMessages = messages(defaultPack)
export const i18n = createI18n({
  legacy: false,
  globalInjection: false,
  locale: defaultPack.locale,
  fallbackLocale: false,
  messages: { [defaultPack.locale]: originalMessages },
})
export const locale = computed(() => i18n.global.locale.value)
export function tr(key: string, values: Record<string, unknown> = {}) {
  return i18n.global.t(key, values)
}

// Legacy labels (including review codes) and native errors are canonical values.
// Only call this for application-owned fields, never arbitrary score or lyric text.
function labelKeys(groups: Messages) {
  const keys = new Map<string, string>()
  for (const [group, dict] of Object.entries(groups)) {
    for (const [key, label] of Object.entries(dict)) {
      if (!keys.has(label) && !label.includes('{')) keys.set(label, group + '.' + key)
    }
  }
  return keys
}
const labels = labelKeys(defaultPack.messages)
export function uiLabel(value: string) {
  const key = labels.get(value)
  return key ? tr(key) : value
}

export const storageKey = 'studio.languages.v1'
type Languages = { active: string; packs: LanguagePack[] }
const defaults = (): Languages => ({ active: defaultPack.locale, packs: [] })
const state = shallowRef(defaults())
// Persist only imported packs. Overrides keep the built-in language's position.
export const languages = computed(() => {
  const available = new Map(builtIns)
  for (const pack of state.value.packs) available.set(pack.locale, pack)
  return [...available.values()]
})
function apply(next: Languages) {
  const pack =
    next.packs.find((p) => p.locale === next.active) ?? builtIns.get(next.active) ?? defaultPack
  const active = pack.locale
  const last = locale.value
  i18n.global.setLocaleMessage(active, pack === defaultPack ? originalMessages : messages(pack))
  i18n.global.locale.value = active
  if (last !== active) i18n.global.setLocaleMessage(last, {})
  state.value = { active, packs: next.packs }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = active
    document.documentElement.style.setProperty(
      '--sustain-label',
      JSON.stringify(tr('staffView.sustain')),
    )
  }
}

// Save the selection and installed dictionaries atomically. No write is made
// during startup or when a secondary window receives a storage notification.
function save(next: Languages) {
  localStorage.setItem(storageKey, JSON.stringify(next))
  apply(next)
}
export function switchLanguage(active: string) {
  if (languages.value.some((p) => p.locale === active)) save({ ...state.value, active })
}
export function installLanguage(pack: LanguagePack) {
  const packs = state.value.packs.filter((p) => p.locale !== pack.locale)
  save({ active: pack.locale, packs: [...packs, pack] })
}
export function removeLanguage(id: string) {
  if (!state.value.packs.some((pack) => pack.locale === id)) return
  save({
    active: locale.value === id && !builtIns.has(id) ? defaultPack.locale : locale.value,
    packs: state.value.packs.filter((p) => p.locale !== id),
  })
}
export function loadLanguages() {
  const next = defaults()
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || 'null')
    if (Array.isArray(raw?.packs)) {
      next.active = raw.active
      for (const item of raw.packs) {
        try {
          const pack = validatePack(item)
          if (!next.packs.some((p) => p.locale === pack.locale)) next.packs.push(pack)
        } catch {
          /* Skip a damaged dictionary without losing the others. */
        }
      }
    }
  } catch {
    /* Unavailable or corrupt storage: always start in Simplified Chinese. */
  }
  apply(next)
}
