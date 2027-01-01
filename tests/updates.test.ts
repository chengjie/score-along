import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({
  invoke,
  Channel: class {
    constructor(readonly onmessage: (percent: number) => void) {}
  },
}))

beforeEach(() => {
  vi.resetModules()
  invoke.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

const available = { version: '2.0.0', arch: 'arm64', published: true, manual: false }

it('only checks GitHub and ignores previously saved update source and auto-install preferences', async () => {
  const legacy = new Map([
    ['studio.updates', '1'],
    ['studio.updates.source', 'local'],
  ])
  const getItem = vi.fn((key: string) => legacy.get(key) ?? null)
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem, setItem })
  const updater = await import('../src/updates')
  invoke.mockResolvedValueOnce(available)
  const check = updater.checkUpdates()
  expect(updater.checking.value).toBe(true)
  expect(updater.installing.value).toBe(false)
  await check
  expect(invoke.mock.calls).toEqual([['check_github_update']])
  expect(updater.updateMessage.value).toContain('2.0.0')
  expect(updater.updateMessage.value).toContain('arm64')
  expect(updater.installing.value).toBe(false)
  expect(getItem).not.toHaveBeenCalled()
  expect(setItem).not.toHaveBeenCalled()
})

it('reports download and verification progress and requires a fresh check after failure', async () => {
  const updater = await import('../src/updates')
  invoke.mockResolvedValueOnce(available).mockRejectedValueOnce('更新文件下载不完整，请重新检查。')
  await updater.checkUpdates()
  const tasks = [updater.install(), updater.install(), updater.checkUpdates()]
  expect(invoke.mock.calls.slice(1)).toEqual([
    ['install_github_update', { version: '2.0.0', progress: expect.anything() }],
  ])
  const progress = invoke.mock.calls[1][1].progress
  progress.onmessage(55)
  expect(updater.updateMessage.value).toContain('55%')
  progress.onmessage(100)
  expect(updater.updateMessage.value).toContain('正在验证签名')
  await Promise.all(tasks)
  expect(updater.updateMessage.value).toContain('下载不完整')
  expect(updater.feed.value).toBeUndefined()
  expect(updater.installing.value).toBe(false)
  await updater.install()
  expect(invoke).toHaveBeenCalledTimes(2)
  invoke.mockResolvedValueOnce(available)
  await updater.checkUpdates()
  await updater.install()
  expect(updater.updateMessage.value).toContain('更新已安装')
  expect(updater.feed.value).toBeUndefined()
})

it('clears stale releases while rechecking, reports network errors and allows retry', async () => {
  const updater = await import('../src/updates')
  invoke.mockResolvedValueOnce(available)
  await updater.checkUpdates()
  invoke.mockRejectedValueOnce(Error('unavailable'))
  const pending = updater.checkUpdates()
  expect(updater.feed.value).toBeUndefined()
  await Promise.all([pending, updater.install(), updater.checkUpdates()])
  expect(updater.updateMessage.value).toContain('无法连接 GitHub')
  expect(updater.checking.value).toBe(false)
  await updater.install()
  invoke.mockRejectedValueOnce('GitHub 暂时限制了请求，请稍后重试。')
  await updater.checkUpdates()
  expect(updater.updateMessage.value).toContain('限制了请求')
  invoke.mockResolvedValueOnce(available)
  await updater.checkUpdates()
  expect(updater.feed.value?.version).toBe('2.0.0')
  expect(invoke.mock.calls.flat()).toEqual(Array(4).fill('check_github_update'))
})

it('distinguishes no release, up-to-date and manual-only releases without installing any', async () => {
  const updater = await import('../src/updates')
  invoke.mockResolvedValueOnce({ version: null, published: false, manual: false })
  await updater.checkUpdates()
  expect(updater.updateMessage.value).toContain('暂无正式发布')
  await updater.install()
  invoke.mockResolvedValueOnce({ version: null, published: true, manual: false })
  await updater.checkUpdates()
  expect(updater.updateMessage.value).toContain('最新版本')
  await updater.install()
  invoke.mockResolvedValueOnce({ version: '2.1.0', arch: 'x86_64', published: true, manual: true })
  await updater.checkUpdates()
  expect(updater.feed.value?.version).toBe('2.1.0')
  expect(updater.updateMessage.value).toContain('手动下载')
  expect(updater.updateMessage.value).toContain('x86_64')
  await updater.install()
  expect(invoke.mock.calls.flat()).toEqual(Array(3).fill('check_github_update'))
})
