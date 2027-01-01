<p align="center">
  <img src="../src-tauri/icons/icon.png" width="116" height="116" alt="" />
</p>

<h1 align="center">ScoreAlong · 循谱</h1>
<p align="center"><strong>Read. Play. Improve.</strong></p>

ScoreAlong is a macOS app for reading sheet music, slowing down a phrase and listening back to your performance. Practice works offline and requires no account.

[中文](../README.md) · [User guide in Chinese](guide.md) · [Contributing](../CONTRIBUTING.md) · [License](../LICENSE)

![Reading a Mozart theme with aligned staff and numbered notation](images/reader.png)

## Getting started

[Download ScoreAlong for Mac](https://chengjie.github.io/score-along/). Requires macOS 13 or later. Starting with version 1.0.9, Apple silicon (`arm64`) and Intel (`x86_64`) Macs have separate DMG installers. The website recommends a version and lets you switch manually. If you are downloading for another Mac, check **Apple menu → About This Mac** on that computer. Choose Apple silicon if you see **Chip**, or Intel if you see an Intel **Processor**.

### Build from source

Install Xcode Command Line Tools, Node.js 24 or later, npm and stable Rust. The initial build downloads dependencies.

```sh
npm ci --ignore-scripts
npm run mac:dev
```

`npm run mac:dev` uses your Mac’s native architecture. The default build target is `arm64`. On Apple silicon, run `npm run mac:build` and then `npm run mac:run` to open the app in `src-tauri/target/release/bundle/macos/`. To build the Intel version, run `npm run mac:build:intel` and open the app in `src-tauri/target/x86_64-apple-darwin/release/bundle/macos/`. Local builds are not notarized. Use `npm run dev` for a browser preview with limited native features.

## Switch to English

Press **⌘6** to open Preferences (偏好设置). Under **语言 / Language**, choose **English** from the **界面语言** menu. The interface switches immediately and remembers your choice on this Mac. English, Simplified Chinese (the default) and Traditional Chinese are all built in and work offline.

Use **Import language pack** to add another language or customize an existing one. To undo a customization, choose **Restore built-in version**.

## A first practice session

1. Open **My Scores** and choose one of six graded examples or import a MusicXML, MXL or MIDI file. You can view staff notation and numbered notation together.
2. Double-click a note to select a measure. Choose **Play Along** at the top. Click **Preview** to hear it once or turn on **Guide** to hear the melody as you play. Toggle **Metronome** and **Backing** independently. Use **Drills → Slow Phrases** to slow down a phrase.
3. In **Play Along**, turn on **Score**. To listen back, also turn on **Rec**. Click **Start scoring** to enable the microphone. Click your score to open **Performance Feedback** and review your timing and pitch. If you recorded the take, click a notehead or number to hear that note. Choose **Save to Recordings** to keep the recording.
4. Select **Save this result** to save the assessment. Open **Tools → Review** to compare takes recorded under the same conditions. Click a recurring problem to practise that passage on the score. Automatic assessment saving is optional for each piece and off by default.

The app also includes lyric-synced vocal practice, octave options, a metronome and virtual instruments for piano, guitar and 12-hole chromatic harmonica. The default build uses lightweight local analysis. Optional voice model weights are excluded. See [model setup](development.md#可选的歌唱分析模型).

Open **Music Tools → Local Music** with **⌘8**. Add a song once and use **⌘K** to find it by title, artist, filename or tag. ScoreAlong keeps a local copy and saves analysis results and review progress on this device. No audio is uploaded. You can add files up to 128 MiB. Analysis supports mono or stereo files up to 64 MiB and 10 minutes.

Use **Install local models** to verify and install the optional models separately. With full enhanced analysis of a mix, you can switch between the main melody and vocal details without rerunning the models. Keep the original vocal timing for singing or choose a quantized score for reading and playing. Reopen a song to resume reviewing it.

On Mac, choose **Local Music → Storage → Change folder**. Select a parent folder with room for a complete copy. ScoreAlong creates a new `ScoreAlong Music` folder, verifies the copy and keeps the old library as a backup. **Restore default** moves the current library back. If an external drive is disconnected, reconnect it and retry. Models and generated scores stay in their own locations.

Before switching devices, export one or more songs as a `.samusic` file and import it in Local Music on the new device. In Storage, you can opt to include separated vocals. Recently deleted songs are excluded. Keep the unencrypted backup private. Import skips songs already in your library. Generated scores are included in the full data backup. Install optional models separately on the new Mac.

Startup and practice work offline. Choose **Preferences → Software Updates** to check GitHub Releases manually. Once you confirm, ScoreAlong downloads the update for the installed app’s architecture, verifies its signature, installs it and restarts. To switch from the Intel build to the Apple silicon build on a compatible Mac, download the Apple silicon DMG and install it manually.

Public releases start at 1.0.0 with a separate application identifier. To transfer an earlier local library, export and restore a full backup. See [migration](../RELEASE.md#首次使用与数据迁移).

Original project code is MIT licensed. Third-party code, fonts, samples and other assets retain their respective licenses. See [sources and credits](../licenses/SOURCES.md) for the original repositories, CC0 recordings and historical scores, including the simplified theme from Mozart’s K.265 shown above.
