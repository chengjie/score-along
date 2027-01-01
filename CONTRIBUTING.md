# ScoreAlong（循谱）开发与贡献规范

**在 `score-along/` 里切换版本分支。一个问题一次提交，一个版本一个分支、一个主线 PR、一个标签。** 同一批修复、功能和文档改动在同一版本分支上完成，不为单个任务新建分支、临时开发目录或额外的 Git 工作树。

以 1.0.1 为例，从最新的 `main` 创建 `release/1.0.1`，分次提交本批改动，统一提 PR 合回 `main`。主线检查通过后，在这次合并提交上打 `v1.0.1` 标签，再清理版本分支。

[切换版本分支](#切换版本分支) · [提交代码](#提交代码) · [准备版本并发起 PR](#准备版本并发起-pr) · [合并与打标签](#合并与打标签) · [清理与回退](#清理与回退)

## 开始之前

- 先读[开发说明](docs/development.md)和[界面约定](UI.md)。用内置谱例或模拟数据测试。开发版和正式版共用应用标识，避免操作日常曲库。
- 小修复或文档改正可直接纳入当前版本。新功能、存储迁移、影响现有练习方式的改动先开 Issue，写明使用场景、预期行为和验收方法。功能应服务于选谱、读谱、练习或点评。
- 报告问题时写明 macOS、芯片、应用版本、复现步骤、预期和实际结果。谱面问题附小节、拍号、速度和声部，音频问题附设备、采样率和耳机使用情况。安全问题按 [SECURITY.md](SECURITY.md) 私下报告。

## 切换版本分支

长期维护 `main`，每批开发选定一个未发布的目标版本 `X.Y.Z`。按[语义化版本](https://semver.org/lang/zh-CN/)选择版本号。以 1.0.0 为起点，兼容修复和小优化用 1.0.1，兼容的新功能用 1.1.0，破坏兼容性的改动用 2.0.0。紧急修复也走版本分支和相同检查流程。不要直接向主仓库的 `main` 推送或强推。

### 在原目录继续开发

以下命令都在 `score-along/` 根目录执行，假设 `origin` 指向 `chengjie/score-along`。每次开始工作先核对当前分支、已有改动、主线差异和目标版本。使用 Fork 时见[从 Fork 贡献](#从-fork-贡献)。

```sh
git status -sb
git remote -v
git fetch origin --prune
git rev-list --left-right --count HEAD...origin/main
git branch -a --list 'release/1.0.1' 'origin/release/1.0.1'
git tag --list v1.0.1
git ls-remote --tags origin refs/tags/v1.0.1
```

如果该版本已发布，保留原标签，另选新版本号。切换前先[处理已有改动](#当前目录已有改动)，再按目标分支状态选择一项操作。

| 分支状态 | 操作 |
| --- | --- |
| 已在 `release/1.0.1` | 直接继续本版下一项工作 |
| 本地已有，当前在别的分支 | `git switch release/1.0.1` |
| 仅远程已有 | `git switch --track origin/release/1.0.1` |
| 本地和远程都没有，准备开始新版本 | `git switch --no-track -c release/1.0.1 origin/main` |

本地和远程都有该版本分支时，在干净的版本分支上执行 `git merge --ff-only origin/release/1.0.1` 同步。若无法快进，先核对两边各自的提交，保留双方的工作。

### 当前目录已有改动

已经在目标版本分支上时保留未提交内容，按问题分开暂存。若刚在 `main` 上开始本版工作，确认本地与远程主线一致、版本分支尚不存在且修改都属于本版后，可用 `git switch -c release/1.0.1` 带着修改切到新分支。

需要切换版本时，先在原版本分支提交已完成的工作，或用 `git stash push -u -m "release/1.0.1 未完成的改动"` 保存未完成的工作。回到原分支后用 `git stash list` 核对记录，再用 `git stash apply` 指定对应记录恢复。不要用 `git reset --hard`、`git clean` 或批量还原来腾空工作区。

### 从 Fork 贡献

按 [GitHub 的 Fork 配置说明](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/configuring-a-remote-repository-for-a-fork) 将自己的 Fork 设为 `origin`，主仓库设为 `upstream`。用 `git fetch upstream --prune` 更新主仓库引用，与维护者确认本版目标分支。

首次参与该版本时，从主仓库已有的版本分支创建本地同名分支，例如 `git switch --no-track -c release/1.0.1 upstream/release/1.0.1`。提交后推送到自己的 `origin`，向主仓库的 `release/1.0.1` 提交贡献 PR。由维护者汇总本版改动，统一向 `main` 提一个版本 PR。

## 提交代码

标题遵循[约定式提交](https://www.conventionalcommits.org/zh-hans/v1.0.0/)，格式为 `类型(范围): 动作和结果`，范围可省略。中文和英文均可。一次提交只做一件事，修复和对应回归测试可以一起提交。说明复杂改动的原因、兼容性和验证办法。破坏兼容性的改动在类型或范围后加 `!`，正文说明迁移路径，并用 `BREAKING CHANGE:` 脚注描述影响。

同一分支可以包含多次提交，例如 `fix(notation): 修复跨行延音线断开` 和 `docs(guide): 补充 MXL 导入步骤`。常用类型还有 `feat`、`refactor`、`test`、`ci`、`perf`、`build`、`chore` 和 `revert`。

### 验证改动

先安装[开发环境](docs/development.md#本地运行)。提交前运行 `npm run check` 和 `npm run check:public`。根据改动范围补做下列检查，在 PR 里写清实际结果。

| 改动范围 | 额外验证 |
| --- | --- |
| 前端或交互 | 首次执行 `npx playwright install chromium`。运行 `npm run test:ui`，再运行相关专项。核对 1220×806 和 940×660 两种窗口 |
| 五线谱、简谱或编辑器 | 补充音高、时值、小节和延音线回归用例。按改动选跑 `staff`、`notationDisplay`、`notationImport`、`revision` |
| 音频、评分或口琴 | 覆盖授权拒绝、中断和退出释放。区分模拟输入和实机验证。口琴映射覆盖吹吸、推键、重复音与两种末孔配置 |
| 存储、备份或更新 | 用隔离数据验证旧格式读取、迁移和失败恢复。更新验证见[发布说明](RELEASE.md#验证更新流程) |
| 桌面端 | 默认用 `npm run mac:build` 和 `bash scripts/verify-mac.sh` 验证 arm64。验证 Intel 时用 `npm run mac:build:intel` 和 `SCOREALONG_ARCH=x86_64 bash scripts/verify-mac.sh` |
| 文档 | 检查链接、命令、文件路径和示例中的隐私信息 |

例如，完成 `npm run test:ui` 后，用 `SCOREALONG_SLICE=staff node scripts/smoke.mjs` 验证五线谱。跨多个模块时运行 `npm run test:features`。各项命令见[测试说明](docs/development.md#测试与发布前检查)。

### 暂存和推送

只暂存本次修改。文件里混有其他任务时用 `git add -p` 逐块选择，新文件单独按路径添加。若暂存区已有无关内容，先隔离任务。以下示例假定只修改了列出的两个文件。

```sh
git status -sb
git add -- src/learning/staffNotation.ts tests/staffNotation.test.ts
git diff --cached --check
git diff --cached
npm run check
npm run check:public
```

确认当前处于目标版本分支，检查通过并核对暂存差异后再提交。推送前检查本版全部提交和改动。Fork 贡献者将下方的比较基准 `origin/main` 换成 `upstream/release/1.0.1`。

```sh
git commit -m "fix(notation): 修复跨行延音线断开"
git fetch origin --prune
git branch --show-current
git log --oneline origin/main..HEAD
git diff --stat origin/main...HEAD
```

`check:public` 读取工作区中已跟踪及未忽略的新文件。还要审阅暂存内容、历史提交、日志和截图。不得公开个人曲谱、录音、备份、凭证、模型权重、本机私人路径和构建产物。保留依赖锁文件。引入第三方代码或素材时，更新[来源清单](licenses/SOURCES.md)，注明版本、许可、署名与修改内容。

确认无误后，首次执行 `git push -u origin HEAD`，将当前版本分支推到自己的可写远程。后续在同一分支按问题提交，用 `git push` 更新远程分支。

## 准备版本并发起 PR

日常开发保留原版本号。本批工作完成后，维护者在 `release/1.0.1` 上运行版本脚本，参数使用三段数字，不带 `v`。核对下列五个文件，按[发布说明](RELEASE.md#从源码验证)重新构建并验证。

```sh
node scripts/version.mjs 1.0.1
node scripts/version.mjs --check
git diff -- package.json package-lock.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/tauri.conf.json
```

1. 将版本文件按[暂存和推送](#暂存和推送)的步骤提交并推送，例如 `chore(release): 同步 1.0.1 版本号`。
2. 从 `release/1.0.1` 向 `chengjie/score-along:main` 发起本版唯一的主线 PR，例如 `chore(release): 发布 1.0.1，修复谱面显示和录音问题`。若已有本版 PR，直接更新。
3. 按 [PR 模板](.github/pull_request_template.md) 逐项列出改动、复现方式、已跑和未跑的检查。关联已有 Issue，确实解决该问题时可写 `Closes #42`。界面改动附脱敏前后对比，数据改动说明兼容性和恢复办法。
4. 收到评审意见后，在同一分支追加修改和测试并推送。需要同步主线时，在干净的版本分支执行 `git fetch origin --prune` 和 `git merge origin/main`。逐个解决冲突，用 `git add -- 文件路径` 标记后执行 `git merge --continue`。无法确认时用 `git merge --abort` 退出本次合并。同步后重新验证并推送。

## 合并与打标签

维护者按下列条件决定是否合并。单人维护时逐项自查，多人协作时请另一位熟悉该模块的贡献者评审。外部贡献由维护者复核。

- 比对 PR 的 **Files changed** 和本版需求。确认版本号与分支一致、测试覆盖各项改动，隐私、素材许可、数据兼容性已核对，评审意见已处理。
- 确认最新改动的 [macOS checks](.github/workflows/check.yml) 两项均通过。`verify` 负责公开文件检查、常规测试、Mac 构建和发布预检，`browser` 负责基础界面和专项测试。失败时先查日志，偶发失败记录原因和重跑结果。新增提交后重新检查。
- 默认选择 [Squash and merge](https://docs.github.com/en/pull-requests/reference/pull-request-merges)。核对最终标题、正文和共同作者署名。确认 PR 状态为 **Merged**，记录版本分支合入前的最后一个提交和 GitHub 在 `main` 上生成的合并提交。前者用于清理分支，后者用于打标签。

在同一目录确认工作区干净，切回 `main` 并快进同步。若快进失败，先检查本地独有的提交。

```sh
git switch main
git fetch origin --prune
git merge --ff-only origin/main
git log -1 --oneline
```

确认本版合并提交在 `main` 上的 `verify` 和 `browser` 均通过。核对该提交的应用版本为 `1.0.1`，本地和远程均无同名标签后，创建并仅推送本版的带注释标签。下例假设 `HEAD` 正是本版合并提交。若主线已有后续提交，将命令中的 `HEAD` 换成本版合并提交的完整哈希。

```sh
git tag -a v1.0.1 -m "ScoreAlong 1.0.1" HEAD
git push origin refs/tags/v1.0.1
git ls-remote --tags origin 'refs/tags/v1.0.1^{}'
```

最后一行应返回本版合并提交的哈希。保留所有已发布标签，不移动、覆盖或复用。标签标记源码版本，安装包签名、公证与对外分发另按 [RELEASE.md](RELEASE.md) 执行。

从 1.0.9 起，macOS 13 及以上分别提供 Apple Silicon（`arm64`）和 Intel（`x86_64`）安装包。开发包保留本地符号。正式版按[打包规范](RELEASE.md#符号和镜像)在本机归档每个版本和架构的 dSYM，清理发布副本的本地符号，重新签名，并把 DMG 二次转换为 LZMA 格式。准备 GitHub 正式版时运行 `npm run mac:release`，一次构建两套安装包、更新 ZIP 和对应签名，并逐架构验签、模拟升级。脚本不上传文件。将六个附件放到同一版本的 Release，更新私钥只留在本地。发布后核对官网的架构推荐与手动切换，并按[发布说明](RELEASE.md#发布到-github-releases)验证两种架构的在线升级。

## 清理与回退

标签推送并核验后，用 `git rev-parse release/1.0.1` 和 `git ls-remote --heads origin refs/heads/release/1.0.1` 核对本地、远程分支都停在 PR 合入前的最后一个源提交。若有新增提交，先保留并核查。

确认无待保留的改动后，用 GitHub 的 **Delete branch** 删除远程版本分支。在本地 `main` 上执行 `git fetch origin --prune` 和 `git branch -d release/1.0.1`。Squash 会生成新提交，若 Git 判定源分支尚未合并，仅在上述核对无误后才可用 `git branch -D release/1.0.1` 删除该分支。下一批开发从最新主线开始。

已发布版本需要回退时，在下一版本分支上处理。只撤销一项改动时，针对该项修正并补回归测试。撤销整个 Squash 提交会同时回退本版所有改动及版本号，需核对反向差异、重新设置更高的新版本号，按相同流程合并和打标签。涉及数据迁移时单独制定恢复办法，代码回退不会自动还原用户数据。

提交贡献表示你有权依照本项目的 [MIT 许可证](LICENSE) 提供该贡献。独立许可的部分请在 PR 中列明。
