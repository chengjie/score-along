# 开发说明

[项目首页](../README.md) · [分支、提交与合并](../CONTRIBUTING.md) · [使用指南](guide.md) · [版本、签名与升级](../RELEASE.md) · [界面约定](../UI.md)

## 本地运行

推荐在 Apple Silicon Mac 上使用稳定版 Rust、Xcode 命令行工具和 Node.js 24。前端采用 Vue 3、TypeScript 和 Vite，桌面层采用 Tauri 2。运行时无需在线账户。首次构建会下载 npm、Cargo 依赖和 ONNX Runtime，预留足够磁盘空间。无需检出其他参考仓库。

```sh
npm ci --ignore-scripts
npm run mac:dev
```

前端预览命令为 `npm run dev`，使用本机 1420 端口。开发和正式构建使用同一应用标识。如果已有重要资料，测试前请做[完整备份](guide.md#备份和迁移)。自动化界面测试使用独立浏览器环境和模拟设备。不要把日常曲库当作测试夹具。

## 应用图标

[矢量源文件](../public/mark.svg)用于浏览器标签页和应用侧栏。五条谱线从音符背后穿过，符杆兼作播放光标，薄荷绿色的播放标志与符杆相连。Mac 版使用同一设计导出的 [PNG](../src-tauri/icons/icon.png) 和 [ICNS](../src-tauri/icons/icon.icns)。

普通构建使用仓库中已有的图标。如需修改，在 Mac 上准备 `librsvg` 提供的 `rsvg-convert` 和系统自带的 `iconutil`，编辑 SVG 后运行 `npm run icons`，一并提交两个生成文件。图标集涵盖 16、32、128、256 和 512 点的标准与双倍分辨率。

## 代码入口

| 目录或文件 | 职责 |
| --- | --- |
| [i18n](../src/i18n)、[LanguagePanel.vue](../src/components/LanguagePanel.vue) 和 [语言包](../language-packs/README.md) | 校验本地 JSON、保存语言偏好、同步窗口和提供译文 |
| [App.vue](../src/App.vue) | 工作区切换、快捷键与未保存提示 |
| [ScoreLibrary.vue](../src/components/ScoreLibrary.vue) 和 [ScorePractice.vue](../src/components/ScorePractice.vue) | 选曲、读谱和演奏入口 |
| [scoreModes.ts](../src/learning/scoreModes.ts) 和 [ScoreJudge.vue](../src/components/ScoreJudge.vue) | 自由读谱、逐音练习、跟谱练习和提速训练，按模式决定麦克风用途与评分方式 |
| [ScoreTransport.vue](../src/components/ScoreTransport.vue)、[PracticeSettings.vue](../src/components/PracticeSettings.vue) 和 [PracticeTools.vue](../src/components/PracticeTools.vue) | 跟谱练习、分句慢练和专项练习共用底栏，练习工具浮在谱面上，可左右停靠 |
| [ScoreLibrary.vue](../src/components/ScoreLibrary.vue)、[LibraryDrafts.vue](../src/components/LibraryDrafts.vue) 和 [LibraryActions.vue](../src/components/LibraryActions.vue) | 管理全部曲谱、收藏、未完成草稿和曲库版本 |
| [RevisionEditor.vue](../src/components/RevisionEditor.vue) 和 [compositionMapping.ts](../src/learning/compositionMapping.ts) | 编辑器内的单音快捷栏、练习位置和书签映射。复杂曲谱通过原始小节和 reviseScore 重排 |
| [scoreFiles.ts](../src/learning/scoreFiles.ts) 和 [scoreRevision.ts](../src/learning/scoreRevision.ts) | 曲谱导入，编辑后重排小节和选段 |
| [Composer.vue](../src/components/Composer.vue)、[composition.ts](../src/learning/composition.ts) 和 [compositionPlayback.ts](../src/learning/compositionPlayback.ts) | 曲库和演奏练习共用的编辑器、统一草稿、跨小节音符映射和选段循环试听 |
| [compositionPhrases.ts](../src/learning/compositionPhrases.ts)、[compositionSource.ts](../src/learning/compositionSource.ts)、[compositionInstruments.ts](../src/learning/compositionInstruments.ts) | 乐句操作与移调、练习选段复制及可演奏位置 |
| [CompositionHarmony.vue](../src/components/CompositionHarmony.vue)、[compositionHarmony.ts](../src/learning/compositionHarmony.ts) 和 [compositionHarmonyAudio.ts](../src/learning/compositionHarmonyAudio.ts) | 和弦标记保存在音符或延音分段上。临时和声按播放范围计算，与旋律共用时钟、独立调音量，不写入谱中附加音 |
| [ScoreEditor.vue](../src/components/ScoreEditor.vue) 和 [compositionAdvanced.ts](../src/learning/compositionAdvanced.ts) | 创作内的高级编辑面板，单音、表情和附加声部共用主谱撤销记录 |
| [compositionLegacy.ts](../src/learning/compositionLegacy.ts) 和 [useComposition.ts](../src/learning/useComposition.ts) | 保留旧编辑草稿，兼容 v1 创作草稿，按曲库编号和版本检查更新冲突 |
| [ScoreOutput.vue](../src/components/ScoreOutput.vue) | 创作中的多声部 MusicXML 导出及主旋律打印 |
| [useScoreCursor.ts](../src/learning/useScoreCursor.ts)、[ScorePaper.vue](../src/components/ScorePaper.vue) 和 [paperWindow.ts](../src/learning/paperWindow.ts) | 分离播放帧与拍点显示。长谱根据可视范围挂载谱行，用实测行高替代估算值 |
| [scoreMeter.ts](../src/learning/scoreMeter.ts) 和 [scorePlayback.ts](../src/learning/scorePlayback.ts) | 预备拍、变拍、分拍、循环及示范音与节拍器的独立播放 |
| [MetronomeTool.vue](../src/components/MetronomeTool.vue)、[metronome.ts](../src/learning/metronome.ts) 和 [metronome.rs](../src-tauri/src/metronome.rs) | 独立节拍器、进阶练习、音频时钟和 Mac 置顶迷你条 |
| [EarTraining.vue](../src/components/EarTraining.vue)、[earTraining.ts](../src/learning/earTraining.ts)、[useEarTraining.ts](../src/learning/useEarTraining.ts) 和 [earPlayback.ts](../src/learning/earPlayback.ts) | 三类听辨的出题、试音、首答和对比回听。题目以 MIDI 起音和数字选项表示 |
| [earReview.ts](../src/learning/earReview.ts)、[earStats.ts](../src/learning/earStats.ts) 和 [EarHistory.vue](../src/components/EarHistory.vue) | 每轮一条版本化 earReview，复用本机存储和完整备份。仅自由和每日首答用于薄弱项分析，旧 ear 只导入 |
| [follow.ts](../src/learning/follow.ts)、[critique.ts](../src/learning/critique.ts) 和 [review.ts](../src/learning/review.ts) | 时间对齐、演奏点评与录音分析 |
| [practiceReview.ts](../src/learning/practiceReview.ts)、[usePracticeHistory.ts](../src/learning/usePracticeHistory.ts)、[reviewAnalysis.ts](../src/learning/reviewAnalysis.ts) 和 [reviewAudio.ts](../src/learning/reviewAudio.ts) | 谱本识别、评分记录、同条件对比、长期弱点和对照回听 |
| [VocalStudio.vue](../src/components/VocalStudio.vue) 和 [vocal](../src-tauri/src/vocal) | 歌唱、轻量分析与可选模型 |
| [audio.ts](../src/audio.ts) 和 [samples.ts](../src/samples.ts) | 麦克风生命周期、单音检测和采样播放 |
| [shelf.ts](../src/learning/shelf.ts)、[archive.ts](../src/learning/archive.ts) 和 [storage.rs](../src-tauri/src/storage.rs) | 曲库、完整备份、SQLite 存储和旧数据兼容 |
| [main.rs](../src-tauri/src/main.rs)、[update.rs](../src-tauri/src/update.rs)、[github.rs](../src-tauri/src/update/github.rs)、[updates.ts](../src/updates.ts) 和 [UpdatePanel.vue](../src/components/UpdatePanel.vue) | 桌面应用启动时在后台检查 GitHub Releases。用户确认后下载更新，显示进度、验证签名并安装。更新包要求和回退方法见[发布说明](../RELEASE.md#软件更新) |

读取旧版 `studio.score.rhythm.v1` 偏好时，`readRhythm` 将 `mode: 'demo'` 映射到 `mode: 'beat'` 和 `demoEnabled: true`。示范音与节拍声分别由 `demoEnabled` 和 `audible` 控制。

## 界面文案

简体中文（默认）、英文和繁体中文的 [JSON 文件](../language-packs/README.md) 均随应用内置。导入的自定义译文优先显示，缺失词条按相同语言标记查找内置译文。没有对应内置包时使用内置简体中文。恢复内置版本只移除该语言的自定义包，保留当前语言选择。

新文案使用稳定的分组和键名，在三个 JSON 文件中同时添加。通过 `tr('navigation.library')` 或含命名占位符的完整句子取词。历史记录、乐器参数和实际选项值保持稳定，`uiLabel` 仅用于显示既有的应用枚举。用户输入和导入曲谱的原文直接显示。导入的语言包与语言选择单独保存在 `studio.languages.v1`，不加入备份白名单。

运行 `npm test -- tests/languagePacks.test.ts tests/nativeMessages.test.ts` 核对词条、占位符和原生提示。运行 `npm run build` 后用 `SCOREALONG_SLICE=languages node scripts/smoke.mjs` 检查导入、替换、删除、重启、跨窗口切换和两种窗口尺寸。

## 测试与发布前检查

| 命令 | 检查范围 |
| --- | --- |
| `npm run check` | 单元测试、Vue 类型、生产构建和常规 Rust 测试 |
| `npm run check:public` | 在 Git 仓库中检查版本、许可文件、采样清单与常见敏感文件，不读取已忽略的文件 |
| `npm run test:ui` | 构建前端后，在隔离页面检查主要操作和旧数据兼容 |
| `npm run test:features` | 在最近一次前端构建上运行全部专项界面检查 |
| `SCOREALONG_SLICE=platform node scripts/smoke.mjs` | 模拟 GitHub 更新，检查安装确认、下载进度、缺包与验签失败提示，以及完整备份和恢复 |
| `SCOREALONG_SLICE=earTraining node scripts/smoke.mjs` | 验证采样、同起音对比、切页停音、分轮存储与重试、薄弱专项、自选范围、两种窗口和无开麦 |
| `SCOREALONG_SLICE=steadyControls node scripts/smoke.mjs` | 检查演奏页切换状态后控件是否对齐，连续点击「下一句」是否仍命中同一按钮 |
| `SCOREALONG_SLICE=editorLibrary node scripts/smoke.mjs` | 验收草稿检索与续写、原谱状态、重命名、另存、导出、删除与版本冲突 |
| `SCOREALONG_SLICE=revision node scripts/smoke.mjs` | 验收练习进入统一编辑器、保存失败恢复、原位返回与书签重排，其他分组见 [package.json](../package.json) |
| `SCOREALONG_SLICE=creation node scripts/smoke.mjs` | 两种旧草稿同时恢复、高级编辑、原谱更新与另存、导入和紧凑布局 |
| `SCOREALONG_SLICE=composition node scripts/smoke.mjs` | 验证三种乐器、双谱与延音、简谱插入、乐句编辑与试听、导出打印、草稿恢复和练习互返 |
| `SCOREALONG_SLICE=harmony node scripts/smoke.mjs` | 验证试配与取消、和弦随休止和乐句编辑、播放中开关与音量、打印及 MusicXML 重新导入创作 |
| `SCOREALONG_SLICE=compositionAcceptance node scripts/smoke.mjs` | 验证三件乐器切换、两种口琴末孔、跨行选段、小窗键盘、简谱报错定位、同名与分类冲突、草稿重试和恢复 |
| `SCOREALONG_SLICE=harmonicaNotation node scripts/smoke.mjs` | 验证口琴实音写入、换乐器、三种调性的口琴谱与迷你口琴、示范采样音高、模拟跟奏评分和旧版 MusicXML 往返 |
| `SCOREALONG_SLICE=registerMigration node scripts/smoke.mjs` | 以旧版曲库和草稿验证转换、重复打开、模拟跟奏、历史成绩对比与录音关联 |
| `SCOREALONG_SLICE=compositionReturn node scripts/smoke.mjs` | 从练习第 5–6 小节复制并试练，核对返回后的临时选段、原速度、循环、书签、收藏和评分，检查未申请麦克风 |
| `node scripts/score-reading-benchmark.mjs` | 在最近一次前端构建上，用 5000 个休止符测量首屏挂载行数、连续翻 8 页的行尺寸读取次数与逐音移动耗时 |
| `node scripts/worklet-smoke.mjs` | 用模拟音频单独验证 AudioWorklet 路径 |
| `npm run mac:build` | 构建 Mac 应用，生成第三方声明并校验本机模型 |
| `bash scripts/verify-mac.sh` | 检查版本、代码签名、内置许可和原生 WebView 启动 |
| `bash scripts/release.sh --check` | 在本地核对发布信息和签名配置，不上传 |

首次跑浏览器测试需要 `npx playwright install chromium`，也可将 `CHROME_PATH` 指向兼容的 Chromium。音频和 MIDI 测试使用模拟输入，实际麦克风、乐器和设备延迟需要另行验证。

比较读谱性能时，用同一浏览器分别执行 `npm run build` 和 `node scripts/score-reading-benchmark.mjs`。脚本在 940×660 窗口下独立运行三次。每次先预热，再测五组各 100 次左右键交替移动，取中位数。耗时包括按键处理、Vue 更新和光标核对，不含浏览器绘制。行尺寸读取次数统计代码对行位置或高度的查询，不能直接推算浏览器布局耗时。

界面测试通过本机回环地址和临时端口加载构建产物，确保浏览器音频线程能读取 `reed-input.js`。修改判分或录音流程时，先运行 `npm run test:ui` 构建，再用 `SCOREALONG_SLICE=分组名 node scripts/smoke.mjs` 复测。

- [`practiceSound`](../scripts/practice-sound-smoke.mjs) 在音量控制之后用 Web Audio 分析器检测输出。覆盖静音后调高音量、慢练预备时开启节拍、单独恢复示范声和伴奏面板空格启动。
- [`steadyControls`](../scripts/steady-controls-smoke.mjs) 在 940×660、1220×806 和 1896×1000 下比较顶栏、谱面、底栏及各控件的位置和尺寸，覆盖选段、播放、暂停、麦克风授权拒绝和分句慢练。用相同坐标连续点「下一句」，验证控件不会换位。`practiceTools` 另检查工具浮层左右停靠、专项预览及开始练习时谱面和主按钮的位置。
- `register`、`rhythm`、`import` 的评分阶段用 Playwright 时钟逐帧推进，模拟波形仍通过应用的音高检测和判分。单独开启「录音」后，同步录音复用评分收到的原始音频块，按已补偿设备延迟的首拍截取。`import` 核对单次开麦、休止和尾音、回放与手动入库，`register` 覆盖输入中断和离开保护，`rhythm` 检查授权拒绝及自动提速前的录音速度。
- `practiceHistory` 检查练习回顾。评分单独存为 `practiceReview`，完整备份保留记录和谱本标识。旧 `performance` 缺少谱本标识，可随备份恢复，不参与对比。自动记录按曲谱在本机开启，恢复备份时不改变该选择。
- 1=C 时，谱面中音 1 固定为 MIDI 60。创作时口琴输入从实音减 12。演奏时由 [harmonicaPractice.ts](../src/learning/harmonicaPractice.ts) 按首调一次计算全曲偏移。C 调将开头的中音 1 映射到 MIDI 72，原调沿用口琴八度基准，自定义在原调基础上加减半音。孔谱和示范使用实奏副本，评分在原谱上应用同一偏移。录音和评分的 `harmonicaShift` 保存相对谱面的总偏移，缺省值仍为 0。
- 仅旧版显式标记 `tonicOctave: 5` 的谱和草稿需要转换。[scoreRegister.ts](../src/learning/scoreRegister.ts) 检查各声部，无法无损转换时保留原基准。[registerMigration.ts](../src/learning/registerMigration.ts) 在同一事务中更新曲谱、匹配旧谱版本的口琴评分和关联录音，备份恢复也使用相同规则。
- `metronome` 检查独立节拍器的出声间隔、逐拍设置、主题、迷你条和跟奏互斥。Mac 启动检查另验证置顶窗口的尺寸、通信及关闭。
- `capture` 会检查实际使用的 AudioWorklet，在录音处理器连接后才开始送入测试音，覆盖延迟授权、底噪校准、短录音和取消。断言失败时先查看采集状态与电平。
- `sample` 和 `node scripts/worklet-smoke.mjs` 另用浏览器振荡器验证音频流传输。后者还禁止回退到 ScriptProcessor，以便发现 AudioWorklet 路径异常。

[持续集成](../.github/workflows/check.yml)在 [macOS 运行器](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)上使用 [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1) 和 [setup-node](https://github.com/actions/setup-node/releases/tag/v7.2.0)。只读检出，按锁文件构建、测试和检查本地应用，不上传应用或发布版本。

## 可选的歌唱分析模型

仓库只包含[模型校验清单](../src-tauri/vocal-models.json)与推理代码。未准备模型时使用轻量分析。若已取得有权使用的 [OnKey 0.3.6 arm64 归档](https://github.com/dsmurrell/onkey/releases/tag/v0.3.6) 和[对应的 CREPE Tiny 文件](https://github.com/dsmurrell/onkey/blob/d5d90f61a3083001e71daa08bfb84bf949714bf1/src-tauri/models/crepe-tiny.onnx)，可在项目根目录执行以下命令，替换示例路径。

```sh
node scripts/vocal-models.mjs --import /path/to/OnKey_0.3.6_arm64.app.tar.gz /path/to/crepe-tiny.onnx
node scripts/vocal-models.mjs --verify
npm run mac:build
bash scripts/verify-mac.sh --voice
```

导入脚本仅从本地读取数据，校验归档和八个文件的长度与 SHA-256，不执行来源应用。模型保存在 `src-tauri/models/`，本机构建会将其中的资源打进应用。不要把这个目录用作其他文件的存放位置。准备对外分发的应用时，请从干净检出重新构建并核对[模型说明](../licenses/VoiceModels.txt)。

## 维护音色和第三方声明

普通构建直接使用 [public/samples](../public/samples)。仅在维护采样时才需要 FFmpeg 和 `node scripts/prepare-samples.mjs`。脚本按[原始录音清单](../scripts/sample-sources.json)下载指定版本的 CC0 单音，核对 Git 对象哈希，并写出 WAV、基频、循环点和预览波形。修改资源后请检查实际差异，并同步[来源说明](../licenses/SOURCES.md)。

打包时 [notices.mjs](../scripts/notices.mjs) 根据安装的前端依赖和 Cargo 锁文件生成 `licenses/ThirdParty.txt`。缺少顶层许可文件的组件按[固定来源](../licenses/native/README.md)匹配。升级依赖后请重新核查。自动检查不能代替对素材和第三方条款的人工审核。
