<p align="center">
  <img src="src-tauri/icons/icon.png" width="116" height="116" alt="" />
</p>

<h1 align="center">ScoreAlong（循谱）</h1>
<p align="center"><strong>跟着曲谱，练好每一句。</strong></p>

ScoreAlong 是一款离线使用的 Mac 曲谱练习工具。打开一首曲子，在五线谱或简谱上选中乐句，降速跟奏，再回到具体小节听哪里需要调整。曲谱和录音保存在本机，无需账号。

[使用指南](docs/guide.md) · [从源码运行](#从源码运行) · [贡献指南](CONTRIBUTING.md) · [发布与迁移](RELEASE.md) · [English](docs/README.en.md)

![五线谱与简谱在同一页面对齐，底栏可调节速度、节拍器与循环范围](docs/images/reader.png)

## 练一首曲子

1. **选谱。** 从六个内置谱例开始，或导入自己的 MusicXML、MXL、MIDI。支持输入数字简谱，也能从印刷五线谱图片或 PDF 提取候选音符，保存前可逐音校正。
2. **练一句。** 双击音符选中小节，拖动可以跨行选段。点「分句慢练」听示范、降速、循环，或把需要反复练的地方存成书签。
3. **听反馈。** 点顶栏的「开麦评分」或「本句评分」，勾选「录下本次练习」，再点「开始评分」。结束后点谱上的音符就能回听自己的演奏。在「演奏点评」中可以对照音准、起音和时值，点「回听这一处」听问题音前后。只有点「保存到录音库」才会保存整段录音。

练唱支持歌词同步、移调与低八度评分。查音时可打开虚拟钢琴、吉他或 12 孔半音阶口琴，也可用电脑键盘或 MIDI 输入。麦克风由你开启，录音确认保存后才会保留。

<details>
<summary>查看分级曲库</summary>

![使用内置谱例的曲库，支持收藏、搜索和按乐器筛选](docs/images/library.png)

</details>

## 从源码运行

目标平台为 **Apple Silicon Mac，macOS 13 或更高版本**。先安装 Xcode 命令行工具、Node.js 24 或更高版本、npm 和 Rust stable。首次安装依赖和构建需要联网。在仓库根目录运行以下命令。

```sh
npm ci --ignore-scripts
npm run mac:dev
```

生成本地签名的 Mac 应用并打开它。

```sh
npm run mac:build
npm run mac:run
```

应用位于 `src-tauri/target/release/bundle/macos/ScoreAlong.app`。本地开发构建没有经过 Apple 公证。仅预览前端可运行 `npm run dev`，打开 [127.0.0.1:1420](http://127.0.0.1:1420/)。原生音频设备、系统备份和 PDF 处理等功能需要 Mac 应用。

## 版本与数据

- **1.0.0** 是第一版公开源码。公开版使用独立的应用标识和数据目录。旧内部版用户请先导出完整备份，再按[迁移说明](RELEASE.md#首次使用与数据迁移)恢复。
- 默认构建支持本地轻量分析。增强人声分离和旋律分析需要[自行准备可选模型](docs/development.md#可选的歌唱分析模型)，应用不会自动下载权重。
- 跟谱点评适合单声部。和弦、外放伴奏、环境噪声和设备延迟都会影响判断。建议戴耳机，先用短句校准。

## 许可与来源

本项目原创代码采用 [MIT 许可证](LICENSE)。使用了 Singing Experience、Music Practice 与 OnKey 的部分代码。第三方代码、字体、运行库和素材保留各自的许可与署名。

[来源清单](licenses/SOURCES.md)列出上游版本、246 个 CC0 单音采样及内置教学谱的历史版本。截图中的《小星星变奏曲》取自莫扎特 K.265 主题的教学简化版。仓库不含用户曲谱、演唱录音或模型权重。请只导入和分享你有权使用的材料。
