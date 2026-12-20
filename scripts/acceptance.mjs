import assert from 'node:assert/strict'
export async function acceptance(page, click, shot) {
  await page.keyboard.press('Meta+6')
  await page.getByText('本地备份与恢复', { exact: true }).waitFor()
  await shot('preferences')
  await page.setViewportSize({ width: 940, height: 660 })
  await shot('preferences-small')
  await page.keyboard.press('Meta+4')
  await page.locator('.harp').waitFor()
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async ({ audio }) => {
      const ctx = new AudioContext()
      await ctx.resume()
      window.mockStream = ctx.createMediaStreamDestination().stream
      const track = window.mockStream.getAudioTracks()[0]
      const actual = track.getSettings()
      track.getSettings = () => ({ ...actual, deviceId: audio.deviceId?.exact ?? 'a' })
      return window.mockStream
    }
    navigator.mediaDevices.enumerateDevices = async () => [
      { deviceId: 'a', label: '模拟输入 A', kind: 'audioinput' },
      { deviceId: 'b', label: '模拟输入 B', kind: 'audioinput' },
    ]
  })
  await click('开启麦克风')
  await page.getByRole('button', { name: '关闭麦克风' }).waitFor()
  await page.getByLabel('试听音色').selectOption('violin')
  await page.locator('.meter').getByText('试听中', { exact: true }).waitFor()
  await page.locator('.meter').getByText('声音太轻', { exact: true }).waitFor()
  await page.getByLabel('选择麦克风').selectOption('b')
  await page.getByText(/已切换输入/).waitFor()
  assert(
    await page.evaluate(() => window.mockStream.getTracks().every((t) => t.readyState === 'ended')),
  )
  await click('开启麦克风')
  await page.getByRole('button', { name: '关闭麦克风' }).waitFor()
  await page.keyboard.press('Escape')
  assert(
    await page.evaluate(() => window.mockStream.getTracks().every((t) => t.readyState === 'ended')),
  )
  await click('开启麦克风')
  await page.getByRole('button', { name: '关闭麦克风' }).waitFor()
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 10000
  })
  await page.getByText(/输入已中断/).waitFor()
  await page.reload()
  await page.locator('.score-library').waitFor()
  await page.keyboard.press('Meta+4')
  await page.getByRole('button', { name: '开启麦克风' }).waitFor()
  await page.setViewportSize({ width: 1220, height: 806 })
}
