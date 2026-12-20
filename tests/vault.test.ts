import { expect, test, vi } from 'vitest'
vi.stubGlobal('localStorage', { getItem: () => null })
test('加密备份使用独立随机数，错误口令、篡改和截断均无法恢复', async () => {
  const { vault, seal, unlock } = await import('../src/learning/vault')
  const p = 'correct horse battery staple'
  const v = await vault(p)
  expect(v.key.extractable).toBe(false)
  expect(v.key.usages).toEqual(['encrypt'])
  const a = await seal('我的练习', v),
    b = await seal('我的练习', v)
  expect(new TextDecoder().decode(a.subarray(0, 8))).toBe('MSVAULT1')
  expect(a).not.toEqual(b)
  expect(await unlock(a, p)).toBe('我的练习')
  await expect(unlock(b, 'another secret')).rejects.toThrow()
  b[40] ^= 1
  await expect(unlock(b, p)).rejects.toThrow()
  await expect(unlock(a.slice(0, -1), p)).rejects.toThrow()
  const { recipient, sealAuto } = await import('../src/learning/vault')
  const saved = structuredClone(await recipient(v))
  expect(Object.keys(saved).sort()).toEqual(['protectedKey', 'publicKey'])
  const auto = await sealAuto('每日备份', saved)
  expect(new TextDecoder().decode(auto.subarray(0, 8))).toBe('MSVAULT2')
  expect(auto).not.toEqual(await sealAuto('每日备份', saved))
  expect(await unlock(auto, p)).toBe('每日备份')
  await expect(unlock(auto, 'wrong password')).rejects.toThrow()
  await expect(unlock(auto.slice(0, 200), p)).rejects.toThrow()
  auto[auto.length - 1] ^= 1
  await expect(unlock(auto, p)).rejects.toThrow()
  vi.unstubAllGlobals()
})
