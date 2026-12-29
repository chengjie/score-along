import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import english from '../language-packs/en.json'
import traditional from '../language-packs/zh-Hant.json'
import { defaultPack, countMessages, readPack, validatePack, type LanguagePack } from '../src/i18n/pack'
import {
  installLanguage,
  languages,
  loadLanguages,
  locale,
  removeLanguage,
  storageKey,
  switchLanguage,
  tr,
  uiLabel,
} from '../src/i18n'
import { catalog, edition, scoreTitle } from '../src/learning/repertoire'
import { beatLabel } from '../src/learning/editor'
import { gradingMode } from '../src/learning/scoreModes'

const sample = {
  locale: 'fr',
  name: 'Français',
  schemaVersion: 1,
  version: '1.0.0',
  messages: { navigation: { library: 'Partitions' } },
}
function keys(pack: LanguagePack) {
  return Object.entries(pack.messages)
    .flatMap(([group, dictionary]) => Object.keys(dictionary).map((k) => group + '.' + k))
    .sort()
}
let disk = new Map<string, string>()
beforeEach(() => {
  disk = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
  })
  loadLanguages()
})
afterEach(() => {
  disk.clear()
  loadLanguages()
  vi.unstubAllGlobals()
})

it('ships three complete, valid dictionaries with matching placeholders', async () => {
  for (const pack of [defaultPack, english, traditional]) {
    const json = JSON.stringify(pack)
    const file = new File([json], pack.locale + '.json')
    const checked = await readPack(file)
    expect(checked).toEqual(pack)
    expect(keys(checked)).toEqual(keys(defaultPack))
  }
  expect(/\p{Script=Han}/u.test(JSON.stringify(english.messages))).toBe(false)
  expect(countMessages(defaultPack)).toBeGreaterThan(3000)
})

it('offers all three languages offline without copying their dictionaries to storage', () => {
  expect(languages.value.map((p) => p.locale)).toEqual(['zh-Hans', 'zh-Hant', 'en'])
  expect(locale.value).toBe('zh-Hans')
  expect(disk.size).toBe(0)
  for (const pack of [english, traditional, defaultPack]) {
    switchLanguage(pack.locale)
    expect(tr('navigation.library')).toBe(pack.messages.navigation.library)
    expect(JSON.parse(disk.get(storageKey)!)).toEqual({ active: pack.locale, packs: [] })
    loadLanguages()
    removeLanguage(pack.locale)
    expect(locale.value).toBe(pack.locale)
    expect(tr('navigation.settings')).toBe(pack.messages.navigation.settings)
  }
})

it('retains previously imported overrides and falls back to each matching built-in dictionary', () => {
  const overrides = [english, traditional, defaultPack].map(({ locale, name }) => ({
    ...sample,
    locale,
    name,
    messages: { navigation: { library: 'Custom ' + locale } },
  }))
  disk.set(storageKey, JSON.stringify({ active: 'en', packs: overrides }))
  loadLanguages()
  expect(locale.value).toBe('en')
  for (const pack of [english, traditional, defaultPack]) {
    switchLanguage(pack.locale)
    expect(languages.value).toHaveLength(3)
    expect(tr('navigation.library')).toBe('Custom ' + pack.locale)
    expect(tr('navigation.settings')).toBe(pack.messages.navigation.settings)
    removeLanguage(pack.locale)
    expect(locale.value).toBe(pack.locale)
    expect(tr('navigation.library')).toBe(pack.messages.navigation.library)
    loadLanguages()
    expect(tr('navigation.library')).toBe(pack.messages.navigation.library)
  }
  expect(JSON.parse(disk.get(storageKey)!).packs).toEqual([])
})

