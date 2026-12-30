import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
export async function toolsSmoke(page, click, shot) {
  const sizes = async (name) => {
    for (const [width, height] of [
      [940, 660],
      [1220, 806],
    ]) {
      await page.setViewportSize({ width, height })
      await shot(name + '-' + width)
      assert(await page.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), name)
    }
  }

  const field = (name) => page.getByLabel(name, { exact: true })
  const savedBooks = page.locator('.score-list li.local .book')
  const wav = await readFile(new URL('../public/samples/harmonica-60-normal.wav', import.meta.url))
  const search = async (term) => {
    await page.keyboard.press('Meta+k')
    await field('全局搜索').fill(term)
    await field('全局搜索').press('Enter')
  }
  const reloadLibrary = async () => {
    await page.reload()
    await page.locator('.score-library').waitFor()
  }

  async function printAndRestore() {
    await click('新建曲谱')
    await field('作品名称').fill('断点恢复测试')
    // Existing calibration fixture: a held note spanning a bar line, then a rest.
    await click('输入简谱')
    await field('数字简谱').fill('(1:4~1) 0')
    await click('确认插入')
    await click('更多操作')
    await click('整曲移调')
    await field('移调半音').fill('2')
    await click('确认移调')
    await reloadLibrary()
    await click('继续编辑')
    assert.equal(await field('作品名称').inputValue(), '断点恢复测试')
    assert.match(await page.locator('.composer button[data-note="0"]').getAttribute('aria-label'), /D4/)
    await click('更多操作')
    await click('导出与打印')
    await page.locator('.output-preview .engraving svg').first().waitFor()
    await page.evaluate(
      () =>
        (window.print = () => {
          // Print both notation layers and preserve the held note.
          const print = document.querySelector('.paperPrint')
          window.printCount = print.querySelectorAll('.vf-stave').length
          window.printLabels = [...print.querySelectorAll('.numbered .digit')].map((e) =>
            e.textContent.trim(),
          )
          window.printHoles = print.querySelectorAll(
            '.harmonica-guide,.tabno,.tab-time,.slide-mark',
          ).length
          window.printHeld = print.querySelectorAll('.paper button.tied').length
          window.printArcs = ['stavetie', 'slur', 'number-tie', 'number-slur'].map(
            (kind) => print.querySelectorAll('.vf-' + kind + ':has(path)').length,
          )
        }),
    )
    await click('打印谱面')
    await page.waitForFunction(() => window.printCount !== undefined)
    assert.deepEqual(
      await page.evaluate(() => [
        window.printCount,
        window.printHeld,
        window.printLabels,
        window.printHoles,
        window.printArcs,
      ]),
      [2, 1, ['1', '1', '0'], 0, [1, 1, 1, 1]],
    )
    await sizes('editor')
    await click('关闭')
    await click('练习')
    await page.locator('dialog.composition-files').getByRole('button', { name: '练习' }).click()
    await page.locator('.score-title h2').filter({ hasText: '断点恢复测试' }).waitFor()
    await reloadLibrary()
    await savedBooks.filter({ hasText: '断点恢复测试' }).waitFor()
  }

  async function scoreTools() {
    await click('全部曲谱')
    await page.getByLabel('曲谱难度').selectOption('高级')
    await page.locator('.tile').filter({ hasText: '平安夜' }).first().click()
    await click('练习工具')
    await click('分段练习')
    await field('分句长度').selectOption('1')
    const sections = page.getByRole('button', { name: /第 .* 段 · 小节/ })
    const single = await sections.count()
    await field('分句长度').selectOption('4')
    assert(single > (await sections.count()))
    await sizes('score-sections')
    await click('返回跟谱控制')
    await click('伴奏')
    await page.getByLabel('选择伴奏音频').setInputFiles({
      name: 'guide.wav',
      mimeType: 'audio/wav',
      buffer: wav,
    })
    // Stretch the short calibration sample to leave time for live controls.
    await field('原速').fill('120')
    await field('原速').press('Tab')
    await field('首拍秒数').fill('0.08')
    await field('首拍秒数').press('Tab')
    await click('返回跟谱控制')
    await field('曲谱练习模式').selectOption('beat')
    await field('跟谱速度').fill('36')
    const track = page.locator('.score audio')
    const pressed = (name) =>
      page.getByRole('button', { name, exact: true }).getAttribute('aria-pressed')
    assert.equal(await pressed('伴奏'), 'true')
    const source = await track.getAttribute('src')
    assert.match(source, /^blob:/)
    await click('示范音')
    await click('伴奏')
    assert.equal(await pressed('伴奏'), 'false')
    assert.equal(await pressed('示范音'), 'true')
    assert.equal(await pressed('节拍器'), 'true')
    await click('节拍器设置')
    await field('预备拍').selectOption('off')
    await click('关闭节拍设置')
    await click('开始练习')
    await page.waitForFunction(() => document.querySelector('.session progress')?.value > 0.25)
    assert(await track.evaluate((a) => a.paused && a.currentTime === 0))
    await click('伴奏')
    await page.waitForFunction(() => {
      const a = document.querySelector('.score audio')
      return a && !a.paused && a.currentTime > 0.1
    })
    await click('伴奏')
    await page.waitForFunction(() => document.querySelector('.score audio')?.paused)
    const stopped = await track.evaluate((a) => a.currentTime)
    assert.equal(await track.getAttribute('src'), source)
    assert.equal(await pressed('示范音'), 'true')
    assert.equal(await pressed('节拍器'), 'true')
    await click('节拍器')
    await click('示范音')
    await click('伴奏')
    await page.waitForFunction((t) => {
      const a = document.querySelector('.score audio')
      return a && !a.paused && a.currentTime > t
    }, stopped)
    assert.equal(await pressed('示范音'), 'false')
    assert.equal(await pressed('节拍器'), 'false')
    assert.equal(await pressed('伴奏'), 'true')
    await click('暂停')
    assert(await track.evaluate((a) => a.paused))
    await click('结束本轮')
    // A first beat offset below the drift threshold must still apply on restart.
    await track.evaluate((a) => {
      a.currentTime = 0
      const play = a.play.bind(a)
      a.play = () => {
        window.backingStart = a.currentTime
        return play()
      }
    })
    await click('开始练习')
    await page.waitForFunction(() => window.backingStart !== undefined)
    assert((await page.evaluate(() => window.backingStart)) >= 0.079)
    await click('结束本轮')
    await click('节拍器')
    await click('开麦评分')
    assert(await page.getByRole('button', { name: '伴奏', exact: true }).isDisabled())
    assert.equal(await track.getAttribute('src'), source)
    await click('开麦评分')
    assert.equal(await pressed('伴奏'), 'true')
    await click('练习工具')
    await click('伴奏与回听')
    await click('移除伴奏')
    assert.equal(await page.locator('.score audio').getAttribute('src'), null)
    const note = (s, chord = '', voice = 1) =>
      '<note>' +
      chord +
      '<pitch><step>' +
      s +
      '</step><octave>4</octave></pitch><duration>1</duration><voice>' +
      voice +
      '</voice><lyric><text>啊</text></lyric></note>'
    const xml =
      '<score-partwise><part><measure number="1"><attributes><divisions>1</divisions></attributes><direction><direction-type><dynamics><mf/></dynamics></direction-type></direction>' +
      note('C') +
      note('E', '<chord/>') +
      '<backup><duration>1</duration></backup>' +
      note('G', '', 2) +
      '</measure></part></score-partwise>'
    const f = { name: '和弦.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) }
    await click('曲谱库')
    await page.getByLabel('选择 MusicXML').setInputFiles(f)
    await click('练习工具')
    await click('伴奏与回听')
    await page.locator('summary').filter({ hasText: '其他声部' }).click()
    await page.getByText('啊 mf', { exact: true }).first().waitFor()
    await page
      .getByText(/改练 声部/)
      .first()
      .waitFor()
    const otherGuide = page.locator('.practice-backing .harmonica-guide')
    await otherGuide.waitFor()
    assert.equal(await otherGuide.textContent(), '7孔吹')
    assert.equal(await page.locator('.reader .harmonica-guide').textContent(), '5孔吹')
    await sizes('parts')
    // The linked part and both ways of promoting it use the same transposition.
    const mode = field('口琴演奏调性')
    await mode.selectOption('custom')
    await field('口琴移调半音').fill('-12')
    await field('口琴移调半音').blur()
    assert.equal(await otherGuide.textContent(), '3孔吹')
    assert.equal(await page.locator('.reader .harmonica-guide').textContent(), '1孔吹')
    await page
      .getByText(/改练 声部/)
      .first()
      .click()
    assert.equal(await field('口琴移调半音').inputValue(), '-12')
    assert.equal(await page.locator('.reader .harmonica-guide').textContent(), '3孔吹')
    await click('练习工具')
    await click('伴奏与回听')
    await field('MIDI 音轨').selectOption('0')
    assert.equal(await field('口琴移调半音').inputValue(), '-12')
    assert.equal(await page.locator('.reader .harmonica-guide').textContent(), '1孔吹')
    await mode.selectOption('c')
    await click('练习工具')
    await click('用副本创作')
    await click('新建副本')
    await page.locator('.composer button[data-note="0"]').click()
    await click('高级编辑')
    assert.equal(await field('和弦附加音').inputValue(), '64')
    assert.equal(await field('歌词').inputValue(), '啊')
    assert.equal(await field('力度').inputValue(), 'mf')
    await field('表情').fill('轻柔')
    await page.locator('summary').filter({ hasText: '附加声部' }).click()
    await click('添加声部')
    await page.getByRole('button', { name: '移除声部 断点恢复测试' }).waitFor()
    await sizes('advanced')
    await click('替换')
    await click('撤销')
    await click('撤销')
    await click('高级编辑')
    assert.equal(await field('表情').inputValue(), '')
    await field('表情').fill('轻柔')
    await click('替换')
    await click('更多操作')
    await click('导出与打印')
    const download = page.waitForEvent('download')
    await click('导出 MusicXML')
    const body = await readFile(await (await download).path(), 'utf8')
    assert.equal(body.match(/<part id=/g)?.length, 2)
    assert(
      body.includes('<chord/>') &&
        body.includes('<text>啊</text>') &&
        body.includes('<words>轻柔</words>'),
    )
    await click('关闭')
    await click('更多操作')
    await click('识别五线谱')
    const png = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 420
      c.height = 160
      const g = c.getContext('2d')
      g.fillStyle = 'white'
      g.fillRect(0, 0, 420, 160)
      g.fillStyle = 'black'
      for (let i = 0; i < 5; i++) g.fillRect(10, 50 + i * 12, 400, 1)
      g.beginPath()
      g.ellipse(90, 98, 8, 5, -0.25, 0, 7)
      g.fill()
      g.fillRect(96, 59, 2, 39)
      return c.toDataURL().split(',')[1]
    })
    await page
      .getByLabel('扫描谱面')
      .setInputFiles({ name: 'staff.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
    await click('追加校对结果')
    await page.getByText(/已追加到可编辑草稿/).waitFor()
    await click('关闭')
    await page.locator('.composer button[data-note="1"]').waitFor()
    await click('返回上一页')
    await click('曲谱库')
    await page.getByLabel('批量选择曲谱').setInputFiles([f])
    await page.getByText('已入库 1 份').waitFor()
    await field('分级筛选').fill('和弦')
    await savedBooks.filter({ hasText: '和弦' }).waitFor()
    await click('批量管理')
    await click('全选筛选结果')
    await field('批量标签').fill('练习组')
    await click('添加标签')
    await page.getByText('标签已更新 · 1 份').waitFor()
    await field('分级筛选').fill('练习组')
    await savedBooks.filter({ hasText: '和弦' }).waitFor()
    await reloadLibrary()
  }

  async function recordings() {
    await page.getByLabel('选择 MusicXML').setInputFiles({
      name: '单音检查.xml',
      mimeType: 'application/xml',
      buffer: Buffer.from(
        '<score-partwise><part><measure number="0"><attributes><divisions>1</divisions></attributes><note><rest/><duration>1</duration></note></measure><measure number="7"><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>',
      ),
    })
    await click('保存曲谱')
    await page.getByText(/曲谱已保存/).waitFor()
    await click('练习工具')
    await click('录音回放')
    for (const name of ['one.wav', 'two.wav']) {
      await page
        .locator('.recorder input[type=file]')
        .setInputFiles({ name, buffer: wav, mimeType: 'audio/wav' })
      await page.waitForFunction(
        (name) => document.querySelector('[aria-label="录音名"]')?.value === name,
        name,
      )
      await page.getByText(/在上方关联曲谱/).waitFor()
      await field('同步曲谱').selectOption({ label: '单音检查.xml' })
      await click('保存演奏')
      await page.getByText('已保存到本机录音库。').waitFor()
    }
    await page.locator('summary').filter({ hasText: '多轨录音台' }).click()
    await page
      .locator('details')
      .filter({ hasText: '多轨录音台' })
      .locator('input[type=checkbox]')
      .first()
      .check()
    await click('同步回听')
    await click('停止多轨')
    const comments = page.locator('.take-review .commentary')
    await field('对应起始小节').selectOption('1')
    await page.locator('.strip3').getByText('第 7 小节').waitFor()
    await field('对比同曲录音').selectOption({ index: 1 })
    await click('分析演奏')
    await page.getByText(/本次与对比录音相差/).waitFor()
    assert.equal(await comments.count(), 2)
    const labels = await page.locator('.review-body > b').allTextContents()
    assert.match(labels[0], /^当前录音 · two.wav/)
    assert.match(labels[1], /^对比录音 · one.wav/)
    await page.locator('.take-review .listen').click()
    await click('暂停回听')
    await click('全段')
    const wait = page.waitForEvent('download')
    await click('导出演奏报告')
    const download = await wait
    assert(download.suggestedFilename().endsWith('.txt'))
    const text = await readFile(await download.path(), 'utf8')
    assert.equal(text.match(/演奏点评 · /g)?.length, 2)
    assert.equal(text.match(/从第 7 小节开始/g)?.length, 2)
    assert.match(text, /当前录音 · two.wav[\s\S]+对比录音 · one.wav/)
    await page.locator('.take-review').evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await sizes('multitrack')
    await field('录音同步速度').fill('100')
    assert.equal(await comments.count(), 0)
    await click('分析演奏')
    await page.getByText(/只在速度、覆盖范围相同/).waitFor()
    await field('录音同步速度').fill('80')
    await click('分析演奏')
    await comments.first().waitFor()
    await field('对应起始小节').selectOption('0')
    assert.equal(await comments.count(), 0)
    await field('对应起始小节').selectOption('1')
    await field('对比同曲录音').selectOption({ index: 0 })
    await click('分析演奏')
    await comments.first().waitFor()
    assert.equal(await comments.count(), 1)
    await field('回放位置').press('ArrowRight')
    await click('第 1 拍从这里开始')
    assert.equal(await comments.count(), 0)
    await click('撤销修改')
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const c = (window.recordCtx = new AudioContext())
        await c.resume()
        const dest = c.createMediaStreamDestination()
        const tone = c.createOscillator()
        tone.connect(dest)
        tone.start()
        window.mic = dest.stream.getAudioTracks()[0]
        return dest.stream
      }
    })
    await click('跟录新轨')
    await page
      .getByText(/^[12]\.\d 秒$/)
      .first()
      .waitFor()
    await click('结束并回听')
    assert.equal(await page.evaluate(() => window.mic.readyState), 'ended')
    await page.evaluate(() => window.recordCtx.close())
    await click('保存演奏')
    await page.getByText(/本机保存 3 条/).waitFor()
    const title = page.getByLabel('录音名')
    const savedTitle = await title.inputValue()
    await title.fill('未保存的标题')
    await search('乐理百科')
    await page.getByRole('dialog', { name: '有未保存的内容' }).waitFor()
    await shot('draft-protection')
    await page.keyboard.press('Escape')
    assert.equal(await title.inputValue(), '未保存的标题')
    await click('撤销修改')
    assert.equal(await title.inputValue(), savedTitle)
    await click('截取 A/B 副本')
    await page.getByText(/已生成独立草稿/).waitFor()
    await click('虚拟乐器')
    await click('放弃并离开')
  }

  async function reedRoundRobin() {
    // An ordinary written middle C should trigger custom samples for hole 5.
    const middle = await readFile(new URL('../public/samples/harmonica-72-normal.wav', import.meta.url))
    await click('偏好设置')
    await click('音色采集')
    await page.getByText('批量补录 · 逐孔音频').click()
    await page.getByLabel('批量选择口琴录音').setInputFiles(
      ['05-吹-松-自然-1.wav', '05-blow-out-normal-2.wav', 'bad.wav'].map((name) => ({
        name,
        buffer: middle,
        mimeType: 'audio/wav',
      })),
    )
    await page.getByText(/可导入 2 条/).waitFor()
    await click('确认追加到音色库')
    await page.getByText(/已追加轮换录音/).waitFor()
    await sizes('reed-batch')
    await page.evaluate(() => {
      const start = AudioBufferSourceNode.prototype.start
      window.sampleBuffers = []
      AudioBufferSourceNode.prototype.start = function (...args) {
        window.sampleBuffers.push(this.buffer)
        return start.apply(this, args)
      }
    })
    await click('我的曲谱')
    await click('全部曲谱')
    await page.locator('button.tile').filter({ hasText: '小星星变奏曲' }).first().click()
    await field('跟谱对象').selectOption('harmonica')
    await click('试听选段示范')
    await page.waitForFunction(() => window.sampleBuffers.length >= 2)
    assert(await page.evaluate(() => window.sampleBuffers[0] !== window.sampleBuffers[1]))
    await click('停止示范')
    await reloadLibrary()
  }

  async function diagnostics() {
    await click('虚拟乐器')
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const ctx = (window.diagnosticCtx = new AudioContext())
        await ctx.resume()
        const dest = ctx.createMediaStreamDestination(),
          osc = ctx.createOscillator()
        osc.connect(dest)
        osc.start(ctx.currentTime + 1.4)
        window.line = dest.stream.getAudioTracks()[0]
        return dest.stream
      }
    })
    await click('开启麦克风')
    await page.locator('.inputScope summary').click()
    await page
      .getByText(/估计信噪比/)
      .first()
      .waitFor()
    await sizes('diagnostics')
    await click('关闭麦克风')
    assert.equal(await page.evaluate(() => window.line.readyState), 'ended')
    await page.evaluate(() => window.diagnosticCtx.close())
    await search('录音回放')
    // An already dispatched disconnect from a cancelled calibration must
    // not terminate the user's next recording.
    await click('测量往返延迟')
    await page.getByText(/^校准中 ·/).waitFor()
    await page.evaluate(() => {
      window.staleEnd = window.line.onended
    })
    await click('取消操作')
    await page.evaluate(() => window.diagnosticCtx.close())
    await click('开始演奏录音')
    await page.getByRole('button', { name: '结束并回听' }).waitFor()
    await page.evaluate(() => window.staleEnd())
    await page
      .getByText(/^[12]\.\d 秒$/)
      .first()
      .waitFor()
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      delete document.hidden
    })
    await page.getByLabel('录音名').waitFor()
    assert.equal(await page.evaluate(() => window.line.readyState), 'ended')
    await page.evaluate(() => window.diagnosticCtx.close())
    await click('我的曲谱')
    await click('留在此页')
    await page.getByLabel('录音名').waitFor()
    await click('我的曲谱')
    await click('放弃并离开')
  }

  async function backup() {
    // Mock native file I/O only. WebCrypto, persisted preferences and the
    // round trip through the browser's isolated IndexedDB are real.
    await page.evaluate(() => {
      window.isTauri = true
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd === 'check_github_update') return { version: null, published: true, manual: false }
          if (cmd === 'history') return []
          if (cmd === 'restore_backup') return [0, JSON.parse(args.source).preferences]
          if (cmd === 'save_vault') {
            window.backup = Array.from(args)
            return 'test.msvault'
          }
          throw Error(cmd)
        },
      }
    })
    await click('偏好设置')
    await page.getByLabel('标准音 A4').selectOption('442')
    await page.getByLabel('音准容差').selectOption('35')
    await page.locator('.full summary').click()
    for (const name of ['备份或恢复口令', '再次输入口令'])
      await page.getByLabel(name).fill('mock-passphrase')
    await click('开启每日加密备份')
    await page.getByText(/上次自动备份/).waitFor({ timeout: 15000 })
    const bytes = Buffer.from(await page.evaluate(() => window.backup))
    assert.equal(bytes.subarray(0, 8).toString(), 'MSVAULT2')
    await click('停用自动备份')
    await page.getByLabel('标准音 A4').selectOption('440')
    await page.getByLabel('音准容差').selectOption('25')
    await page
      .locator('.full input[type=file]')
      .setInputFiles({ name: 'wrong.msvault', mimeType: 'application/octet-stream', buffer: bytes })
    await page.getByLabel('备份或恢复口令').fill('wrong-password')
    await click('确认完整恢复')
    await page.getByText(/恢复未完成/).waitFor()
    assert.equal(await page.getByLabel('标准音 A4').inputValue(), '440')
    await sizes('vault')
    await page.getByLabel('备份或恢复口令').fill('mock-passphrase')
    page.once('dialog', (d) => d.accept())
    await Promise.all([page.waitForEvent('load', { timeout: 15000 }), click('确认完整恢复')])
    await savedBooks.filter({ hasText: '断点恢复测试' }).waitFor()
    await click('偏好设置')
    assert.equal(await page.getByLabel('标准音 A4').inputValue(), '442')
    assert.equal(await page.getByLabel('音准容差').inputValue(), '35')
    await page.getByLabel('标准音 A4').selectOption('440')
    await page.getByLabel('音准容差').selectOption('25')
    await click('我的曲谱')
  }

  async function instruments() {
    await click('虚拟乐器')
    await click('钢琴')
    await page.getByLabel('钢琴分手').selectOption('反向双手')
    await click('开始指法练习')
    const finger = page.locator('.hands .strip3 .now')
    const start = await finger.innerText()
    await click('下一个指法')
    assert.notEqual(await finger.innerText(), start)
    await page.getByText('MIDI 曲谱跟练与和弦识别').click()
    await click('开始专项跟练')
    const previous = page.getByRole('button', { name: '上一组', exact: true })
    assert(await previous.isDisabled())
    await click('下一组')
    await page.locator('.along').getByText('2 / ', { exact: false }).first().waitFor()
    await sizes('midi-follow')
    await previous.click()
    assert(await previous.isDisabled())
    await click('停止专项跟练')
    await page.evaluate(() => {
      window.isTauri = true
      window.keyboard = { device: 0, down: [], held: [], pedal: false, velocity: {} }
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd, args) => {
          if (cmd === 'midi_sources') return [[1, '模拟输入']]
          if (cmd === 'midi_connect') {
            window.keyboard.device = args.id
            return
          }
          if (cmd === 'midi_state') return structuredClone(window.keyboard)
          throw Error(cmd)
        },
      }
    })
    await click('刷新设备')
    await page.getByLabel('MIDI 输入设备').selectOption('1')
    await page.waitForFunction(() => window.keyboard.device === 1)
    await click('开始专项跟练')
    assert.equal(await previous.count(), 0)
    await page.evaluate(() => Object.assign(window.keyboard, { down: [60], velocity: { 60: 72 } }))
    await page.locator('.along').getByText('2 / ', { exact: false }).first().waitFor()
    await page.evaluate(() =>
      Object.assign(window.keyboard, { down: [64, 67, 72], velocity: { 64: 60, 67: 71, 72: 84 } }),
    )
    await page
      .locator('.along')
      .getByText(/大三和弦 · 第一转位/)
      .waitFor()
    await click('停止专项跟练')
    await click('88 键')
    await page.evaluate(() =>
      Object.assign(window.keyboard, {
        down: [21, 108],
        held: [22],
        pedal: true,
        velocity: { 21: 74, 108: 81 },
      }),
    )
    const piano = page.locator('.instrument .keys')
    await piano.locator('button.black.sustained[aria-label="A♯0"]').waitFor()
    assert.deepEqual(
      await piano
        .locator('button.pressed')
        .evaluateAll((keys) => keys.map((b) => b.getAttribute('aria-label'))),
      ['A0', 'C8'],
    )
    await page.getByLabel('MIDI 输入设备').selectOption('0')
    await page.waitForFunction(() => window.keyboard.device === 0)
    await piano.locator('.pressed, .sustained').first().waitFor({ state: 'detached' })
    await click('吉他')
    await click('开始换和弦')
    await click('确认换位 0/8')
    await page.getByRole('button', { name: '确认换位 1/8' }).waitFor()
    await page.getByText('六线谱曲目跟练').click()
    await click('开始专项跟练')
    await page.locator('.along .strip3 .now').first().waitFor()
    await sizes('guitar-follow')
    await click('停止专项跟练')
    await page.evaluate(() => {
      window.isTauri = false
      navigator.mediaDevices.getUserMedia = async () => {
        const c = (window.strumCtx = new AudioContext())
        await c.resume()
        const dest = c.createMediaStreamDestination(),
          gain = c.createGain(),
          osc = c.createOscillator()
        osc.connect(gain).connect(dest)
        gain.gain.value = 0
        osc.start()
        for (let n = 0; n < 16; n++) {
          const at = c.currentTime + 1.1 + (n * 30) / 72
          gain.gain.setValueAtTime(0.2, at)
          gain.gain.setValueAtTime(0, at + 0.06)
        }
        window.strum = dest.stream.getAudioTracks()[0]
        return dest.stream
      }
    })
    await page.getByLabel('麦克风分析扫弦起音').check()
    await click('跟拍扫弦')
    await page.getByText(/扫弦节奏 .*平均偏移/).waitFor({ timeout: 11000 })
    assert.equal(await page.evaluate(() => window.strum.readyState), 'ended')
    await page.evaluate(() => window.strumCtx.close())
    await reloadLibrary()
  }

  async function desktop() {
    await sizes('night')
    await click('切换浅色')
    await sizes('day')
    await click('切换深色')
    await click('沉浸练习')
    await sizes('focus')
    await click('退出沉浸')
    await click('使用指南')
    await page.getByRole('button', { name: '打开我的曲谱' }).waitFor()
    await click('关闭面板')
    await page.keyboard.press('Meta+k')
    await page.getByLabel('全局搜索').fill('平安夜')
    await sizes('search')
    await page.keyboard.press('Enter')
    await page.locator('h2').filter({ hasText: '平安夜' }).first().waitFor()
    await page.addInitScript(() => {
      window.isTauri = true
      window.githubChecks = 0
      window.__TAURI_INTERNALS__ = {
        invoke: async (cmd) => {
          if (cmd === 'verifying') return false
          if (cmd === 'check_github_update') {
            window.githubChecks++
            return { version: null, published: true, manual: false }
          }
          throw Error(cmd)
        },
      }
    })
    await page.reload()
    await page.locator('.desktop .score-library').waitFor()
    assert.equal(await page.evaluate(() => window.githubChecks), 0)
    for (const [width, height] of [
      [940, 660],
      [1220, 781],
      [1220, 806],
      [1728, 1117],
    ]) {
      await page.setViewportSize({ width, height })
      const safe = async () =>
        assert.deepEqual(
          await page.evaluate(() => {
            const problems = []
            const main = document.querySelector('main')
            const aside = document.querySelector('aside')
            for (const el of document.querySelectorAll(
              'aside button, .brand, header button, .tone-picker, h1',
            )) {
              const rect = el.getBoundingClientRect()
              if (!rect.width) continue
              if (
                (rect.left < 102 && rect.top < 53) ||
                rect.right > innerWidth + 1 ||
                rect.bottom > innerHeight + 1
              )
                problems.push(el.textContent.trim() || el.title)
            }
            if (main.scrollWidth > main.clientWidth + 1 || aside.scrollHeight > aside.clientHeight + 1)
              problems.push('overflow')
            if (document.querySelector('header').dataset.tauriDragRegion !== 'deep')
              problems.push('drag')
            return problems
          }),
          [],
          String(width),
        )
      await page.locator('.score-library').waitFor()
      await safe()
      await shot('window-' + width + '-' + height)
      await click('收起侧栏')
      await safe()
      await click('展开侧栏')
      await click('沉浸练习')
      await safe()
      await page.keyboard.press('Escape')
      await click('偏好设置')
      await page.locator('main').evaluate((el) => (el.scrollTop = el.scrollHeight))
      assert.equal(await page.locator('header').evaluate((el) => el.getBoundingClientRect().top), 0)
      await click('我的曲谱')
    }
    assert.equal(await page.evaluate(() => window.githubChecks), 0)
  }

  await printAndRestore()
  await backup()
  await scoreTools()
  await recordings()
  await reedRoundRobin()
  await diagnostics()
  await instruments()
  await desktop()
  // Saved documents should survive reloads. Following a score, measuring
  // strums or comparing two recorded takes must not create practice logs.
  const stored = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('studio-learning')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const records = db.transaction('items').objectStore('items').getAll()
    db.close()
    return new Promise((resolve, reject) => {
      records.onsuccess = () => resolve(records.result.map(({ kind }) => kind).sort())
      records.onerror = () => reject(records.error)
    })
  })
  assert.deepEqual(stored, ['sheet', 'sheet', 'sheet', 'tape', 'tape', 'tape'])
}
