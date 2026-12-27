// Use the same public controls a player uses, including the menus in the compact view.
export function standActions(page) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  return async (name) => {
    const action = button(name)
    if (!(await action.count()) && (await page.locator('.score.on-stand').count())) {
      if (['从书签恢复练习', '选段与书签', '保存这段练习'].includes(name))
        await button('书签菜单').click()
      if (name === '编辑曲谱') await button('曲谱选项').click()
      if (['练这一处', '分句慢练', '分段练习'].includes(name)) await button('练法').click()
      if (['恢复全曲', '只练本句', '取消选段'].includes(name))
        await page.locator('.scope .trigger').click()
      if (['放弃录音', '收起录音', '保存到录音库', '回放录音', '停止回放'].includes(name))
        await button('本次练习').click()
    }
    await action.click()
  }
}
