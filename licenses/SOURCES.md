# 上游模块来源

- [Singing Experience](https://github.com/kunukn/singing-experience/tree/70860670a0f3d1a528172668b6d0a8c029a49e75) · 0BSD。沿用 src/utils 下 noteUtils、pitchMatch、pitchSmoothing、guitarTunings 和相关测试。调整数组反转的兼容写法，提取 pitchColors 的阈值。音频入口根据其单音分析方式重新实现。
- [Music Practice](https://github.com/astraedus/piano/tree/0b95527f63e6dcdeee5ce09f6062765e7deddb6a) · MIT。沿用 skillReview 和相关测试，节选 skillTree 的解锁、成功率逻辑并缩小类型范围。两份上游许可证随应用提供。
- 口琴采用 C 调 Solo 排列，末孔提供两种选择。参考 [C 调图表](https://harmonicasong.com/harmonica-notes/chromatic/) 和 [HOHNER 配簧表](https://www.hohner-cshop.de/out/media/HOHNER_anleitung_stimmzungenbestellung_de.pdf#page=2)。

## 本地歌唱分析

- [OnKey 0.3.6](https://github.com/dsmurrell/onkey/tree/d5d90f61a3083001e71daa08bfb84bf949714bf1) 的 mdx.rs、resample.rs、game.rs 与 pitch.rs 按 MIT 许可移植，保留 [版权声明](OnKey.txt)。适配了本地文件、按需推理、分块取消、置信度、界面通信和独立于歌词的音符检测。
- [模型来源和署名](VoiceModels.txt)涵盖 UVR MDX-Net Karaoke 2、OpenVPI GAME Small 1.0.3、CREPE Full 和 Tiny。本仓库不含模型权重。可选导入工具从使用者提供的 OnKey 归档和 Tiny 文件中读取并逐项校验 SHA-256。UVR 的代码许可仅适用于代码，对外分发前需另核对权重许可。
- 采用 [ONNX Runtime 1.22.0](https://github.com/microsoft/onnxruntime/tree/v1.22.0) 和 ort 2.0.0-rc.10。随包附 [运行库许可](ONNXRuntime.txt)和[第三方声明](ONNXRuntime-ThirdParty.txt)。

## 乐器单音录音

以下 246 个独立单音采用 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。ScoreAlong 将它们转换为单声道 44.1 kHz、16 位 PCM，修剪、调整电平、测量基频，并对持续音制作循环交叉淡化。处理后的单音以 FLAC 无损保存，播放时按目标频率移调。单元测试使用 [libflacjs 5.6.0](https://github.com/mmig/libflac.js)（MIT），该测试依赖不随应用分发。采样目录不含示范曲或用户录音。

| 来源和固定版本 | 选用素材 |
| --- | --- |
| [Versilian Community Sample Library](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) · Versilian Studios | Hohner Super 64 的 Sustains/Normal 与 Sustains/Accented，各 13 个单音 |
| [Meta Open Sound](https://github.com/facebookincubator/Meta-open-sound/tree/514c926efecdb3c7812bf00eedf8e5c8d61dd681/systems/instruments) · Meta Creative Audio | 钢琴 75 个、钢弦和尼龙弦吉他各 48 个，均来自乐器目录的 OGG 文件。未使用 Oculus 音效包 |
| [Versilian Studios Chamber Orchestra 2 Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) · Versilian Studios | Flute/susNV 19 个，Solo Violin/Arco Vib 30 个 |

源码中的 `scripts/sample-sources.json` 逐条记录原始仓库、提交、路径与 Git 对象哈希。上游的八度编号并不统一，索引按实测音高校准，以 MIDI 60 表示中央 C。

## 离线谱面

VexFlow 4.2.5 提供五线谱 SVG 排版，fflate 0.8.2 用于 MXL 解压。两者的 MIT 许可随 ThirdParty.txt 打包。Bravura 字形的 [SIL OFL 1.1](Bravura-OFL.txt) 取自 [字体上游](https://github.com/steinbergmedia/bravura/blob/master/LICENSE.txt)。除下方列明的内置谱例外，曲谱来自用户选取的本地文件。

## 练习曲目

内置单声部为历史乐谱的教学简化，调整音区、节拍单位及速度，仅取主题或片段。演示音频由应用内单音渲染。没有使用现代编曲或商业录音。

- 莫扎特 K.265，主题旋律，采用通行的 4/4 教学节奏。[Mozarts Werke, XXI 之六，Breitkopf & Härtel，1878](https://imslp.org/wiki/12_Variations_on_%22Ah_vous_dirais-je%2C_Maman%22%2C_K.265_%28Mozart%2C_Wolfgang_Amadeus%29)。
- 贝多芬《第九交响曲》Op.125 终乐章欢乐主题，D 大调单线摘录，移高音区。[Schott，1826](https://imslp.org/wiki/Symphony_No.9_%28Beethoven%2C_Ludwig_van%29)。
- 佩措尔德 G 大调小步舞曲 BWV Anh.114，开头八小节高声部的教学简化。[Breitkopf und Härtel，1894](https://imslp.org/wiki/Bach-bwv-anh-114_%28Bach%2C_Johann_Sebastian%29)。

## 分级教学改编

新增的谱例采用历史乐谱的单线旋律教学改编，按口琴音域移调、简化附点和长音再起，省略装饰、和声声部及段落反复。教学分句和速度由本项目选定。

- 马勒第一交响曲第三乐章，D 小调轮唱主题，按 [Josef Weinberger 1899 年初版总谱](https://acdh-ch.pages.oeaw.ac.at/muwi/mahler-mei/mahler-wv-static/GMW_031.html) 的主题上移音区。
- 格鲁伯《平安夜》H.145，[约 1845 年手稿](https://imslp.org/wiki/Stille_Nacht%2C_heilige_Nacht_%28Gruber%2C_Franz_Xaver%29) 所载旋律的一节，移至 C 大调，按 3/4 分小节，末音重奏。
- 佩措尔德 G 大调小步舞曲，采用上列 1894 年版的两段主旋律，简化节奏和句尾，略去反复。

## 依赖与许可证

Mac 端从 GitHub Releases 检查和下载更新时使用 [ureq 3.6.0](https://crates.io/crates/ureq/3.6.0)（MIT 或 Apache-2.0），通过系统 TLS 验证服务器证书。

离线界面文案使用 [Vue I18n](https://github.com/intlify/vue-i18n) 11.7.2（MIT）。构建时内置 [language-packs](../language-packs/README.md) 中的简体中文、英文和繁体中文语言包。

本项目原创代码使用 [MIT](../LICENSE)。上游模块保留各自的许可与版权声明。Mac 构建时由 [notices.mjs](../scripts/notices.mjs) 生成 ThirdParty.txt，未在 crate 根目录提供许可证的依赖另见[原生依赖说明](native/README.md)。该清单用于核对来源，模型权重、录音和第三方素材各自的条款单独适用。
