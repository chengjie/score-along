# 循谱官网

## 本地预览

在仓库根目录使用项目已安装的 Vite 预览静态网站。这个命令支持跳到指定视频章节，服务只对本机开放。

```sh
node_modules/.bin/vite preview --host 127.0.0.1 --port 4173 --strictPort --outDir website
```

打开[本地首页](http://127.0.0.1:4173/)，修改后刷新，按 Ctrl+C 停止服务。网页也能独立部署到支持 MP4 字节范围请求的静态服务器，无需构建 Mac 应用。

## 展示素材

- 图标来自 `src-tauri/icons/icon.png`。四个乐器视图、谱面封面和实操视频均使用本项目的隔离浏览器会话和内置《欢乐颂》主题。
- `ear-training.png` 来自循谱 1.0.5 的隔离浏览器会话，展示「听唱名」中把 3（Mi）选成 5（Sol）的模拟答题结果。正式版发布时同步更新中英文预览文案。
- [曲谱](../src/learning/repertoire.ts)为贝多芬第九交响曲终乐章的 D 大调单声部教学节选，依据 Schott 1826 年版。首屏 `ode.mp4` 用项目中的 CC0 钢琴单音按 96 BPM 渲染前四小节，将逐音定位的画面与音频对齐。详见[来源与许可](../licenses/SOURCES.md)。
- `walkthrough.mp4` 为无声操作录屏，分段时间来自片内的六步标题。更新录屏时同步调整 `index.html` 的 `data-seek` 秒数和海报。使用模拟数据，检查所有画面、音轨和元数据，不使用个人曲谱、录音或账户资料。
- [公开文件检查](../scripts/check-public.mjs)按文件名和 SHA-256 校验这两段视频。审阅更换后的素材，再用 `shasum -a 256 website/assets/*.mp4` 核对并更新对应的校验值。
- 站点默认显示中文深色版，浏览器仅保存语言和配色选择。
- 首屏的 Star 和 Fork 分别打开 GitHub 仓库和创建 Fork 的页面。页面加载时从 GitHub 公开 API 读取数量，获取失败时只显示链接。点击链接不会自动为仓库加星或创建副本。

## Mac 安装包

- 页首的芯片选择链接始终跳到页尾。macOS 浏览器明确提供 64 位 ARM 或 x86 架构提示时，导航可直接下载对应的安装包，页尾同时标出推荐版本。Safari 的 `Intel Mac` 和 `MacIntel` 字样无法区分两种芯片。浏览器未提供可靠提示时，请在页尾手选。
- 页面只查询 [最新正式版](https://api.github.com/repos/chengjie/score-along/releases/latest)。按标签 `vX.Y.Z` 校验已上传的附件名和下载地址。Apple 芯片对应 `ScoreAlong-X.Y.Z-arm64.dmg`，Intel 从 1.0.9 起对应 `ScoreAlong-X.Y.Z-x86_64.dmg`。缺少某个架构时只显示实际可用的 DMG，不自动切换架构或回退旧版。
- [GitHub Releases](https://github.com/chengjie/score-along/releases) 入口始终保留，无法查询或禁用脚本时可在那里手选安装包。
- 安装项目依赖和 Playwright Chromium 后，在仓库根目录运行 `node scripts/website-smoke.mjs`。脚本使用模拟浏览器提示和 GitHub 响应，核对中英文导航、桌面和移动布局、版本切换、附件缺失与断网回退。不会下载真实安装包。

## 发布

网站内的资源使用相对路径，适用于 `/score-along/`。分享图使用 GitHub Pages 默认网址，改域名时同步更新 `og:image`。提交前运行 `npm run check:public`，并按[贡献指南](../CONTRIBUTING.md)验证改动。

[正式站点](https://chengjie.github.io/score-along/) 使用 [GitHub Pages 工作流](https://docs.github.com/zh/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)。仓库 **Settings → Pages** 的来源选择 **GitHub Actions**，`github-pages` 环境通常只允许 `main` 部署。

[官网工作流](../.github/workflows/pages.yml)仅在 `main` 更新 `website/` 下的 `index.html`、`styles.css`、`site.js` 或 `assets/` 时自动运行。也可手动选择 `main` 执行。公开文件检查通过后仅上传上述文件和资源。

如需在合并前独立发布官网，先为获准的版本分支临时添加一条精确的环境部署规则，并在该次推送的最后一条官网提交信息中加入 `[deploy-pages]`。验证站点后移除该临时规则。官网发布不合并应用 PR，也不创建安装包或标签。

页尾标题的轻微悬停动效来自 design-taste-frontend 2.5 中的 `liquid-type` 模块，触屏与减少动态效果模式使用静态文字。
