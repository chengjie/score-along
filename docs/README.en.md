<p align="center">
  <img src="../src-tauri/icons/icon.png" width="116" height="116" alt="" />
</p>

<h1 align="center">ScoreAlong · 循谱</h1>
<p align="center"><strong>Read. Play. Improve.</strong></p>

ScoreAlong is a macOS app for reading sheet music, slowing down a phrase and listening back to your performance. The interface is in Simplified Chinese. Practice works offline and requires no account.

[中文](../README.md) · [User guide in Chinese](guide.md) · [Contributing](../CONTRIBUTING.md) · [License](../LICENSE)

![Reading a Mozart theme with aligned staff and numbered notation](images/reader.png)

## Getting started

Use an Apple Silicon Mac with macOS 13 or later, Xcode Command Line Tools, Node.js 24 or later, npm and stable Rust. The initial build downloads dependencies.

```sh
npm ci --ignore-scripts
npm run mac:dev
```

For a locally signed build, run `npm run mac:build` and then `npm run mac:run`. The app is built in `src-tauri/target/release/bundle/macos/`. Local builds are not notarized. Use `npm run dev` for a browser preview with limited native features.

## A first practice session

1. Open **我的曲谱** and choose one of six graded examples or import a MusicXML, MXL or MIDI file. View staff notation and numbered notation together.
2. Double-click a note to select a measure. Choose **跟谱练习** (play along) at the top. Click **试听** for a single preview or switch on **示范音** to hear the melody as you play. Toggle **节拍器** (metronome) and **伴奏** (backing track) independently. Use **练法 → 分句慢练** to slow down a phrase.
3. In **跟谱练习**, turn on **评分** (scoring). For playback, also turn on **录音** (recording). Click **开始评分** to enable the microphone. Click your score to open **演奏点评** and review your timing and pitch. If you recorded the take, click a notehead or number to hear that note. Choose **保存到录音库** to keep the recording.
4. Select **保存本次评分** to save the assessment. Open **工具 → 回顾** to compare takes recorded under the same conditions. Click a recurring problem to practise that passage on the score. Automatic assessment saving is optional for each piece and off by default.

The app also includes lyric-synced vocal practice, octave options, a metronome and virtual instruments for piano, guitar and 12-hole chromatic harmonica. The default build uses lightweight local analysis. Optional voice model weights are excluded. See [model setup](development.md#可选的歌唱分析模型).

Public releases start at 1.0.0 with a separate application identifier. To transfer an earlier local library, export and restore a full backup. See [migration](../RELEASE.md#首次使用与数据迁移).

Original project code is MIT licensed. Third-party code, fonts, samples and other assets retain their respective licenses. See [sources and credits](../licenses/SOURCES.md) for the original repositories, CC0 recordings and historical scores, including the simplified theme from Mozart’s K.265 shown above.
