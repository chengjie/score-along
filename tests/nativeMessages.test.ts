import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import en from '../language-packs/en.json'
import traditional from '../language-packs/zh-Hant.json'
import { installLanguage, loadLanguages, switchLanguage } from '../src/i18n'
import { nativeError, nativeMessage } from '../src/i18n/native'
import { validatePack } from '../src/i18n/pack'
import { analyzeVocal, vocalCapabilities } from '../src/learning/vocalNative'

const invoke = vi.hoisted(() => vi.fn<(command: string) => Promise<unknown>>())
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class {}, isTauri: () => true }))

beforeEach(() => {
  vi.stubGlobal('localStorage', { setItem: vi.fn(), getItem: () => null })
  installLanguage(validatePack(en))
})
afterEach(() => {
  invoke.mockReset()
  vi.useRealTimers()
  loadLanguages()
  vi.unstubAllGlobals()
})

it('translates only native labels and keeps error parameters and user content intact', () => {
  expect(nativeMessage('模型目录不完整或校验失败，请选择包含完整模型的文件夹。')).toBe(
    en.messages.mod.modelFolderInvalid,
  )
  expect(nativeMessage('无法安装模型，请检查磁盘空间和目录权限。')).toBe(
    en.messages.mod.installModelsFailed,
  )
  expect(nativeMessage('无法打开模型文件夹选择窗口。')).toBe(en.messages.mod.modelPickerFailed)
  expect(nativeMessage('备份超过 64 MB')).toBe('Backup exceeds 64 MB')
  expect(nativeMessage('Core Audio 启动失败（-10863），请切换到兼容输入。')).toBe(
    'Core Audio failed to start (-10863). Switch to a compatible input.',
  )
  const path = 'test/我的曲谱/{e}/签名无效'
  expect(nativeMessage('分析线程已停止 ' + path)).toBe('Analysis thread stopped: ' + path)
  expect(nativeMessage('无法访问更新文件，请检查磁盘空间及目录权限。' + path)).toBe(
    'Can’t access the update. Check disk space and folder permissions. ' + path,
  )
  expect(nativeMessage('我的曲谱')).toBe('我的曲谱')
  expect(nativeMessage(path)).toBe(path)
  expect(nativeMessage(path, 'fallback')).toBe('fallback')
  installLanguage(validatePack(traditional))
  expect(nativeMessage('所选设备已断开。')).toBe('所選裝置已斷開。')
  switchLanguage('zh-Hans')
  expect(nativeMessage('所选设备已断开。')).toBe('所选设备已断开。')
})

it('preserves permission and cancellation exceptions when translating IPC failures', () => {
  const denied = new DOMException('请先授权麦克风。', 'NotAllowedError')
  const aborted = new DOMException('分析已取消', 'AbortError')
  expect(nativeError(denied)).toBe(denied)
  expect(nativeError(aborted)).toBe(aborted)
  expect(nativeError('录制已结束。').message).toBe('Recording has ended.')
})

it('localizes missing models, progress and each warning in the analysis report', async () => {
  vi.useFakeTimers()
  invoke.mockResolvedValueOnce({ reason: '本机模型缺失或校验失败 · GAME、CREPE Full' })
  expect((await vocalCapabilities()).reason).toBe(
    'Local model missing or verification failed · GAME, CREPE Full',
  )
  let finish!: () => void
  const busy = new Promise<void>((resolve) => {
    finish = resolve
  })
  invoke.mockImplementation(async (command) => {
    if (command === 'vocal_progress') return [0.5, '核对连续音高']
    if (command !== 'vocal_analyze') return
    await busy
    return {
      notes: [{ start: 0.1, end: 0.3, midi: 69 }],
      track: [],
      leadFrames: 0,
      detail: 'UVR · Core ML / GAME 部分片段待核对 / CREPE Full · CPU',
    }
  })
  const source: AudioBuffer = {
    sampleRate: 44100,
    length: 44100,
    duration: 1,
    numberOfChannels: 1,
    getChannelData: () => new Float32Array(44100),
    copyFromChannel: vi.fn(),
    copyToChannel: vi.fn(),
  }
  const report = vi.fn()
  const task = analyzeVocal(source, 'dry', 440, new AbortController().signal, report)
  await vi.advanceTimersByTimeAsync(250)
  finish()
  const result = await task
  expect(report).toHaveBeenCalledWith(0.51, 'Checking continuous pitch')
  expect(result.detail).toBe('UVR · Core ML / Some GAME segments need review / CREPE Full · CPU')
})

it('refreshes an existing update status on language change without checking or installing again', async () => {
  const updates = await import('../src/updates')
  invoke
    .mockResolvedValueOnce({ version: '2.0.0', published: true, manual: false })
    .mockRejectedValueOnce(Error('签名无效'))
  await updates.checkUpdates()
  expect(updates.updateMessage.value).toContain('2.0.0')
  await updates.install()
  expect(updates.updateMessage.value).toBe('Update incomplete · Invalid signature')
  installLanguage(validatePack(traditional))
  expect(updates.updateMessage.value).toBe('更新未完成 · 簽名無效')
  expect(invoke).toHaveBeenCalledTimes(2)
})

it('translates GitHub connection, release and download failures', () => {
  const errors = [
    ['无法连接 GitHub，请检查网络后重试。', 'githubNetwork'],
    ['GitHub 暂时限制了请求，请稍后重试。', 'githubRateLimit'],
    ['GitHub 发布信息无效，请稍后重试。', 'githubInvalid'],
    ['新版缺少配套的更新包或签名，请前往发布页手动下载。', 'githubMissingFiles'],
    ['更新文件下载不完整，请重新检查。', 'githubIncomplete'],
    ['更新包与当前应用的处理器架构不匹配。', 'architectureMismatch'],
    ['无法打开 GitHub 发布页。', 'githubOpenFailed'],
  ] as const
  for (const pack of [en, traditional]) {
    switchLanguage(pack.locale)
    for (const [message, key] of errors) expect(nativeMessage(message)).toBe(pack.messages.update[key])
  }
})
