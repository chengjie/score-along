import { locale, tr, uiLabel } from './index'
import { defaultPack } from './pack'

// Rust returns display text rather than error codes. Restrict exact matches to
// native messages so a path, device name or OS diagnostic is never translated
// just because part of it matches another label in the app.
const nativeGroups = [
  'backup',
  'storage',
  'input',
  'update',
  'game',
  'mdx',
  'mod',
  'pitch',
  'metronome',
  'midi',
]
const messages = new Set(
  nativeGroups.flatMap((group) =>
    Object.values(defaultPack.messages[group]).filter((s) => !s.includes('{')),
  ),
)

export function nativeMessage(value: unknown, fallback?: string) {
  const text = value instanceof Error ? value.message : typeof value === 'string' ? value : ''
  if (messages.has(text)) return uiLabel(text)

  const audio = /^Core Audio 启动失败（(-?\d+)），请切换到兼容输入。$/.exec(text)
  if (audio) return tr('input.coreAudioFailedToStartSwitch', { status: audio[1] })

  const missing = '本机模型缺失或校验失败 · '
  if (text.startsWith(missing)) {
    const names = text.slice(missing.length).split('、')
    return tr('mod.localModelMissingOrVerificationFailed', {
      v0: names.join(locale.value.startsWith('zh') ? '、' : ', '),
    })
  }
  const worker = '分析线程已停止 '
  if (text.startsWith(worker)) return tr('mod.analysisThreadStopped', { e: text.slice(worker.length) })
  const access = '无法访问更新文件，请检查磁盘空间及目录权限。'
  if (text.startsWith(access))
    return tr('update.canTAccessTheUpdateCheck', { e: text.slice(access.length) })
  return fallback ?? text
}

export function nativeError(value: unknown) {
  // Retain cancellation, permission and device exception types for callers.
  if (value instanceof Error && value.name !== 'Error') return value
  const message = nativeMessage(value)
  if (value instanceof Error && value.message === message) return value
  return new Error(message, { cause: value })
}
