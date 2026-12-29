import { tr } from '../i18n'
import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import type { Preferences } from './preferences'
import { snapshot } from './archive'
const magic = new TextEncoder().encode('MSVAULT1')
const enc = new TextEncoder()
type Vault = { key: CryptoKey; salt: Uint8Array<ArrayBuffer> }
export async function vault(
  password: string,
  salt = crypto.getRandomValues(new Uint8Array(16)),
  opening = false,
): Promise<Vault> {
  if (password.length < 10) throw Error(tr('vault.useAtLeast10CharactersFor'))
  const seed = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 },
    seed,
    { name: 'AES-GCM', length: 256 },
    false,
    [opening ? 'decrypt' : 'encrypt'],
  )
  return { key, salt }
}
export async function seal(source: string, { key, salt }: Vault) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const header = new Uint8Array([...magic, ...salt, ...iv])
  const payload = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header },
    key,
    enc.encode(source),
  )
  const out = new Uint8Array(header.length + payload.byteLength)
  out.set(header)
  out.set(new Uint8Array(payload), header.length)
  return out
}
// Do not serialize a CryptoKey in IndexedDB. WebKit can block the app while
// persisting it across changes to a locally signed build. Automatic backups
// keep only a public key and password-protected private JWK.
const autoMagic = enc.encode('MSVAULT2')
const rsa = { name: 'RSA-OAEP', hash: 'SHA-256' }
type Recipient = { publicKey: ArrayBuffer; protectedKey: Uint8Array<ArrayBuffer> }
export const vaultOverhead = 8192
export async function recipient(v: Vault): Promise<Recipient> {
  const pair = await crypto.subtle.generateKey(
    { ...rsa, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ['encrypt', 'decrypt'],
  )
  return {
    publicKey: await crypto.subtle.exportKey('spki', pair.publicKey),
    protectedKey: await seal(JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey)), v),
  }
}
export async function sealAuto(source: string, r: Recipient) {
  const pub = await crypto.subtle.importKey('spki', r.publicKey, rsa, false, ['encrypt'])
  const raw = crypto.getRandomValues(new Uint8Array(32))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt'])
  const wrapped = new Uint8Array(await crypto.subtle.encrypt(rsa, pub, raw))
  raw.fill(0)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const len = r.protectedKey.length
  if (len > 7500 || wrapped.length !== 384) throw Error(tr('vault.invalidKeyFormat'))
  const header = new Uint8Array([
    ...autoMagic,
    len >> 8,
    len & 255,
    ...r.protectedKey,
    ...wrapped,
    ...iv,
  ])
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: header },
    key,
    enc.encode(source),
  )
  const out = new Uint8Array(header.length + data.byteLength)
  out.set(header)
  out.set(new Uint8Array(data), header.length)
  return out
}
export async function unlock(bytes: Uint8Array<ArrayBuffer>, password: string) {
  if (!autoMagic.every((v, i) => bytes[i] === v)) return unlockDirect(bytes, password)
  const end = 10 + (bytes[8] << 8) + bytes[9]
  const at = end + 384 + 12
  if (end < 62 || end > 7510 || bytes.length < at + 16) throw Error(tr('vault.invalidFileFormat'))
  const jwk = JSON.parse(await unlockDirect(bytes.slice(10, end), password))
  const priv = await crypto.subtle.importKey('jwk', jwk, rsa, false, ['decrypt'])
  const raw = await crypto.subtle.decrypt(rsa, priv, bytes.subarray(end, end + 384))
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  new Uint8Array(raw).fill(0)
  const result = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(at - 12, at), additionalData: bytes.subarray(0, at) },
    key,
    bytes.subarray(at),
  )
  return new TextDecoder('utf-8', { fatal: true }).decode(result)
}
async function unlockDirect(bytes: Uint8Array<ArrayBuffer>, password: string) {
  if (bytes.length < 52 || !magic.every((v, i) => bytes[i] === v))
    throw Error(tr('vault.invalidFileFormat'))
  const { key } = await vault(password, bytes.slice(8, 24), true)
  return new TextDecoder('utf-8', { fatal: true }).decode(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(24, 36), additionalData: bytes.slice(0, 36) },
      key,
      bytes.subarray(36),
    ),
  )
}
// The IndexedDB name is a persistent lookup key for existing automatic backups.
function remembered(value?: Recipient | null, name = 'MusicStudio.Vault') {
  return new Promise<Recipient | undefined>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('secrets')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction('secrets', value === undefined ? 'readonly' : 'readwrite')
        const store = tx.objectStore('secrets')
        const read = store.get('auto')
        if (value === null) store.delete('auto')
        else if (value) store.put(value, 'auto')
        tx.oncomplete = () => resolve(read.result)
        tx.onabort = () => reject(tx.error)
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
  })
}
export async function verifyVault(source: string, phase: (name: string) => void) {
  const name = 'verify-' + crypto.randomUUID(),
    password = crypto.randomUUID()
  try {
    phase('deriving key')
    const v = await recipient(await vault(password))
    phase('saving automatic backup key')
    await remembered(v, name)
    phase('reading automatic backup key')
    const saved = await remembered(undefined, name)
    if (!saved || !saved.publicKey || !saved.protectedKey) throw Error('Vault key persistence')
    phase('encrypting snapshot')
    const bytes = await sealAuto(source, saved)
    phase('decrypting snapshot')
    if ((await unlock(bytes, password)) !== source) throw Error('Vault decryption')
    phase('writing encrypted file')
    await invoke<string>('save_vault', bytes)
  } finally {
    indexedDB.deleteDatabase(name)
  }
}
const last = 'studio.encrypted.last'
export const lastCopy = ref(Number(localStorage.getItem(last)) || 0),
  backupStatus = ref('')
export async function writeEncrypted(source: string, v: Vault) {
  return invoke<string>('save_vault', await seal(source, v))
}
let busy = false
export async function autoBackup(p: Preferences, set?: Vault | null) {
  if (busy) return
  if (set === undefined && (!lastCopy.value || Date.now() - lastCopy.value < 86400000)) return
  busy = true
  try {
    if (set === null) {
      await remembered(null)
      localStorage.removeItem(last)
      lastCopy.value = 0
      backupStatus.value = tr('vault.disabledExistingBackupsAreSafe')
      return
    }
    const v = set ? await recipient(set) : await remembered()
    if (!v) throw Error()
    const file = await snapshot(p, async (s) => invoke<string>('save_vault', await sealAuto(s, v)))
    if (set) await remembered(v)
    lastCopy.value = Date.now()
    localStorage.setItem(last, String(lastCopy.value))
    backupStatus.value = tr('captureStudio.saved') + file
  } catch {
    backupStatus.value = tr('vault.automaticBackupDidnTFinishCheck')
  } finally {
    busy = false
  }
}