it('resolves each static translation key in the shipped application', () => {
  const known = new Set(keys(defaultPack))
  const missing = []
  for (const name of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.(ts|vue)$/.test(name) || name.endsWith('.test.ts')) continue
    const code = readFileSync(join('src', name), 'utf8')
    for (const match of code.matchAll(/\btr\(\s*['"]([a-zA-Z]+\.\w+)['"]\s*[,)]/g)) {
      if (!known.has(match[1])) missing.push({ name, key: match[1] })
    }
  }
  expect(missing).toEqual([])
})

it('falls back by key, replaces a pack without merging old keys and survives restarts', () => {
  installLanguage(sample)
  expect(tr('navigation.library')).toBe('Partitions')
  expect(tr('navigation.practice')).toBe('演奏练习')
  installLanguage({ ...sample, messages: { navigation: { practice: 'Pratique' } } })
  expect(tr('navigation.library')).toBe('我的曲谱')
  expect(tr('navigation.practice')).toBe('Pratique')
  switchLanguage('en')
  switchLanguage('fr')
  loadLanguages()
  expect(locale.value).toBe('fr')
  expect(languages.value).toHaveLength(4)
  removeLanguage('fr')
  expect(locale.value).toBe('zh-Hans')
  expect(languages.value.map((p) => p.locale)).toEqual(['zh-Hans', 'zh-Hant', 'en'])
  expect([...disk.keys()]).toEqual([storageKey])
})

it('keeps text literal and does not reinterpret interpolated user input', () => {
  installLanguage(
    validatePack({
      ...sample,
      messages: {
        navigation: { library: '@:navigation.practice | $&' },
        staffView: { barNumber: 'Mesure {bar}' },
      },
    }),
  )
  expect(tr('navigation.library')).toBe('@:navigation.practice | $&')
  expect(tr('staffView.barNumber', { bar: '{bar}<x>$&' })).toBe('Mesure {bar}<x>$&')
})

it('rejects invalid, unsafe or mismatched data before changing an installed pack', async () => {
  switchLanguage('zh-Hant')
  for (const invalid of [
    null,
    [],
    {},
    { ...sample, schemaVersion: 2 },
    { ...sample, locale: '__proto__' },
    { ...sample, version: '1' },
    { ...sample, messages: { navigation: { library: '' } } },
    { ...sample, messages: { unknown: { a: 'Test' } } },
    { ...sample, messages: { navigation: { library: '<b>Test</b>' } } },
    { ...sample, messages: { navigation: { library: { type: 0 } } } },
    { ...sample, messages: { staffView: { barNumber: '{other}' } } },
    { ...sample, messages: JSON.parse('{"__proto__":{"polluted":"true"}}') },
    { ...sample, messages: { navigation: { constructor: 'Bad' } } },
  ])
    expect(() => validatePack(invalid)).toThrow()
  for (const file of [
    new File(['{}'], 'pack.js'),
    new File([new Uint8Array(2097153)], 'big.json'),
    new File(['{'], 'bad.json'),
  ])
    await expect(readPack(file)).rejects.toThrow()
  const previous = disk.get(storageKey)
  localStorage.setItem = () => {
    throw Error('quota')
  }
  expect(() => installLanguage(english)).toThrow('quota')
  expect(disk.get(storageKey)).toBe(previous)
  expect(locale.value).toBe('zh-Hant')
  expect(tr('navigation.library')).toBe('我的曲譜')
})

it('preserves scores, personal titles and saved grade values when language changes', () => {
  const sheet = edition(catalog[0])
  const before = JSON.stringify(sheet)
  switchLanguage('en')
  expect(uiLabel('偏高')).toMatch(/sharp/i)
  expect(scoreTitle(sheet)).not.toMatch(/\p{Script=Han}/u)
  expect(scoreTitle({ ...sheet, name: '我的曲谱' })).toBe('我的曲谱')
  expect(scoreTitle({ ...sheet, id: 'mine' })).toBe(sheet.name)
  expect(gradingMode('beat')).toBe('标准跟谱')
  expect(JSON.stringify(sheet)).toBe(before)
})

it('keeps fractional beat buttons and one-beat scan options grammatical', () => {
  switchLanguage('en')
  expect(['¼', '½', 1, 2].map(beatLabel)).toEqual(['¼ beat', '½ beat', '1 beat', '2 beats'])
  switchLanguage('zh-Hant')
  expect(beatLabel('½')).toBe('½ 拍')
  switchLanguage('zh-Hans')
  expect(beatLabel(1)).toBe('1 拍')
})

it('ignores damaged storage and can always return to the built-in language', () => {
  disk.set(storageKey, JSON.stringify({ active: 'en', packs: [{ broken: true }, traditional] }))
  loadLanguages()
  expect(locale.value).toBe('en')
  expect(tr('navigation.library')).toBe('My Scores')
  expect(languages.value).toHaveLength(3)
  for (const corrupt of ['{', JSON.stringify({ active: 'missing', packs: [] })]) {
    disk.set(storageKey, corrupt)
    loadLanguages()
    expect(locale.value).toBe('zh-Hans')
    expect(languages.value.map((p) => p.locale)).toEqual(['zh-Hans', 'zh-Hant', 'en'])
  }
})
