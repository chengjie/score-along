import simplified from '../../language-packs/zh-Hans.json'
import traditional from '../../language-packs/zh-Hant.json'
import english from '../../language-packs/en.json'

export type Messages = Record<string, Record<string, string>>
export type LanguagePack = {
  schemaVersion: number
  locale: string
  name: string
  version: string
  author?: string
  messages: Messages
}
export const defaultPack: LanguagePack = simplified
export const builtIns: ReadonlyMap<string, LanguagePack> = new Map(
  [defaultPack, traditional, english].map((pack) => [pack.locale, pack]),
)
export const maxPackBytes = 2 * 1024 * 1024
export const variable = /\{([a-zA-Z]\w*)\}/g
export const countMessages = (pack: LanguagePack) =>
  Object.values(pack.messages).reduce((sum, group) => sum + Object.keys(group).length, 0)

function record(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

function plain(v: unknown, max: number): v is string {
  return (
    typeof v === 'string' &&
    v.length <= max &&
    v.trim().length > 0 &&
    !/[<>\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(v)
  )
}
function slots(s: string) {
  return (s.match(variable) ?? []).sort().join()
}

// Copy only application-owned keys. An older pack may lack messages or contain retired ones.
export function validatePack(data: unknown): LanguagePack {
  if (
    !record(data) ||
    data.schemaVersion !== 1 ||
    !record(data.messages) ||
    !plain(data.name, 48) ||
    !plain(data.version, 32) ||
    !/^\d+\.\d+\.\d+$/.test(data.version) ||
    (data.author !== undefined && !plain(data.author, 80)) ||
    typeof data.locale !== 'string' ||
    !/^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2})?$/.test(data.locale) ||
    Intl.getCanonicalLocales(data.locale)[0] !== data.locale
  )
    throw Error('invalid')
  const messages: Messages = {}
  for (const [group, dict] of Object.entries(data.messages)) {
    if (!record(dict) || !/^[a-zA-Z]\w*$/.test(group) || group === 'constructor') throw Error('invalid')
    for (const [key, value] of Object.entries(dict)) {
      if (
        !plain(value, 4096) ||
        !/^[a-zA-Z]\w*$/.test(key) ||
        key === 'constructor' ||
        /[{}]/.test(value.replace(variable, ''))
      )
        throw Error('invalid')
      if (
        !Object.hasOwn(defaultPack.messages, group) ||
        !Object.hasOwn(defaultPack.messages[group], key)
      )
        continue
      if (slots(value) !== slots(defaultPack.messages[group][key])) throw Error('slots')
      ;(messages[group] ??= {})[key] = value
    }
  }
  if (!Object.keys(messages).length) throw Error('invalid')
  return {
    schemaVersion: 1,
    locale: data.locale,
    name: data.name,
    version: data.version,
    ...(data.author ? { author: data.author } : {}),
    messages,
  }
}

export async function readPack(file: File) {
  if (!/\.json$/i.test(file.name) || !file.size || file.size > maxPackBytes) throw Error('file')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
  return validatePack(JSON.parse(text))
}
