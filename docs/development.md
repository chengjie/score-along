# 开发说明

[项目首页](../README.md) · [分支、提交与合并](../CONTRIBUTING.md) · [使用指南](guide.md) · [版本、签名与升级](../RELEASE.md) · [界面约定](../UI.md)

## 本地运行

从 1.0.9 起，循谱支持运行 macOS 13 或更高版本的 Apple Silicon 和 Intel Mac。请安装稳定版 Rust、Xcode 命令行工具、Node.js 24 或更高版本和 npm。前端采用 Vue 3、TypeScript 和 Vite，桌面层采用 Tauri 2。运行时无需在线账户。首次构建会下载 npm、Cargo 依赖和 ONNX Runtime，预留足够磁盘空间。无需检出其他参考仓库。

```sh
npm ci --ignore-scripts
npm run mac:dev
```

`npm run mac:dev` 按本机架构启动，适合边改边调试。日常打包命令 `npm run mac:build` 默认以 `arm64` 为目标，即使在 Intel Mac 上也一样。两种架构的开发包均保留本地符号。

| 构建目标 | 命令 | 应用路径 |
| --- | --- | --- |
| Apple Silicon | `npm run mac:build` | Apple Silicon 主机上为 `src-tauri/target/release/bundle/macos/ScoreAlong.app`，可用 `npm run mac:run` 打开。Intel 主机交叉构建时位于 `src-tauri/target/aarch64-apple-darwin/release/bundle/macos/ScoreAlong.app` |
| Intel | `npm run mac:build:intel` | `src-tauri/target/x86_64-apple-darwin/release/bundle/macos/ScoreAlong.app`，可用 `SCOREALONG_ARCH=x86_64 npm run mac:run` 打开 |

交叉构建前请安装对应的 Rust 目标。在 Apple Silicon 上构建 Intel 版可用 `rustup target add x86_64-apple-darwin`，反向构建用 `rustup target add aarch64-apple-darwin`。启动验证需要能够运行目标架构的 Mac。在 Apple Silicon 上运行 Intel 应用需要 Rosetta。

