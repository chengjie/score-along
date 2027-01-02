import assert from 'node:assert/strict'
import { bundledSample } from './sample-smoke.mjs'
import { librarySheets } from './editor-library-smoke.mjs'

export async function scoreLibrarySmoke(page, click, shot) {
  const field = (name) => page.getByLabel(name, { exact: true })
  const books = page.locator('.score-list .book')
  const local = page.locator('.score-list li.local')
  const active = (name) => page.getByRole('button', { name, exact: true, pressed: true })
  const favorites = async (n) => {
    await page.waitForFunction(
      (n) => document.querySelector('.my-scores span')?.textContent === String(n),
      n,
    )
  }
  const preview = page.locator('dialog.score-quick-look[open]')
  const firstNote = preview.locator('.paper [data-note]').first()
  const intro = preview.locator('.score-introduction')
  const introField = page.getByRole('textbox', { name: '曲谱介绍' })
  const editIntro = async (name, text) => {
    await click('更多操作 · ' + name)
    await click('编辑介绍')
    await introField.waitFor()
    if (text === undefined) await click('恢复默认')
    else await introField.fill(text)
    await click('保存介绍')
    await introField.waitFor({ state: 'hidden' })
  }
  const toy = books.filter({ hasText: '小星星变奏曲' })
  const menu = page.locator('.file-menu')
  const material = (name) => menu.getByRole('button', { name }).click()
  const focused = page.locator(':focus')
  const gradeColors = async () => {
    const badges = await page.locator('.score-list [data-grade] .grade').evaluateAll((nodes) =>
      nodes.map((node) => ({
        name: node.textContent.trim(),
        bars: node.querySelectorAll('.filled').length,
        color: getComputedStyle(node).color,
      })),
    )
    const names = ['入门', '初级', '进阶', '中级', '高级', '综合']
    for (const badge of badges) assert.equal(badge.bars, names.indexOf(badge.name) + 1)
    const colors = names.map((name) => badges.find((b) => b.name === name)?.color)
    assert(colors.every(Boolean))
    assert.equal(new Set(colors).size, names.length)
    return colors
  }
  // Only silent measures are needed to test the file picker and library.
  const file = (name) => ({
    name,
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure number="1"><attributes><divisions>1</divisions></attributes><note><rest/><duration>4</duration></note></measure></part></score-partwise>',
    ),
  })
  const layout = async (name, width = 1220, height = 806) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert(
      await page
        .locator(
          '.file-actions, .file-menu, .filter-bar, .collections, .score-list li, .score-list .book, .score-quick-look[open], .quick-look-paper',
        )
        .evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    )
    if (await page.locator('.score-list.grid').isVisible()) {
      const cells = await books.evaluateAll((els) =>
        els.map((el) => el.closest('li').getBoundingClientRect()),
      )
      assert.equal(new Set(cells.map((c) => c.height)).size, 1)
      const count = cells.filter((c) => c.top === cells[0].top).length
      assert.equal(count, Math.min(cells.length, width === 940 ? 2 : width === 1220 ? 3 : 4))
      const previews = await books.locator('svg.melody').evaluateAll((svgs) =>
        svgs.map((svg) => {
          const [staff, notes] = svg.querySelectorAll('path')
          const box = svg.getBoundingClientRect()
          return {
            lines: staff.getAttribute('d').split('M').length - 1,
            path: notes.getAttribute('d'),
            visible: box.width > 0 && box.height >= 24 && getComputedStyle(staff).stroke !== 'none',
          }
        }),
      )
      assert.equal(previews.length, cells.length)
      for (const { lines, path, visible } of previews) {
        assert.equal(lines, 5)
        assert(visible)
        assert.doesNotMatch(path, /NaN|Infinity/)
        assert(path.split('M').length <= 25)
      }
    }
    if (await menu.isVisible())
      assert(await menu.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight))
    await shot('library-' + name)
  }
  await active('全部曲谱').waitFor()
  assert.equal(await page.locator('.collections kbd, .catalog-note').count(), 0)
  const builtIns = await books.count()
  const nightGrades = await gradeColors()
  const excerpts = await books
    .locator('.melody path:last-child')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d')))
  assert.equal(excerpts.length, builtIns)
  assert(excerpts.every((d) => d.startsWith('M')))
  assert(new Set(excerpts).size > 1)
  await shot('library-grades')
  assert(builtIns > 3)
  assert.equal(await local.count(), 0)
  await favorites(0)
  await page.keyboard.press('ArrowDown')
  await books.first().and(focused).waitFor()
  await click('我的收藏')
  assert.equal(await books.count(), 0)
  await layout('empty')
  await click('浏览全部曲谱')
  await field('分级筛选').fill('空白测试')
  await page.getByText('没有匹配的曲谱').waitFor()
  assert.equal(await page.locator('.catalog-note').count(), 0)
  await click('清除筛选')
  assert.equal(await books.count(), builtIns)
  await field('分级筛选').press('ArrowDown')
  await books.first().and(focused).waitFor()
  await page.keyboard.press('ArrowRight')
  await books.nth(1).and(focused).waitFor()
  await page.keyboard.press('ArrowDown')
  await books.nth(4).and(focused).waitFor()
  await toy.press('Space')
  await firstNote.waitFor()
  const builtInIntro = await intro.innerText()
  assert(builtInIntro.trim())
  assert.match(await preview.innerText(), /第 1–4 小节/)
  assert.equal(await preview.locator('.paper [data-note]').count(), 14)
  assert.equal(await preview.getByRole('button', { name: '编辑曲谱', exact: true }).count(), 0)
  await preview.getByRole('button', { name: '另存副本' }).waitFor()
  await layout('quick-look')
  await page.keyboard.press('Space')
  await preview.waitFor({ state: 'detached' })
  await toy.and(focused).waitFor()
  assert.equal(await local.count(), 0)
  // Editing an unsaved edition must create just one local version under its original ID.
  const toyName = '小星星变奏曲 · 主题'
  const customIntro = '轻轻起音。\n句尾停稳，再接下一句。'
  await editIntro(toyName, customIntro)
  assert.deepEqual(
    (await librarySheets(page)).map((s) => s.id),
    ['edition-mozart'],
  )
  assert.equal(await books.count(), builtIns)
  await field('分级筛选').fill('句尾停稳')
  await toy.waitFor()
  assert.equal(await books.count(), 1)
  await toy.press('Space')
  assert((await intro.innerText()).includes(customIntro))
  await click('关闭快速预览')
  await click('清空搜索')
  await click('收藏 小星星变奏曲 · 主题')
  await favorites(1)
  assert.equal(await books.count(), builtIns)
  await click('我的收藏')
  await active('紧凑列表').waitFor()
  const category = field('曲谱分类')
  const changeCategory = async () => {
    await click('更多操作 · 小星星变奏曲 · 主题')
    await click('编辑分类')
    await category.waitFor()
  }
  const [beforeCategory] = await librarySheets(page)
  await changeCategory()
  assert.equal(await category.inputValue(), '初级')
  assert(await page.getByRole('button', { name: '保存分类' }).isDisabled())
  await category.fill('取消分类编辑')
  await click('取消')
  assert.deepEqual(await librarySheets(page), [beforeCategory])
  await changeCategory()
  await category.fill('  每日练习  ')
  await category.press('Enter')
  await category.waitFor({ state: 'detached' })
  await field('分类筛选').selectOption('每日练习')
  await toy.waitFor()
  const [categorized] = await librarySheets(page)
  assert(categorized.time > beforeCategory.time)
  assert.deepEqual(categorized, { ...beforeCategory, category: '每日练习', time: categorized.time })
  await click('取消收藏 小星星变奏曲 · 主题')
  await favorites(0)
  await click('全部曲谱')
  await local.getByText('小星星变奏曲 · 主题', { exact: true }).waitFor()
  assert.match(await toy.locator('.description').innerText(), /每日练习/)
  await changeCategory()
  assert.equal(await category.inputValue(), '每日练习')
  await category.fill('')
  await shot('library-edit-category')
  await click('保存分类')
  await category.waitFor({ state: 'detached' })
  assert.equal((await librarySheets(page))[0].category, '')
  await toy.click()
  await click('查看曲目信息 · ' + toyName)
  const songIntro = page.getByRole('dialog', { name: '曲目信息' }).locator('.score-introduction')
  assert((await songIntro.innerText()).includes(customIntro))
  await click('关闭曲目信息')
  await click('曲谱库')
  await editIntro(toyName)
  await toy.press('Space')
  assert.equal(await intro.innerText(), builtInIntro)
  await click('关闭快速预览')
  await click('更多操作 · 小星星变奏曲 · 主题')
  await click('删除曲谱')
  await click('确认删除曲谱')
  await page.getByText(/已删除「小星星变奏曲/).waitFor()
  await active('全部曲谱').waitFor()
  assert.equal(await local.count(), 0)
  assert.equal(await books.count(), builtIns)
  await click('导入曲谱')
  await layout('materials')
  await material(/输入简谱/)
  const numbers = field('数字简谱')
  await numbers.and(focused).waitFor()
  await active('数字简谱').waitFor()
  assert(await field('扫描谱面').isHidden())
  await shot('library-numbers')
  await numbers.fill('0 0')
  const scanMode = '识别五线谱图片或扫描 PDF'
  await click(scanMode)
  await active(scanMode).waitFor()
  await field('扫描页码').fill('2')
  await click('数字简谱')
  assert.equal(await numbers.inputValue(), '0 0')
  await click(scanMode)
  assert.equal(await field('扫描页码').inputValue(), '2')
  await click('关闭')
  await click('高级编辑')
  await field('和弦附加音').waitFor()
  await layout('editor-expanded', 940, 660)
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('关闭')
  await click('返回上一页')
  await click('导入曲谱')
  await material(/识别五线谱/)
  const scan = field('扫描谱面')
  await scan.and(focused).waitFor()
  await shot('library-scan')
  await scan.setInputFiles({
    name: '扫描页.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  })
  await page.getByText(/请在 Mac 版打开 PDF/).waitFor()
  await click('关闭')
  await click('返回上一页')
  // Opening the scan tool does not discard uninserted numbered notation.
  await click('继续编辑')
  await click('输入简谱')
  assert.equal(await numbers.inputValue(), '0 0')
  await click('关闭')
  await click('返回上一页')
  await favorites(0)
  await field('选择 MusicXML').setInputFiles({
    name: '误选.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  })
  await page.getByRole('status').filter({ hasText: '识别五线谱图片或 PDF' }).waitFor()
  await click('导入曲谱')
  const picking = page.waitForEvent('filechooser')
  await material(/打开曲谱文件/)
  const single = await picking
  assert(!single.isMultiple())
  await single.setFiles(file('节奏练习.musicxml'))
  await page.locator('.score-title h2[title="节奏练习.musicxml"]').waitFor()
  await click('保存曲谱')
  await page.getByText(/曲谱已保存/).waitFor()
  await click('曲谱库')
  await click('全部曲谱')
  await field('分级筛选').waitFor()
  await layout('graded')
  assert.equal(await local.locator('.melody path:last-child').getAttribute('d'), '')
  await click('导入曲谱')
  await menu.waitFor()
  assert.equal(await menu.getByRole('button', { name: /音频|歌曲/ }).count(), 0)
  assert.equal(await page.locator('.audio-import').count(), 0)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await field('选择 MusicXML').setInputFiles({
    name: '误选.flac',
    mimeType: 'audio/flac',
    buffer: Buffer.from('fLaC'),
  })
  await page.getByRole('status').filter({ hasText: '音乐工具 → 本地音乐' }).waitFor()
  await field('分级筛选').waitFor()
  await favorites(0)
  assert.equal(await local.count(), 1)
  assert.equal(await books.count(), builtIns + 1)
  await click('快速预览 · 节奏练习')
  await firstNote.waitFor()
  assert.match(await preview.innerText(), /第 1 小节/)
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '快速预览 · 节奏练习' }).and(focused).waitFor()
  // A local sheet can be edited from either entry point. Only its draft
  // changes until the user explicitly updates the sheet in the library.
  await click('快速预览 · 节奏练习')
  await preview.getByRole('button', { name: '编辑曲谱', exact: true }).click()
  const title = field('作品名称')
  await page.getByRole('button', { name: '保存', exact: true }).waitFor()
  await title.fill('节奏练习 · 草稿')
  await click('返回上一页')
  await click('编辑曲谱 · 节奏练习')
  assert.equal(await title.inputValue(), '节奏练习 · 草稿')
  await click('返回上一页')
  await click('快速预览 · 节奏练习')
  await click('另存副本')
  await click('新建副本')
  assert.equal(await title.inputValue(), '节奏练习 · 改编')
  await page.getByRole('button', { name: '保存', exact: true }).waitFor()
  await click('返回上一页')
  await local.getByRole('button', { name: '编辑曲谱 · 节奏练习' }).waitFor()
  assert.equal(await local.count(), 1)
  await field('曲库乐器').selectOption('钢琴')
  await click('音域与速度')
  assert.equal(await field('最低 MIDI').inputValue(), '21')
  assert.equal(await field('最高 MIDI').inputValue(), '108')
  await field('曲库乐器').selectOption('口琴')
  assert.equal(await field('最低 MIDI').inputValue(), '60')
  assert.equal(await field('最高 MIDI').inputValue(), '97')
  await field('最低 MIDI').fill('100')
  await page.getByText('最低音不能高于最高音。').waitFor()
  await click('恢复默认')
  await page.locator('button.tile').filter({ hasText: '小星星变奏曲' }).click()
  // A quick bookmark saves the preview and its settings in a single operation.
  await click('只练本句')
  await click('速度设置')
  await click('75% 慢练')
  await click('循环设置')
  await field('循环遍数').selectOption('3')
  await field('每遍间隔').selectOption('5')
  await page.keyboard.press('Escape')
  await page.locator('.bookmark-actions').getByRole('button', { name: '保存曲谱' }).waitFor()
  await shot('score-save-choices')
  await click('保存这段练习')
  await page.getByText(/练习已存为书签/).waitFor()
  await page.getByRole('button', { name: '已存为书签' }).waitFor()
  await page.reload()
  await active('全部曲谱').waitFor()
  assert.equal(await local.count(), 2)
  assert.equal(await toy.count(), 1)
  await page.locator('.score-list').getByText('1 个书签', { exact: true }).waitFor()
  await shot('library-restore-practice')
  await books.filter({ hasText: '小星星变奏曲' }).click()
  await page.getByRole('button', { name: '全曲', exact: true }).waitFor()
  await click('从书签恢复练习')
  const bookmark = page.locator('.jump-mark')
  assert.match(await bookmark.innerText(), /第 1–2 小节.*54 BPM.*3 遍.*5 秒/s)
  await bookmark.click()
  await page.getByRole('button', { name: '第 1–2 小节', exact: true }).waitFor()
  assert.equal(await field('跟谱速度').inputValue(), '54')
  await click('循环设置')
  assert.equal(await field('循环遍数').inputValue(), '3')
  assert.equal(await field('每遍间隔').inputValue(), '5')
  await page.keyboard.press('Escape')
  await shot('score-restored-practice')
  await page.locator('.paper button[data-note]').nth(4).click()
  await click('选段与书签')
  await click('只练本小节')
  await click('专注看谱')
  await click('曲谱库')
  await active('全部曲谱').waitFor()
  assert.equal(await local.count(), 2)
  assert.equal(await toy.count(), 1)
  await page.locator('aside').waitFor()
  await layout('desktop')
  await layout('wide', 1728, 1117)
  await layout('small', 940, 660)
  await toy.press('Space')
  await firstNote.waitFor()
  await layout('quick-look-small', 940, 660)
  await click('关闭快速预览')
  await click('切换浅色')
  await layout('day', 940, 660)
  const dayGrades = await gradeColors()
  assert(dayGrades.every((color, i) => color !== nightGrades[i]))
  await click('切换深色')
  await click('收藏 节奏练习.musicxml')
  await favorites(1)
  await click('我的收藏')
  await active('紧凑列表').waitFor()
  await books.first().waitFor()
  assert.equal(await books.count(), 1)
  await field('搜索曲谱').fill('空白测试')
  await click('清除筛选')
  assert.equal(await books.count(), 1)
  await field('搜索曲谱').press('Space')
  assert.equal(await field('搜索曲谱').inputValue(), ' ')
  assert.equal(await preview.count(), 0)
  await click('全部曲谱')
  await click('收藏 小星星变奏曲 · 主题')
  await favorites(2)
  await click('我的收藏')
  assert.equal(await books.count(), 2)
  await layout('favorites', 940, 660)
  assert.equal(await books.locator('.melody').count(), 0)
  assert.equal(await toy.locator('.grade').evaluate((el) => getComputedStyle(el).color), nightGrades[1])
  assert.equal(await books.filter({ hasText: '节奏练习' }).locator('.bars').count(), 0)
  assert(await books.first().evaluate((b) => b.closest('li').clientHeight <= 60))
  await books.first().focus()
  await page.keyboard.press('ArrowDown')
  await books.last().and(focused).waitFor()
  await page.keyboard.press('Space')
  await firstNote.waitFor()
  await page.keyboard.press('Escape')
  await books.last().and(focused).waitFor()
  await click('批量管理')
  await books.first().press('Space')
  assert.equal(await preview.count(), 0)
  await page.getByText('已选 1 份', { exact: true }).waitFor()
  await click('网格视图')
  await active('网格视图').waitFor()
  await page.getByText('已选 1 份', { exact: true }).waitFor()
  await click('全选筛选结果')
  await field('搜索曲谱').fill('节奏')
  await page.getByText('已选 1 份', { exact: true }).waitFor()
  await click('清空搜索')
  await field('批量标签').fill('复习，节奏')
  await layout('labels', 940, 660)
  await click('添加标签')
  await page.getByText('标签已更新 · 1 份').waitFor()
  await field('搜索曲谱').fill('复习')
  assert.equal(await books.count(), 1)
  await click('清空搜索')
  await layout('favorites-grid', 940, 660)
  assert.equal(await toy.locator('.grade').evaluate((el) => getComputedStyle(el).color), nightGrades[1])
  await toy.press('Space')
  await firstNote.waitFor()
  await page.keyboard.press('Enter')
  await click('选段与书签')
  assert.equal(await field('选段起点').inputValue(), '4')
  assert.equal(await field('选段终点').inputValue(), '6')
  await click('返回跟谱控制')
  await click('曲谱库')
  await click('导入曲谱')
  await layout('import', 940, 660)
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '导入曲谱', exact: true }).and(focused).waitFor()
  await click('导入曲谱')
  const pickMany = page.waitForEvent('filechooser')
  await material(/批量导入/)
  const files = await pickMany
  assert(files.isMultiple())
  await files.setFiles([
    file('长文件名'.repeat(25) + '.xml'),
    { ...file('损坏.xml'), buffer: Buffer.from('<bad>') },
  ])
  await page.getByText(/已入库 1 份 · 未识别/).waitFor()
  await active('全部曲谱').waitFor()
  assert.equal(await local.count(), 3)
  await favorites(2)
  await layout('long', 940, 660)
  await books.filter({ hasText: '长文件名' }).press('Space')
  await firstNote.waitFor()
  await layout('quick-long', 940, 660)
  await page.keyboard.press('Escape')
  await page.reload()
  await active('我的收藏').waitFor()
  await active('网格视图').waitFor()
  await favorites(2)
  await click('紧凑列表')
  await click('取消收藏 小星星变奏曲 · 主题')
  await favorites(1)
  assert.equal(await books.count(), 1)
  assert.match(await books.innerText(), /复习/)
  await click('全部曲谱')
  assert.equal(await local.count(), 3)
  await page.locator('.score-list').getByText('1 个书签', { exact: true }).waitFor()
  await click('批量管理')
  await page.getByText('批量管理只显示已入库的曲谱。').waitFor()
  assert.equal(await books.count(), 3)
  await click('完成')

  // Navigating to the music library must preserve score library filters and saved scores.
  await click('我的收藏')
  await click('本地音乐')
  await page.getByRole('heading', { name: '本地音乐', exact: true }).waitFor()
  await click('展开侧栏')
  await click('我的曲谱')
  await active('我的收藏').waitFor()
  await favorites(1)
  await page.reload()
  await active('我的收藏').waitFor()
  await active('紧凑列表').waitFor()
  await favorites(1)
  await click('全部曲谱')
  assert.equal(await local.count(), 3)

  // A score from the old library uses a different ID from its draft.
  // Saving via practice and returning must keep the same draft and library row.
  await books.filter({ hasText: '节奏练习' }).click()
  await click('编辑曲谱')
  assert.equal(await title.inputValue(), '节奏练习 · 草稿')
  await click('输入简谱')
  await numbers.fill('1')
  await click('确认插入')
  await click('保存并返回练习')
  await page.locator('.score-title h2[title="节奏练习 · 草稿"]').waitFor()
  await click('编辑曲谱')
  assert.equal(await title.inputValue(), '节奏练习 · 草稿')
  await page.getByRole('button', { name: '保存', exact: true }).waitFor()
  await click('返回练习')
  await click('曲谱库')
  await click('全部曲谱')
  await local.getByRole('button', { name: '编辑曲谱 · 节奏练习 · 草稿' }).waitFor()
  assert.equal(await local.count(), 3)
  await favorites(1)

  // A pickup, a meter change and a tied pair crossing a barline must use the
  // same editor as ordinary music. Keep every timestamp and original bar.
  const pitch = (ticks, tie = '') =>
    '<note><pitch><step>C</step><octave>4</octave></pitch><duration>' +
    ticks +
    '</duration>' +
    (tie ? '<tie type="' + tie + '"/>' : '') +
    '</note>'
  await field('批量选择曲谱').setInputFiles({
    name: '复拍子.xml',
    mimeType: 'application/xml',
    buffer: Buffer.from(
      '<score-partwise><part><measure number="0"><attributes><divisions>2</divisions>' +
        '<time><beats>6</beats><beat-type>8</beat-type></time></attributes>' +
        pitch(1) +
        '</measure><measure number="1">' +
        pitch(6, 'start') +
        '</measure><measure number="2"><attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>' +
        pitch(2, 'stop') +
        '<note><rest/><duration>4</duration></note></measure></part></score-partwise>',
    ),
  })
  const editMeter = page.getByRole('button', { name: '编辑曲谱 · 复拍子', exact: true })
  await editMeter.waitFor()
  const original = (await librarySheets(page)).find((s) => s.name === '复拍子.xml')
  await click('快速预览 · 复拍子')
  assert.match(await intro.innerText(), /6\/8/)
  const meterIntro = '跨小节的长音要连贯。'
  await click('编辑介绍')
  await introField.fill(meterIntro)
  await click('保存介绍')
  await introField.waitFor({ state: 'hidden' })
  assert((await intro.innerText()).includes(meterIntro))
  await click('关闭快速预览')
  await click('收藏 复拍子.xml')
  await favorites(2)
  await click('快速预览 · 复拍子')
  assert((await intro.innerText()).includes(meterIntro))
  await click('关闭快速预览')
  assert((await librarySheets(page)).find((s) => s.id === original.id).star)
  const timing = (s) =>
    s.steps.map((n) => [n.bar, n.beats, n.unit, n.start, n.offset, n.length, n.tieIn, n.tieOut])
  assert.equal(original.steps[0].length, 0.5)
  assert.deepEqual(
    original.steps.map((n) => n.beats),
    [6, 6, 3, 3],
  )
  const editor = page.getByRole('region', { name: '曲谱编辑器' })
  const note = (i) => editor.locator('button[data-note="' + i + '"]')
  await editMeter.click()
  await note(2).click()
  await click('升高半音')
  for (const i of [1, 2]) assert.match(await note(i).getAttribute('aria-label'), /C♯4|D♭4/)
  await shot('library-complex-meter')
  await click('更多操作')
  await click('导出与打印')
  const output = page.locator('dialog.phrase-dialog[open]')
  assert.match(await output.getByRole('status').innerText(), /变拍.*3 小节/)
  await output.getByRole('button', { name: '关闭', exact: true }).click()
  await click('保存')
  await editor.getByText('曲谱已保存', { exact: true }).first().waitFor()
  await click('返回上一页')
  const updated = (await librarySheets(page)).find((s) => s.id === original.id)
  assert.deepEqual(timing(updated), timing(original))
  assert.deepEqual(
    updated.steps.map((n) => n.midi),
    [60, 61, 61, null],
  )
  await click('全部曲谱')
  await books.filter({ hasText: '复拍子' }).click()
  await page.locator('.score.on-stand button[data-note="0"]').click()
  await click('编辑曲谱')
  await note(0).and(editor.locator('[aria-current="true"]')).waitFor()
  assert.match(await note(1).getAttribute('aria-label'), /C♯4|D♭4/)
  await click('升高半音')
  await click('保存并返回练习')
  await page.locator('.score-title h2[title="复拍子.xml"]').waitFor()
  await click('查看曲目信息 · 复拍子')
  assert((await songIntro.innerText()).includes(meterIntro))
  await click('关闭曲目信息')
  const revised = (await librarySheets(page)).find((s) => s.id === original.id)
  assert.deepEqual(timing(revised), timing(original))
  assert.deepEqual(
    revised.steps.map((n) => n.midi),
    [61, 61, 61, null],
  )

  // A bundled calibration tone exercises the music navigation without a model or a personal file.
  await page.setViewportSize({ width: 1220, height: 806 })
  await click('本地音乐')
  await page.locator('.music-library input[type=file][multiple]').setInputFiles({
    name: '校准单音.flac',
    ...(await bundledSample('flute-69-normal.flac')),
  })
  await click('仅添加')
  const row = page.locator('.music-row').filter({ hasText: '校准单音' })
  await row.getByRole('button', { name: /更多/ }).click()
  await page.locator('dialog[open]').getByRole('button', { name: '关联曲谱', exact: true }).click()
  await field('关联已有曲谱').selectOption(original.id)
  await click('关联')
  await page
    .locator('dialog[open]')
    .getByRole('button', { name: /复拍子/ })
    .waitFor()
  await page.keyboard.press('Escape')
  await field('关联已有曲谱').waitFor({ state: 'hidden' })

  // Global song lookup must also work before the music workspace has mounted in a new session.
  await page.reload()
  await page.locator('.score-library').waitFor()
  await page.keyboard.press('Meta+k')
  await field('全局搜索').fill('校准单音.flac')
  const hit = page.locator('.command .hit').filter({ hasText: '校准单音' })
  assert.equal(await hit.locator('small').last().innerText(), '音乐')
  await hit.click()
  await page.getByRole('heading', { name: '本地音乐', exact: true }).waitFor()
  await row.and(page.locator('.picked')).waitFor()

  // Returning without selecting a score restores the previous vocal target.
  await click('歌唱练习')
  const vocalSong = page.locator('.vocals .picker select:enabled')
  const previous = await vocalSong.inputValue()
  await click('从本地音乐选择')
  await page
    .locator('#music-actions')
    .getByRole('button', { name: /返回.*歌唱/ })
    .click()
  assert.equal(await vocalSong.inputValue(), previous)
  await click('从本地音乐选择')
  await row.getByRole('button', { name: '关联曲谱', exact: true }).click()
  await page
    .locator('dialog[open]')
    .getByRole('button', { name: /复拍子/ })
    .click()
  assert.equal(await vocalSong.inputValue(), original.id)

  // The reader and score library must both find the same source.
  await click('我的曲谱')
  await click('全部曲谱')
  await books.filter({ hasText: '复拍子' }).click()
  await click('查看曲目信息 · 复拍子')
  const goBack = page.getByRole('button', { name: /返回来源歌曲 · 校准单音/ })
  await goBack.click()
  await page.getByRole('heading', { name: '本地音乐', exact: true }).waitFor()
  await click('我的曲谱')
  await click('全部曲谱')
  await click('更多操作 · 复拍子')
  await goBack.waitFor()
  await click('删除曲谱')
  await click('确认删除曲谱')
  await page.getByRole('button', { name: '确认删除曲谱', exact: true }).waitFor({ state: 'hidden' })
  assert(!(await librarySheets(page)).some((sheet) => sheet.id === original.id))
  const songs = await page.evaluate(async () => {
    const read = (request) =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const db = await read(indexedDB.open('scorealong-local-music'))
    try {
      return (await read(db.transaction('tracks').objectStore('tracks').getAll())).map((row) =>
        JSON.parse(row),
      )
    } finally {
      db.close()
    }
  })
  assert.equal(songs.length, 1)
  assert.equal(songs[0].filename, '校准单音.flac')
  assert.equal(songs[0].original, 'original.flac')
  assert.equal(songs[0].type, 'audio/flac')
  assert.deepEqual(songs[0].links, [])
}