前端预览命令为 `npm run dev`，使用本机 1420 端口。开发和正式构建使用同一应用标识。如果已有重要资料，测试前请做[完整备份](guide.md#备份和迁移)，并单独导出本地音乐。自动化界面测试使用独立浏览器环境和模拟设备。不要把日常曲库当作测试夹具。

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
| [VocalStudio.vue](../src/components/VocalStudio.vue) 和 [vocal](../src-tauri/src/vocal) | 歌唱、离线模型安装、人声分离与音高分析 |
| [MusicLibrary.vue](../src/components/MusicLibrary.vue)、[musicLibrary.ts](../src/learning/musicLibrary.ts) 和 [musicAudio.ts](../src/learning/musicAudio.ts) | 本地歌曲管理、后台分析队列、版本复用、曲谱关联和歌唱练习选歌 |
| [musicStore.ts](../src/learning/musicStore.ts) 和 [music.rs](../src-tauri/src/music.rs) | 本地音乐索引、应用托管音频、版本结果及人声缓存 |
| [musicTypes.ts](../src/learning/musicTypes.ts)、[musicState.ts](../src/learning/musicState.ts) 和 [musicEdit.ts](../src/learning/musicEdit.ts) | 旋律模式、核对进度、编辑与撤销、结果校验 |
| [vocalDynamics.ts](../src/learning/vocalDynamics.ts)、[vocalHarmonics.ts](../src/learning/vocalHarmonics.ts)、[vocalRefine.ts](../src/learning/vocalRefine.ts) | 前景判断、立体声谐波、同音起音、换音校准和复核原因 |
| [vocalRecheck.ts](../src/learning/vocalRecheck.ts)、[vocalYin.ts](../src/learning/vocalYin.ts)、[vocalRepeats.ts](../src/learning/vocalRepeats.ts)、[vocalReview.ts](../src/learning/vocalReview.ts) | 二次校正、周期证据、重复乐句支持和按句复核 |
| [vocalForeground.ts](../src/learning/vocalForeground.ts)、[vocalMelody.ts](../src/learning/vocalMelody.ts) | 主旋律筛选、连续同音合并、稳定换音校正和分级 |
| [vocalReduction.ts](../src/learning/vocalReduction.ts)、[vocalPhraseSupport.ts](../src/learning/vocalPhraseSupport.ts)、[vocalSpectrum.ts](../src/learning/vocalSpectrum.ts) | 节拍和起音保护、重复句对齐、人声频谱复核和音符精简 |
| [vocalFocus.ts](../src/learning/vocalFocus.ts)、[vocalWarp.ts](../src/learning/vocalWarp.ts)、[vocalConsensus.ts](../src/learning/vocalConsensus.ts) | 主旋律疑点的局部声部分离、重复乐句对齐和最终核准 |
| [vocalRhythm.ts](../src/learning/vocalRhythm.ts) 和 [vocalQuantize.ts](../src/learning/vocalQuantize.ts) | 倍速候选、节拍与调性估计、原曲时间和量化记谱 |
| [audio.ts](../src/audio.ts) 和 [samples.ts](../src/samples.ts) | 麦克风生命周期、单音检测和采样播放 |
| [shelf.ts](../src/learning/shelf.ts)、[archive.ts](../src/learning/archive.ts) 和 [storage.rs](../src-tauri/src/storage.rs) | 曲库、完整备份、SQLite 存储和旧数据兼容 |
| [main.rs](../src-tauri/src/main.rs)、[update.rs](../src-tauri/src/update.rs)、[github.rs](../src-tauri/src/update/github.rs)、[updates.ts](../src/updates.ts) 和 [UpdatePanel.vue](../src/components/UpdatePanel.vue) | 手动检查 GitHub Releases。用户确认后下载更新，显示进度、验证签名并安装。更新包要求和回退方法见[发布说明](../RELEASE.md#软件更新) |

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
| `npm run mac:build` | 默认构建不含模型的 arm64 应用并生成第三方声明 |
| `bash scripts/verify-mac.sh` | 验证 arm64 应用的版本、代码签名、内置许可和原生 WebView 启动 |
| `npm run mac:build:intel` | 单独构建 x86_64 应用 |
| `SCOREALONG_ARCH=x86_64 bash scripts/verify-mac.sh` | 对 Intel 应用执行同样的验证 |
| `bash scripts/release.sh --check` | 在本地核对发布信息和签名配置，不上传 |
| `bash scripts/release.sh --verify-packaging` | 不使用更新私钥，验证两种架构的 dSYM 归档、发布副本符号清理、重新签名、启动与 LZMA 镜像生成 |
| `npm run mac:release` | 运行 `bash scripts/release.sh --github`，一次构建并验证两套 GitHub 发布文件，不上传 |
| `node scripts/website-smoke.mjs` | 用模拟的 GitHub 发布信息检查官网双架构推荐、手动选择和缺件提示 |

**正式发布。** 每个版本的 dSYM 按架构和 UUID [在本机归档](../RELEASE.md#符号和镜像)，仅清理发布副本的本地符号。DMG 由 UDZO 临时镜像转为 ULMO（LZMA）。按[发布说明](../RELEASE.md#发布到-github-releases)准备同一版本的 arm64 和 x86_64 安装包。每个架构各含 DMG、更新 ZIP 和对应的 ZIP 签名。分别验签、模拟升级后，把六个附件放在同一个 GitHub Release。私钥只在本地使用。发布后核对官网推荐和手动切换的 DMG，并验证应用内更新始终使用与当前应用架构匹配的 ZIP 和签名。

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

[持续集成](../.github/workflows/check.yml)在 [macOS 运行器](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)上使用 [checkout](https://github.com/actions/checkout/releases/tag/v7.0.1) 和 [setup-node](https://github.com/actions/setup-node/releases/tag/v7.2.0)。`verify` 依次构建并预检 arm64 和 x86_64 应用，`browser` 检查官网下载入口及应用界面。CI 只读检出，无需更新私钥，不上传应用或发布版本。

## 本地音乐

`App.vue` 首次进入「本地音乐」时挂载工作区。后续切页前先保存，保存失败时留在当前页。切页和打开全局搜索时暂停试听。分析队列在组件之外运行，未完成的任务在重启后按状态处理。⌘K 和曲谱的来源入口按需读取歌曲索引，跳转时可指定歌曲、分析版本和旋律模式。

Mac 版默认在应用数据目录的 `music-v1` 中管理原曲副本，使用独立的 SQLite 索引。浏览器预览使用 IndexedDB 的 `scorealong-local-music`。添加文件按内容摘要去重，单个文件上限 128 MiB，分析上限 64 MiB 和 10 分钟。生成的谱沿用曲库的保存与备份流程。音乐库通过 `.samusic` 手动导出和导入，与曲谱备份和模型目录分开。

[目录切换](../src-tauri/src/music/location.rs)只接受原生面板选择的父目录或恢复默认请求。前端确认时只回传一次性令牌。独占本机迁移锁后，[复制逻辑](../src-tauri/src/music/copy.rs)在目标卷重建 SQLite 快照并回读校验每个文件。完整副本就绪后原子替换应用数据目录下的 `music-location-v1.json`，再将旧目录改名保留。找不到外置盘或库标识不符时停止读写。启动验证始终使用隔离库，不能发起目录切换。

需要实测跨卷迁移时，将 `SCOREALONG_TEST_MUSIC_PARENT` 设为另一个可写卷上的目录，运行 `./scripts/mac.sh test`。往返测试会检查卷标识不同，只在新建的临时子目录中操作模拟库。

回归时使用隔离数据，分别测量首次分析、进程重启后读取已保存结果和切换旋律模式的耗时。检查重新打开与切换模式均未触发模型推理。修改音高或确认疑点后切页、重启，核对版本、模式、选中音符、待核对数量与暂停位置。验证删除应用副本后仍可从「我的曲谱」打开已生成的谱。

### 人声与伴奏试听

[试听处理](../src/learning/musicBacking.ts) 将增强分析的 16 kHz 或轻量分析的 22.05 kHz 单声道人声插值到原曲的 44.1 kHz 采样时钟。以原曲中置声道、侧声道和缓存为参照，逐帧估计双向串音。人声模式优先降低乐器泄漏，伴奏模式额外衰减主唱附近的重叠频率。两种试听的处理强度不同，不能相加还原原曲。伴奏从左右声道减去相同的估计值，限幅时也保留声道差。

[泛音与尾音检测](../src/learning/musicOvertones.ts) 用主唱的多个泛音估计基频。伴奏模式在剩余信号中寻找第二组泛音，并跟踪过去约 370 毫秒的人声频谱以衰减延迟的尾音。通过相位变化、持续能量和起音强度保护乐器，低频和明亮的打击乐频段不做这层处理。人声模式只降低乐器占优且偏离主唱泛音的成分。以上处理仅用于试听，不参与音符识别和核对。

使用 4096 点 Hann 窗、1024 点步长，只对校正量做重叠相加。按绝对采样位置对齐窗口，分块、拖动和循环均带足前后文。回归测试应检查截取结果与连续播放逐样本一致，另用已知干声、乐器和双向串音检查分离误差。

[播放器](../src/learning/musicPlayback.ts) 原速下每块 4 秒，提前排好下一块。慢放时先合成所选范围再保调变速，切换声源会取消准备中的音频。同一缓存中的人声和伴奏分别按声源判断是否可以复用。试听只保存声源选择，不写回分离结果、不修改音符。清除人声缓存后，原先选择人声或伴奏的模式会回到原曲。

## 可选的歌唱分析模型

仓库只包含[模型校验清单](../src-tauri/vocal-models.json)与推理代码。未准备模型时使用轻量分析。若已取得有权使用的 [OnKey 0.3.6 arm64 归档](https://github.com/dsmurrell/onkey/releases/tag/v0.3.6) 和[对应的 CREPE Tiny 文件](https://github.com/dsmurrell/onkey/blob/d5d90f61a3083001e71daa08bfb84bf949714bf1/src-tauri/models/crepe-tiny.onnx)，可在项目根目录执行以下命令，替换示例路径。

```sh
node scripts/vocal-models.mjs --import /path/to/OnKey_0.3.6_arm64.app.tar.gz /path/to/crepe-tiny.onnx /path/to/models
node scripts/vocal-models.mjs --verify /path/to/models
npm run mac:build
src-tauri/target/release/bundle/macos/ScoreAlong.app/Contents/MacOS/score-along --install-vocal-models /path/to/models
bash scripts/verify-mac.sh --voice
```

以上示例在 Apple Silicon 上运行。在 Intel Mac 上请改用 `npm run mac:build:intel`、[Intel 应用路径](#本地运行)和 `SCOREALONG_ARCH=x86_64 bash scripts/verify-mac.sh --voice`。已有完整目录时跳过第一条。准备脚本只从本地归档提取文件，不执行来源应用。模型目录需包含 `UVR_MDXNET_KARA_2.onnx`、`crepe-full-b32.onnx`、`crepe-tiny.onnx` 和 `game/` 下的五个文件。请在仓库外保留源目录，详见[模型说明](../licenses/VoiceModels.txt)。

命令行安装和「本地音乐 → 安装本地模型」共用离线安装器。安装器校验全部八个文件的长度及 SHA-256，再将临时副本原子切换到 `~/Library/Application Support/org.scorealong.desktop/voice-models/<清单摘要>/`。不完整或无效的导入不影响已有模型。界面安装立即生效，命令行安装后需重新打开正在运行的应用。模型独立于曲库、备份和应用包，相同清单可直接复用。

`bash scripts/verify-mac.sh` 在隔离数据下检查轻量流程和节拍转谱。`--voice` 另用合成输入验证独立安装的四组模型。指定 `SCOREALONG_APP` 可检查已安装的应用。运行 `SCOREALONG_SLICE=vocalImport node scripts/smoke.mjs` 可验证安装取消、失败恢复、两种模式切换和曲谱入库。真实录音的效果需要另行评估，合成单音的结果不代表整曲准确率。

立体声混音评测要保留原始的两条声道。轻量分支用 22.05 kHz 的双声道信号，增强分支用 44.1 kHz 的交错双声道信号。模型已安装时，两种模式均从原始 44.1 kHz 双声道估计节拍。比较后处理时用同一次分离和模型输出复算两套规则，避免 GAME 的随机分段影响结论。没有同步人工标注时，须标明自动参考的来源和实际覆盖时长。只记录汇总指标，音频及逐音内容不写入仓库。

桌面端完整混音把节奏估计函数交给 `recheckMix`，在精简前估计一次节拍。默认主旋律在第一次合并前标记强拍附近及人声能量和高频同步突增的起音。调整换音时保留原保护标记，受保护的换音偏移最多 50 毫秒。用拍长和两侧音符长度确定连续同音的检查窗口。重复句两侧各比对三个音，允许跳过一个短装饰音。只用未经自动修改且已通过的音符投票，不能单凭重复句改音高。合并前对各片段复核，合并后重新评分，保留各片段尚未解除的最高风险。原唱细节使用独立的首轮复核结果。两种模式不重复运行模型。

`vocalSpectrum` 对分离人声按需计算 64 毫秒 Hann 窗的谐波峰，10 毫秒帧号与模型对齐。拒绝静音、谐波不足、频谱分散或多组峰竞争的片段。单个匹配峰不能解除复核。补记短半音需要持续周期、分离人声频谱和原混音中心谐波共同支持，还要检查后续落音和回摆。频谱缓存仅保留到本次分析结束，无新增模型或联网请求。

`scripts/vocal-benchmark.mjs` 比较精简前后和原唱细节的起音，用 50 毫秒容差一一配对，分别统计强拍附近、休止后和明显再发音的保留情况。按原始音符的时间范围检查覆盖、转为通过的片段及音高变化。没有人工标注时，这些指标用于回归对照，不能直接推断真实准确率。

离线基准里的 `beforeReduction` 与 `enhanced` 共用同一次模型输出。`integrity` 比较发声时间并集、一对一起音和收音匹配、原片段中自动通过的覆盖和音高变化。相差超过半音只表示两版输出有变化。没有人工标注时，合并的起音数不能直接算作漏音数，应另查强拍、独立发音和休止。给定标注时另报两版各自相对标注的结果。

完整增强混音在首轮分段后运行 `recheckMix`。先对不确定音符及附近的 16 kHz 分离人声做 YIN 核对，复用 CREPE 的 10 毫秒帧，固定标准音后再比较音高。保留这份原唱细节结果，传入原始混音时再补查其余人声周期。主旋律用连续发音、声道相关性、原混音谐波、调性和重复乐句辅助判断。只有分离人声与原混音都有持续证据时才在乐句旁补回漏音。返回值 notes 是主旋律，original 保存原唱细节。两种模式共用音频和初始节拍，编辑记录分别保存在同一分析版本的会话中。优先保留休止、缺帧和独立同音。输入不全或部分模型失败时沿用首轮与分片恢复逻辑。复核统计应调用 `reviewRisk`，只看置信度会漏掉分级信息。短句最长约 4.5 秒，单个长音不拆分，停顿达到 450 毫秒时另起一句。验收时除总吻合率和待核对数，还需检查自动通过部分的不吻合风险。YIN 与分离人声都参与了推断，宜另列仅用原声的参考结果。

### 主旋律的最终核准

完整的增强混音完成节拍估计和音符精简后，原生任务暂时保留分离人声。前端仅请求疑点对应的稀疏帧，`vocal_witness` 使用独立安装包中已有的 CREPE Tiny 权重，按严格递增的 10 毫秒帧号返回频率和置信度。调用失败或响应不完整时保留原分析。取消时丢弃整批结果。Tiny 和 Full 属于同一模型系列，不能单凭两者一致核准音符。

在原曲上对疑点局部做中置与侧声频谱掩蔽，再与人声共振峰互证。分离人声分 44 和 86 毫秒两种窗长估计谐波，结合 YIN、三种窗长的 McLeod 周期和起音保护判断稳定发声区间。重复句使用带状动态时间规整，固定待核对音符的位置，匹配时排除其音高。来源必须是本轮处理前已通过且未经自动调整的音符。不同来源冲突时不投票。

这一轮只处理主旋律。不增删事件、不挪动起止点、不改节拍与原唱细节。保留原先已通过的音符。自动修正只允许相邻半音，修正后仍须核对，高风险项不自动通过。增强混音缓存使用 `melody-5`，其他模式继续使用原签名。旧分析仍可读取。比较同一次模型输出时，离线基准另报 `beforeConsensus` 与 `consensusIntegrity`，安装版的隔离音乐库检查输出复核前后数量、修正数、保留数和增量耗时。

## 维护音色和第三方声明

普通构建直接使用 [public/samples](../public/samples)。仅在维护采样时才需要 FFmpeg 和 `node scripts/prepare-samples.mjs`。脚本按[原始录音清单](../scripts/sample-sources.json)下载指定版本的 CC0 单音，核对 Git 对象哈希，并将单声道 44.1 kHz、16 位 PCM 用 FFmpeg 的 FLAC 压缩级别 12 无损编码，同时写出基频、循环点和预览波形。应用用 Web Audio 解码。单元测试使用独立解码器检查全部采样，不要求安装 FFmpeg。修改资源后请检查实际差异，并同步[来源说明](../licenses/SOURCES.md)。

打包时 [notices.mjs](../scripts/notices.mjs) 根据安装的前端依赖和 Cargo 锁文件生成 `licenses/ThirdParty.txt`。缺少顶层许可文件的组件按[固定来源](../licenses/native/README.md)匹配。升级依赖后请重新核查。自动检查不能代替对素材和第三方条款的人工审核。
